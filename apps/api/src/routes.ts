import { mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { nextColor, type RawPoint } from '@convoy/core';
import { parseTrackFile, toGpx, TrackParseError } from '@convoy/core/gpx';
import {
  bumpVersion as bump,
  clearPoints,
  countPoints,
  db,
  getPhoto,
  getPoints,
  getReplayRow,
  getRide,
  getRideByInvite,
  getRider,
  hashToken,
  insertPoints,
  listPhotos,
  listRiders,
  newToken,
  replacePoints,
  shortId,
  tx,
  UPLOADS_DIR,
  type PhotoRow,
  type RideRow,
  type RiderWithCounts,
} from './db.ts';
import {
  access,
  color,
  HttpError,
  isoDate,
  notFound,
  requireAdmin,
  requireWrite,
  text,
  timezone,
  type Access,
} from './http.ts';
import { replayFor, scheduleRebuild } from './process.ts';

export const api = Router();

const trackUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 24 } });
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 2 } });

// ---------- shapes sent to the browser ----------

function rideJson(r: RideRow) {
  return {
    id: r.id,
    name: r.name,
    startLabel: r.start_label,
    endLabel: r.end_label,
    date: r.ride_date,
    timezone: r.timezone,
    inviteCode: r.invite_code,
    isDemo: !!r.is_demo,
    labels: JSON.parse(r.labels) as Record<string, string>,
    options: JSON.parse(r.options) as Record<string, unknown>,
    dataVersion: r.data_version,
    createdAt: r.created_at,
  };
}

function riderJson(r: RiderWithCounts | (Omit<RiderWithCounts, 'points' | 'first_t' | 'last_t'> & Partial<RiderWithCounts>)) {
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    visible: !!r.visible,
    isOrganizer: !!r.is_organizer,
    source: r.source,
    points: r.points ?? 0,
    firstT: r.first_t ?? null,
    lastT: r.last_t ?? null,
    joinedAt: r.joined_at,
  };
}

function photoJson(p: PhotoRow) {
  return {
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
  };
}

const param = (req: Request, name: string) => String(req.params[name]);

/** Something in the ride changed: mark the replay stale and rebuild it soon. */
function bumpVersion(rideId: string) {
  bump(rideId);
  scheduleRebuild(rideId);
}

// ---------- rides ----------

api.get('/health', (_req, res) => {
  res.json({ ok: true });
});

/** Summaries for the rides this browser knows about, plus the demo. */
api.get('/rides', (req, res) => {
  const ids = String(req.query.ids ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 100);
  const rows = db
    .prepare(
      `SELECT * FROM rides WHERE is_demo = 1 ${ids.length ? `OR id IN (${ids.map(() => '?').join(',')})` : ''}
       ORDER BY is_demo ASC, COALESCE(ride_date, '') DESC, created_at DESC`,
    )
    .all(...ids) as unknown as RideRow[];
  res.json(
    rows.map((r) => {
      const replay = getReplayRow(r.id);
      return {
        ...rideJson(r),
        riders: listRiders(r.id).map((x) => ({ id: x.id, name: x.name, color: x.color, points: x.points })),
        summary: replay ? JSON.parse(replay.summary) : null,
        replayFresh: !!replay && replay.built_version === r.data_version,
      };
    }),
  );
});

api.post('/rides', (req, res) => {
  const b = req.body ?? {};
  const name = text(b.name, 'ride name', { required: true, max: 70 })!;
  const organizerName = text(b.organizer?.name, 'your name', { required: true, max: 32 })!;
  const organizerColor = color(b.organizer?.color);
  const now = Date.now();
  const id = shortId(10);
  const adminToken = newToken();
  const riderToken = newToken();
  const riderId = shortId(10);
  tx(() => {
    db.prepare(
      `INSERT INTO rides (id, name, start_label, end_label, ride_date, timezone, invite_code, admin_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      name,
      text(b.startLabel, 'start', { max: 40 }),
      text(b.endLabel, 'destination', { max: 40 }),
      isoDate(b.date),
      timezone(b.timezone),
      shortId(8),
      hashToken(adminToken),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO riders (id, ride_id, name, color, visible, token_hash, is_organizer, joined_at) VALUES (?, ?, ?, ?, 1, ?, 1, ?)`,
    ).run(riderId, id, organizerName, organizerColor, hashToken(riderToken), now);
  });
  const ride = getRide(id)!;
  res.status(201).json({
    ride: rideJson(ride),
    rider: riderJson({ ...getRider(id, riderId)!, points: 0, first_t: null, last_t: null }),
    adminToken,
    riderToken,
  });
});

api.get('/rides/:id', (req, res) => {
  const a = access(req, param(req, 'id'));
  const replay = getReplayRow(a.ride.id);
  res.json({
    ride: rideJson(a.ride),
    riders: listRiders(a.ride.id).map(riderJson),
    photos: listPhotos(a.ride.id).map(photoJson),
    you: { admin: a.admin, riderId: a.riderId },
    replay: replay
      ? {
          builtAt: replay.built_at,
          fresh: replay.built_version === a.ride.data_version,
          summary: JSON.parse(replay.summary),
        }
      : null,
  });
});

api.patch('/rides/:id', (req, res) => {
  const a = access(req, param(req, 'id'));
  requireAdmin(a);
  const b = req.body ?? {};
  const r = a.ride;
  const labels = JSON.parse(r.labels) as Record<string, string>;
  if (b.labels && typeof b.labels === 'object') {
    for (const [k, v] of Object.entries(b.labels)) {
      if (!/^[a-z0-9-]{1,60}$/i.test(k)) continue;
      const t = text(v, 'event name', { max: 48 });
      if (t) labels[k] = t;
      else delete labels[k];
    }
  }
  const options = JSON.parse(r.options) as Record<string, unknown>;
  if (b.privacyTrimMeters !== undefined) {
    const m = Number(b.privacyTrimMeters);
    if (![0, 250, 500, 1000].includes(m)) throw new HttpError(400, 'Choose 0, 250, 500 or 1000 metres.');
    options.privacyTrimMeters = m;
  }
  db.prepare(
    `UPDATE rides SET name = ?, start_label = ?, end_label = ?, ride_date = ?, labels = ?, options = ?,
       data_version = data_version + 1, updated_at = ? WHERE id = ?`,
  ).run(
    b.name !== undefined ? text(b.name, 'ride name', { required: true, max: 70 })! : r.name,
    b.startLabel !== undefined ? text(b.startLabel, 'start', { max: 40 }) : r.start_label,
    b.endLabel !== undefined ? text(b.endLabel, 'destination', { max: 40 }) : r.end_label,
    b.date !== undefined ? isoDate(b.date) : r.ride_date,
    JSON.stringify(labels),
    JSON.stringify(options),
    Date.now(),
    r.id,
  );
  scheduleRebuild(r.id);
  res.json({ ride: rideJson(getRide(r.id)!) });
});

api.delete('/rides/:id', (req, res) => {
  const a = access(req, param(req, 'id'));
  requireAdmin(a);
  db.prepare('DELETE FROM rides WHERE id = ?').run(a.ride.id);
  rmSync(path.join(UPLOADS_DIR, a.ride.id), { recursive: true, force: true });
  res.status(204).end();
});

// ---------- invites ----------

api.get('/invites/:code', (req, res) => {
  const ride = getRideByInvite(param(req, 'code'));
  if (!ride) throw notFound('That invite');
  res.json({
    ride: { id: ride.id, name: ride.name, startLabel: ride.start_label, endLabel: ride.end_label, date: ride.ride_date, isDemo: !!ride.is_demo },
    riders: listRiders(ride.id).map((r) => ({ id: r.id, name: r.name, color: r.color, isOrganizer: !!r.is_organizer })),
    sketch: (() => {
      const row = getReplayRow(ride.id);
      return row ? (JSON.parse(row.summary).sketch ?? null) : null;
    })(),
  });
});

api.post('/invites/:code/join', (req, res) => {
  const ride = getRideByInvite(param(req, 'code'));
  if (!ride) throw notFound('That invite');
  if (ride.is_demo) throw new HttpError(403, 'The demo ride is read-only. Start your own ride to try this.');
  const b = req.body ?? {};
  const name = text(b.name, 'name', { required: true, max: 32 })!;
  const existing = listRiders(ride.id);
  if (existing.length >= 40) throw new HttpError(409, 'This ride already has 40 riders.');
  let c = color(b.color);
  if (existing.some((r) => r.color === c)) c = nextColor(existing.map((r) => r.color));
  const id = shortId(10);
  const token = newToken();
  db.prepare(
    `INSERT INTO riders (id, ride_id, name, color, visible, token_hash, is_organizer, joined_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(id, ride.id, name, c, b.visible === false ? 0 : 1, hashToken(token), Date.now());
  bumpVersion(ride.id);
  res.status(201).json({ rideId: ride.id, rider: riderJson({ ...getRider(ride.id, id)!, points: 0, first_t: null, last_t: null }), riderToken: token });
});

// ---------- riders ----------

api.patch('/rides/:id/riders/:riderId', (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  requireWrite(a, riderId);
  const r = getRider(a.ride.id, riderId);
  if (!r) throw notFound('That rider');
  const b = req.body ?? {};
  db.prepare('UPDATE riders SET name = ?, color = ?, visible = ? WHERE id = ?').run(
    b.name !== undefined ? text(b.name, 'name', { required: true, max: 32 })! : r.name,
    b.color !== undefined ? color(b.color) : r.color,
    b.visible !== undefined ? (b.visible ? 1 : 0) : r.visible,
    r.id,
  );
  bumpVersion(a.ride.id);
  const fresh = listRiders(a.ride.id).find((x) => x.id === r.id)!;
  res.json({ rider: riderJson(fresh) });
});

api.delete('/rides/:id/riders/:riderId', (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  requireWrite(a, riderId);
  const r = getRider(a.ride.id, riderId);
  if (!r) throw notFound('That rider');
  if (r.is_organizer) throw new HttpError(409, 'The organizer stays with the ride. Delete the ride instead.');
  for (const p of listPhotos(a.ride.id).filter((p) => p.rider_id === r.id)) removePhotoFiles(p);
  db.prepare('DELETE FROM riders WHERE id = ?').run(r.id);
  bumpVersion(a.ride.id);
  res.status(204).end();
});

function cleanPoints(input: unknown): RawPoint[] {
  if (!Array.isArray(input)) throw new HttpError(400, 'Send points as a list.');
  if (input.length > 20_000) throw new HttpError(413, 'Send at most 20,000 points at a time.');
  const out: RawPoint[] = [];
  for (const p of input) {
    if (!p || typeof p !== 'object') continue;
    const { t, lat, lon, ele, acc } = p as Record<string, unknown>;
    if (typeof t !== 'number' || typeof lat !== 'number' || typeof lon !== 'number') continue;
    if (!Number.isFinite(t) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.push({
      t,
      lat,
      lon,
      ele: typeof ele === 'number' && Number.isFinite(ele) ? ele : null,
      acc: typeof acc === 'number' && Number.isFinite(acc) ? acc : null,
    });
  }
  return out;
}

/** Recorder uploads. Idempotent: re-sending a batch after a flaky connection is safe. */
api.post('/rides/:id/riders/:riderId/points', (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  requireWrite(a, riderId);
  const pts = cleanPoints(req.body?.points);
  const inserted = insertPoints(riderId, pts);
  if (inserted > 0) {
    db.prepare("UPDATE riders SET source = 'recorded' WHERE id = ? AND source IS NULL").run(riderId);
    bumpVersion(a.ride.id);
  }
  res.json({ inserted, total: countPoints(riderId) });
});

api.delete('/rides/:id/riders/:riderId/points', (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  requireWrite(a, riderId);
  clearPoints(riderId);
  db.prepare('UPDATE riders SET source = NULL WHERE id = ?').run(riderId);
  bumpVersion(a.ride.id);
  res.status(204).end();
});

function readTrack(file: Express.Multer.File) {
  try {
    return parseTrackFile(file.buffer.toString('utf8'));
  } catch (e) {
    if (e instanceof TrackParseError) throw new HttpError(422, `${file.originalname}: ${e.message}`);
    throw e;
  }
}

api.post('/rides/:id/riders/:riderId/track', trackUpload.single('file'), (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  requireWrite(a, riderId);
  if (!getRider(a.ride.id, riderId)) throw notFound('That rider');
  if (!req.file) throw new HttpError(400, 'Choose a GPX or TCX file.');
  const parsed = readTrack(req.file);
  const n = replacePoints(riderId, parsed.points);
  db.prepare("UPDATE riders SET source = 'file' WHERE id = ?").run(riderId);
  bumpVersion(a.ride.id);
  res.json({ points: n, name: parsed.name });
});

/** Organizer shortcut: drop everyone's GPX files in at once, one rider per file. */
api.post('/rides/:id/import', trackUpload.array('files', 24), (req, res) => {
  const a = access(req, param(req, 'id'));
  requireAdmin(a);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw new HttpError(400, 'Choose one or more GPX or TCX files.');
  const results: { file: string; rider?: ReturnType<typeof riderJson>; error?: string }[] = [];
  for (const f of files) {
    try {
      const parsed = readTrack(f);
      const fromFile = path
        .basename(f.originalname, path.extname(f.originalname))
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      // "kabir_singh.gpx" reads better as "Kabir Singh".
      const tidy = fromFile && fromFile === fromFile.toLowerCase() ? fromFile.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : fromFile;
      const name = (tidy || parsed.name || 'Rider').slice(0, 32);
      const used = listRiders(a.ride.id).map((r) => r.color);
      const id = shortId(10);
      db.prepare(
        `INSERT INTO riders (id, ride_id, name, color, visible, token_hash, is_organizer, source, joined_at) VALUES (?, ?, ?, ?, 1, ?, 0, 'file', ?)`,
      ).run(id, a.ride.id, name, nextColor(used), hashToken(newToken()), Date.now());
      replacePoints(id, parsed.points);
      results.push({ file: f.originalname, rider: riderJson(listRiders(a.ride.id).find((r) => r.id === id)!) });
    } catch (e) {
      results.push({ file: f.originalname, error: e instanceof Error ? e.message : 'Could not read this file.' });
    }
  }
  bumpVersion(a.ride.id);
  res.json({ results });
});

api.get('/rides/:id/riders/:riderId/gpx', (req, res) => {
  const a = access(req, param(req, 'id'));
  const riderId = param(req, 'riderId');
  if (!a.admin && a.riderId !== riderId && !a.ride.is_demo) throw new HttpError(403, 'Only this rider or the organizer can download this track.');
  const r = getRider(a.ride.id, riderId);
  if (!r) throw notFound('That rider');
  const safe = `${a.ride.name}-${r.name}`.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  res.setHeader('Content-Type', 'application/gpx+xml');
  res.setHeader('Content-Disposition', `attachment; filename="${safe || 'track'}.gpx"`);
  res.send(toGpx(`${a.ride.name} (${r.name})`, getPoints(r.id)));
});

// ---------- photos ----------

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function removePhotoFiles(p: PhotoRow) {
  for (const url of [p.file, p.thumb]) {
    if (!url.startsWith('/uploads/')) continue;
    try {
      unlinkSync(path.join(UPLOADS_DIR, url.slice('/uploads/'.length)));
    } catch {
      /* already gone */
    }
  }
}

const num = (v: unknown) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

api.post(
  '/rides/:id/photos',
  photoUpload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'thumb', maxCount: 1 },
  ]),
  (req, res) => {
    const a = access(req, param(req, 'id'));
    requireWrite(a);
    const riderId = a.riderId ?? text(req.body?.riderId, 'rider');
    if (!riderId || !getRider(a.ride.id, riderId)) throw new HttpError(400, 'Join the ride before adding photos.');
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const photo = files?.photo?.[0];
    const thumb = files?.thumb?.[0] ?? photo;
    if (!photo || !thumb) throw new HttpError(400, 'Choose a photo.');
    const ext = EXT[photo.mimetype];
    const thumbExt = EXT[thumb.mimetype];
    if (!ext || !thumbExt) throw new HttpError(415, 'Photos must be JPEG, PNG or WebP.');
    const id = shortId(12);
    const dir = path.join(UPLOADS_DIR, a.ride.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${id}.${ext}`), photo.buffer);
    writeFileSync(path.join(dir, `${id}-thumb.${thumbExt}`), thumb.buffer);
    const lat = num(req.body?.lat);
    const lon = num(req.body?.lon);
    db.prepare(
      `INSERT INTO photos (id, ride_id, rider_id, taken_at, lat, lon, file, thumb, caption, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      a.ride.id,
      riderId,
      num(req.body?.takenAt),
      lat != null && Math.abs(lat) <= 90 ? lat : null,
      lon != null && Math.abs(lon) <= 180 ? lon : null,
      `/uploads/${a.ride.id}/${id}.${ext}`,
      `/uploads/${a.ride.id}/${id}-thumb.${thumbExt}`,
      text(req.body?.caption, 'caption', { max: 80 }),
      num(req.body?.width),
      num(req.body?.height),
      Date.now(),
    );
    bumpVersion(a.ride.id);
    res.status(201).json({ photo: photoJson(getPhoto(a.ride.id, id)!) });
  },
);

function ownPhoto(a: Access, photoId: string) {
  const p = getPhoto(a.ride.id, photoId);
  if (!p) throw notFound('That photo');
  requireWrite(a, a.admin ? undefined : p.rider_id);
  return p;
}

api.patch('/rides/:id/photos/:photoId', (req, res) => {
  const a = access(req, param(req, 'id'));
  const p = ownPhoto(a, param(req, 'photoId'));
  db.prepare('UPDATE photos SET caption = ? WHERE id = ?').run(text(req.body?.caption, 'caption', { max: 80 }), p.id);
  bumpVersion(a.ride.id);
  res.json({ photo: photoJson(getPhoto(a.ride.id, p.id)!) });
});

api.delete('/rides/:id/photos/:photoId', (req, res) => {
  const a = access(req, param(req, 'id'));
  const p = ownPhoto(a, param(req, 'photoId'));
  removePhotoFiles(p);
  db.prepare('DELETE FROM photos WHERE id = ?').run(p.id);
  bumpVersion(a.ride.id);
  res.status(204).end();
});

// ---------- replay ----------

api.get('/rides/:id/replay', async (req: Request, res: Response) => {
  const ride = getRide(param(req, 'id'));
  if (!ride) throw notFound();
  const { gz } = await replayFor(ride.id);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  if (/\bgzip\b/.test(req.get('accept-encoding') ?? '')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.end(Buffer.from(gz));
  } else {
    res.end(gunzipSync(gz));
  }
});
