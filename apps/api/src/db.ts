import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RawPoint } from '@convoy/core';

export const DATA_DIR = path.resolve(process.env.CONVOY_DATA ?? path.join(import.meta.dirname, '../../../data'));
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
mkdirSync(UPLOADS_DIR, { recursive: true });

const DB_FILE = path.join(DATA_DIR, 'convoy.db');
// Databases made before the rename were called kaafila.db; carry them over once.
const OLD_DB = path.join(DATA_DIR, 'kaafila.db');
if (!existsSync(DB_FILE) && existsSync(OLD_DB)) {
  for (const ext of ['', '-wal', '-shm']) if (existsSync(OLD_DB + ext)) renameSync(OLD_DB + ext, DB_FILE + ext);
}
export const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS rides (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    start_label TEXT,
    end_label TEXT,
    ride_date TEXT,
    timezone TEXT,
    invite_code TEXT NOT NULL UNIQUE,
    admin_hash TEXT NOT NULL,
    labels TEXT NOT NULL DEFAULT '{}',
    options TEXT NOT NULL DEFAULT '{}',
    data_version INTEGER NOT NULL DEFAULT 1,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS riders (
    id TEXT PRIMARY KEY,
    ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    visible INTEGER NOT NULL DEFAULT 1,
    token_hash TEXT NOT NULL,
    is_organizer INTEGER NOT NULL DEFAULT 0,
    source TEXT,
    joined_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS riders_ride ON riders(ride_id);

  CREATE TABLE IF NOT EXISTS points (
    rider_id TEXT NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
    t INTEGER NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    ele REAL,
    acc REAL,
    PRIMARY KEY (rider_id, t)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
    rider_id TEXT NOT NULL REFERENCES riders(id) ON DELETE CASCADE,
    taken_at INTEGER,
    lat REAL,
    lon REAL,
    file TEXT NOT NULL,
    thumb TEXT NOT NULL,
    caption TEXT,
    width INTEGER,
    height INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS photos_ride ON photos(ride_id);

  CREATE TABLE IF NOT EXISTS replays (
    ride_id TEXT PRIMARY KEY REFERENCES rides(id) ON DELETE CASCADE,
    gz BLOB NOT NULL,
    summary TEXT NOT NULL,
    built_version INTEGER NOT NULL,
    built_at INTEGER NOT NULL
  );
`);

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---------- meta ----------

db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
export const getMeta = (k: string) =>
  (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value;
export const setMeta = (k: string, v: string) =>
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);

/**
 * Bump when the replay pipeline or the stored summary changes shape. Stored
 * replays are dropped on start and rebuilt the next time someone opens them.
 */
const PIPELINE_VERSION = '3';
if (getMeta('pipeline_version') !== PIPELINE_VERSION) {
  db.exec('DELETE FROM replays');
  setMeta('pipeline_version', PIPELINE_VERSION);
}

// ---------- ids and secrets ----------

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function shortId(len = 10): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}
export const newToken = () => randomBytes(24).toString('base64url');
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

// ---------- rows ----------

export interface RideRow {
  id: string;
  name: string;
  start_label: string | null;
  end_label: string | null;
  ride_date: string | null;
  timezone: string | null;
  invite_code: string;
  admin_hash: string;
  labels: string;
  options: string;
  data_version: number;
  is_demo: number;
  created_at: number;
  updated_at: number;
}

export interface RiderRow {
  id: string;
  ride_id: string;
  name: string;
  color: string;
  visible: number;
  token_hash: string;
  is_organizer: number;
  source: string | null;
  joined_at: number;
}

export interface RiderWithCounts extends RiderRow {
  points: number;
  first_t: number | null;
  last_t: number | null;
}

export interface PhotoRow {
  id: string;
  ride_id: string;
  rider_id: string;
  taken_at: number | null;
  lat: number | null;
  lon: number | null;
  file: string;
  thumb: string;
  caption: string | null;
  width: number | null;
  height: number | null;
  created_at: number;
}

const q = {
  rideById: db.prepare('SELECT * FROM rides WHERE id = ?'),
  rideByInvite: db.prepare('SELECT * FROM rides WHERE invite_code = ?'),
  ridersOf: db.prepare(`
    SELECT r.*, COUNT(p.t) AS points, MIN(p.t) AS first_t, MAX(p.t) AS last_t
    FROM riders r LEFT JOIN points p ON p.rider_id = r.id
    WHERE r.ride_id = ? GROUP BY r.id ORDER BY r.joined_at`),
  riderById: db.prepare('SELECT * FROM riders WHERE id = ? AND ride_id = ?'),
  riderByHash: db.prepare('SELECT * FROM riders WHERE ride_id = ? AND token_hash = ?'),
  pointsOf: db.prepare('SELECT t, lat, lon, ele, acc FROM points WHERE rider_id = ? ORDER BY t'),
  insertPoint: db.prepare('INSERT OR IGNORE INTO points (rider_id, t, lat, lon, ele, acc) VALUES (?, ?, ?, ?, ?, ?)'),
  clearPoints: db.prepare('DELETE FROM points WHERE rider_id = ?'),
  countPoints: db.prepare('SELECT COUNT(*) AS n FROM points WHERE rider_id = ?'),
  photosOf: db.prepare('SELECT * FROM photos WHERE ride_id = ? ORDER BY COALESCE(taken_at, created_at)'),
  photoById: db.prepare('SELECT * FROM photos WHERE id = ? AND ride_id = ?'),
  bump: db.prepare('UPDATE rides SET data_version = data_version + 1, updated_at = ? WHERE id = ?'),
  replayOf: db.prepare('SELECT * FROM replays WHERE ride_id = ?'),
};

export const getRide = (id: string) => q.rideById.get(id) as RideRow | undefined;
export const getRideByInvite = (code: string) => q.rideByInvite.get(code.toLowerCase()) as RideRow | undefined;
export const listRiders = (rideId: string) => q.ridersOf.all(rideId) as unknown as RiderWithCounts[];
export const getRider = (rideId: string, riderId: string) => q.riderById.get(riderId, rideId) as RiderRow | undefined;
export const getRiderByTokenHash = (rideId: string, hash: string) =>
  q.riderByHash.get(rideId, hash) as RiderRow | undefined;
export const listPhotos = (rideId: string) => q.photosOf.all(rideId) as unknown as PhotoRow[];
export const getPhoto = (rideId: string, id: string) => q.photoById.get(id, rideId) as PhotoRow | undefined;
export const bumpVersion = (rideId: string) => q.bump.run(Date.now(), rideId);

export function getPoints(riderId: string): RawPoint[] {
  return q.pointsOf.all(riderId) as unknown as RawPoint[];
}

export function insertPoints(riderId: string, pts: RawPoint[]): number {
  let inserted = 0;
  tx(() => {
    for (const p of pts) {
      const r = q.insertPoint.run(riderId, Math.round(p.t), p.lat, p.lon, p.ele ?? null, p.acc ?? null);
      inserted += Number(r.changes);
    }
  });
  return inserted;
}

export function replacePoints(riderId: string, pts: RawPoint[]): number {
  return tx(() => {
    q.clearPoints.run(riderId);
    let n = 0;
    for (const p of pts) n += Number(q.insertPoint.run(riderId, Math.round(p.t), p.lat, p.lon, p.ele ?? null, p.acc ?? null).changes);
    return n;
  });
}

export const clearPoints = (riderId: string) => q.clearPoints.run(riderId);
export const countPoints = (riderId: string) => Number((q.countPoints.get(riderId) as { n: number }).n);

export interface ReplayRow {
  ride_id: string;
  gz: Uint8Array;
  summary: string;
  built_version: number;
  built_at: number;
}
export const getReplayRow = (rideId: string) => q.replayOf.get(rideId) as ReplayRow | undefined;
