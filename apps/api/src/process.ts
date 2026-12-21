import { gunzipSync, gzipSync } from 'node:zlib';
import { buildReplay, ReplayError, sketchOf, type Replay, type RideSketch } from '@convoy/core';
import { db, getPoints, getReplayRow, getRide, listPhotos, listRiders, type RideRow } from './db.ts';
import { HttpError, notFound } from './http.ts';
import { mapMatch } from './mapmatch.ts';

export interface ReplaySummary {
  distance: number;
  duration: number;
  elevationGain: number;
  startTime: number;
  riders: number;
  photos: number;
  events: number;
  /** Rider colours in replay order, for drawing the route in the group's colours. */
  colors: string[];
  sketch: RideSketch | null;
}

const saveReplay = db.prepare(`
  INSERT INTO replays (ride_id, gz, summary, built_version, built_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(ride_id) DO UPDATE SET gz = excluded.gz, summary = excluded.summary,
    built_version = excluded.built_version, built_at = excluded.built_at`);

const inflight = new Map<string, Promise<{ gz: Uint8Array; summary: ReplaySummary }>>();

export async function buildAndStore(rideId: string): Promise<{ gz: Uint8Array; summary: ReplaySummary; replay: Replay }> {
  const ride = getRide(rideId);
  if (!ride) throw notFound();
  const version = ride.data_version;
  const riders = listRiders(rideId);
  const input = {
    id: ride.id,
    name: ride.name,
    timezone: ride.timezone,
    startLabel: ride.start_label,
    endLabel: ride.end_label,
    labels: JSON.parse(ride.labels) as Record<string, string>,
    options: JSON.parse(ride.options),
    riders: await Promise.all(
      riders.map(async (r) => ({
        id: r.id,
        name: r.name,
        color: r.color,
        visible: !!r.visible,
        points: await mapMatch(getPoints(r.id)),
      })),
    ),
    photos: listPhotos(rideId).map((p) => ({
      id: p.id,
      riderId: p.rider_id,
      takenAt: p.taken_at,
      lat: p.lat,
      lon: p.lon,
      url: p.file,
      thumbUrl: p.thumb,
      caption: p.caption,
      width: p.width,
      height: p.height,
    })),
  };
  let replay: Replay;
  try {
    replay = buildReplay(input);
  } catch (e) {
    if (e instanceof ReplayError) throw new HttpError(422, e.message);
    throw e;
  }
  const gz = gzipSync(JSON.stringify(replay), { level: 6 });
  const summary: ReplaySummary = {
    distance: replay.ride.distance,
    duration: replay.ride.duration,
    elevationGain: replay.ride.elevationGain,
    startTime: replay.ride.startTime,
    riders: replay.riders.length,
    photos: replay.photos.length,
    events: replay.events.length,
    colors: replay.riders.map((r) => r.color),
    sketch: sketchOf(replay),
  };
  saveReplay.run(rideId, gz, JSON.stringify(summary), version, Date.now());
  return { gz, summary, replay };
}

/** The replay for a ride, rebuilt only when its tracks, photos or settings changed. */
export async function replayFor(rideId: string): Promise<{ gz: Uint8Array; summary: ReplaySummary }> {
  const ride = getRide(rideId);
  if (!ride) throw notFound();
  const row = getReplayRow(rideId);
  if (row && row.built_version === ride.data_version) return { gz: row.gz, summary: JSON.parse(row.summary) };
  let job = inflight.get(rideId);
  if (!job) {
    job = buildAndStore(rideId).finally(() => inflight.delete(rideId));
    inflight.set(rideId, job);
  }
  return job;
}

export function readReplay(gz: Uint8Array): Replay {
  return JSON.parse(gunzipSync(gz).toString('utf8'));
}

/**
 * Rebuild, one at a time, every ride whose stored replay is missing or out of
 * date, so lists can show each ride's shape without anyone opening it first.
 */
export async function rebuildStale(): Promise<void> {
  const rows = db
    .prepare(
      `SELECT r.* FROM rides r LEFT JOIN replays p ON p.ride_id = r.id
       WHERE (p.ride_id IS NULL OR p.built_version != r.data_version)
         AND EXISTS (SELECT 1 FROM points x JOIN riders y ON y.id = x.rider_id WHERE y.ride_id = r.id)`,
    )
    .all() as unknown as RideRow[];
  for (const r of rows) {
    try {
      await replayFor(r.id);
    } catch {
      // Not enough data to replay yet; the lobby says so when it's opened.
    }
  }
}

const timers = new Map<string, NodeJS.Timeout>();
/**
 * Rebuild a ride's replay a little after its data stops changing. Recording
 * phones upload every 15 seconds, so this waits for a quiet spell.
 */
export function scheduleRebuild(rideId: string, delay = 20_000): void {
  clearTimeout(timers.get(rideId));
  const timer = setTimeout(() => {
    timers.delete(rideId);
    replayFor(rideId).catch(() => {});
  }, delay);
  timer.unref();
  timers.set(rideId, timer);
}
