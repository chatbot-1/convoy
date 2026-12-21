import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { haversine } from '@convoy/core';
import { db, getMeta, getRide, hashToken, newToken, setMeta, tx, UPLOADS_DIR } from '../db.ts';
import { buildAndStore } from '../process.ts';
import { simulateDemoRide } from './simulate.ts';

export const DEMO_ID = 'demo-kasauli';
/** Bump when the simulator or pipeline changes in a way the demo should show. */
const DEMO_VERSION = '8';


/** Creates (or refreshes) the read-only demo ride: six riders, Chandigarh to Kasauli. */
export async function ensureDemo(force = false): Promise<void> {
  if (!force && getRide(DEMO_ID) && getMeta('demo_version') === DEMO_VERSION) return;
  const started = Date.now();
  const sim = simulateDemoRide();
  const now = Date.now();
  const photoDir = path.join(UPLOADS_DIR, DEMO_ID);
  rmSync(photoDir, { recursive: true, force: true });
  mkdirSync(photoDir, { recursive: true });

  tx(() => {
    db.prepare('DELETE FROM rides WHERE id = ?').run(DEMO_ID);
    db.prepare(
      `INSERT INTO rides (id, name, start_label, end_label, ride_date, timezone, invite_code, admin_hash, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(DEMO_ID, 'Sunday sunrise run to Kasauli', 'Chandigarh', 'Kasauli', '2026-12-20', 'Asia/Kolkata', 'demo', hashToken(newToken()), now, now);
    const insRider = db.prepare(
      `INSERT INTO riders (id, ride_id, name, color, visible, token_hash, is_organizer, source, joined_at) VALUES (?, ?, ?, ?, 1, ?, ?, 'recorded', ?)`,
    );
    const insPoint = db.prepare('INSERT OR IGNORE INTO points (rider_id, t, lat, lon, ele, acc) VALUES (?, ?, ?, ?, ?, ?)');
    sim.riders.forEach((r, i) => {
      const id = `${DEMO_ID}-${r.key}`;
      insRider.run(id, DEMO_ID, r.name, r.color, hashToken(newToken()), r.key === 'kabir' ? 1 : 0, now + i);
      for (const p of r.points) insPoint.run(id, p.t, p.lat, p.lon, p.ele ?? null, p.acc ?? null);
    });
    const insPhoto = db.prepare(
      `INSERT INTO photos (id, ride_id, rider_id, taken_at, file, thumb, caption, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1200, 900, ?)`,
    );
    sim.photos.forEach((p, i) => {
      copyFileSync(path.join(import.meta.dirname, 'photos', p.file), path.join(photoDir, p.file));
      const url = `/uploads/${DEMO_ID}/${p.file}`;
      insPhoto.run(`${DEMO_ID}-photo-${i}`, DEMO_ID, `${DEMO_ID}-${p.riderKey}`, p.takenAt, url, url, p.caption, now);
    });
  });

  // Name the stops the way the group would, by where they happened.
  const { replay } = await buildAndStore(DEMO_ID);
  const labels: Record<string, string> = {};
  const named: [[number, number], string][] = [
    [sim.places.fuel, 'Fuel stop, Pinjore'],
    [sim.places.chai, 'Chai at Dharampur'],
    [sim.places.puncture, 'Puncture on the climb'],
  ];
  for (const [[lon, lat], name] of named) {
    const stop = replay.events
      .filter((e) => e.type === 'stop')
      .map((e) => ({ e, d: haversine(lat, lon, e.lat, e.lon) }))
      .sort((a, b) => a.d - b.d)[0];
    if (stop && stop.d < 600) labels[stop.e.id] = name;
  }
  db.prepare('UPDATE rides SET labels = ?, data_version = data_version + 1 WHERE id = ?').run(JSON.stringify(labels), DEMO_ID);
  await buildAndStore(DEMO_ID);
  setMeta('demo_version', DEMO_VERSION);
  console.log(`Demo ride ready (${Date.now() - started} ms)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  await ensureDemo(true);
}
