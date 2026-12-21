import { describe, expect, it } from 'vitest';
import { buildReplay } from '../src/replay.ts';
import { sketchOf } from '../src/sketch.ts';
import { sampleTrack } from '../src/sample.ts';
import type { RawPoint, RiderInput } from '../src/types.ts';

const LAT = 30.7;
const KX = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));

/**
 * Riders on one straight east-west road. Each rider is a list of legs:
 * ride to x metres at a speed, or wait for some seconds.
 */
type Leg = { to: number; v: number } | { wait: number };
function rider(id: string, startX: number, t0: number, legs: Leg[]): RiderInput {
  const pts: RawPoint[] = [];
  let x = startX;
  let t = t0;
  const push = () => pts.push({ t: t * 1000, lat: LAT, lon: 76.8 + x * KX, ele: 400 + x * 0.02, acc: 5 });
  push();
  for (const leg of legs) {
    if ('wait' in leg) {
      for (let i = 0; i < leg.wait; i++) {
        t += 1;
        push();
      }
    } else {
      const dir = Math.sign(leg.to - x);
      while ((leg.to - x) * dir > 0) {
        t += 1;
        x += dir * Math.min(leg.v, Math.abs(leg.to - x));
        push();
      }
    }
  }
  return { id, name: id[0].toUpperCase() + id.slice(1), color: '#fff', visible: true, points: pts };
}

describe('buildReplay', () => {
  // Three riders converge on a meetup at 5 km, ride together, one breaks down
  // for 15 minutes at 15 km, the others wait at a chai stop at 25 km.
  const meet = 5000;
  const riders = [
    rider('asha', 0, 0, [{ to: meet, v: 12 }, { wait: 600 }, { to: 25_000, v: 15 }, { wait: 1500 }, { to: 35_000, v: 15 }]),
    rider('bilal', 9800, 60, [{ to: meet, v: 12 }, { wait: 600 }, { to: 25_000, v: 15 }, { wait: 1500 }, { to: 35_000, v: 15 }]),
    rider('chitra', 1500, 120, [
      { to: meet, v: 12 },
      { wait: 450 },
      { to: 15_000, v: 15 },
      { wait: 900 },
      { to: 25_000, v: 15 },
      { wait: 600 },
      { to: 35_000, v: 15 },
    ]),
  ];

  const replay = buildReplay({ id: 'r1', name: 'Test ride', endLabel: 'The end', riders });
  const types = replay.events.map((e) => e.type);

  it('finds when the group formed', () => {
    expect(types).toContain('assembled');
    const a = replay.events.find((e) => e.type === 'assembled')!;
    expect(a.detail).toMatch(/All 3 riders/);
  });

  it('tells the split and the regroup in order', () => {
    const split = replay.events.find((e) => e.type === 'split');
    const regroup = replay.events.find((e) => e.type === 'regroup');
    expect(split?.title).toBe('Chitra fell behind');
    expect(regroup).toBeDefined();
    expect(regroup!.t).toBeGreaterThan(split!.t);
  });

  it('detects the roadside stop and the group stop', () => {
    const stops = replay.events.filter((e) => e.type === 'stop');
    expect(stops.some((s) => s.title === 'Chitra stopped')).toBe(true);
    expect(stops.some((s) => s.title === 'Chai stop')).toBe(true);
  });

  it('never ranks riders by speed', () => {
    for (const a of replay.awards) expect(a.title.toLowerCase()).not.toMatch(/speed|fast/);
  });

  it('keeps homes private', () => {
    for (const r of replay.riders) {
      const start = sampleTrack(r.track, r.track.t[0]);
      const original = riders.find((x) => x.id === r.id)!.points[0];
      const metres = Math.abs(start.lon - original.lon) / KX;
      expect(metres).toBeGreaterThan(480);
    }
  });

  it('respects riders who opt out', () => {
    const hidden = buildReplay({
      id: 'r2',
      name: 'Hidden',
      riders: riders.map((r) => (r.id === 'bilal' ? { ...r, visible: false } : r)),
    });
    expect(hidden.riders.map((r) => r.id)).not.toContain('bilal');
  });

  it('applies custom labels', () => {
    const chai = replay.events.find((e) => e.title === 'Chai stop')!;
    const labelled = buildReplay({ id: 'r1', name: 'x', riders, labels: { [chai.id]: 'Chai at Dharampur' } });
    expect(labelled.events.some((e) => e.title === 'Chai at Dharampur')).toBe(true);
  });

  it('places photos by time, and keeps opted-out riders’ photos out', () => {
    const photo = (id: string, riderId: string, minutes: number) => ({
      id,
      riderId,
      takenAt: (60 + minutes * 60) * 1000,
      url: `/p/${id}.jpg`,
      thumbUrl: `/p/${id}-t.jpg`,
    });
    const dev: RiderInput = { id: 'dev', name: 'Dev', color: '#fff', visible: true, points: [] };
    const out = buildReplay({
      id: 'r3',
      name: 'Photos',
      riders: [...riders.map((r) => (r.id === 'bilal' ? { ...r, visible: false } : r)), dev],
      photos: [photo('a', 'asha', 30), photo('b', 'bilal', 30), photo('d', 'dev', 40)],
    });
    const placed = out.photos.map((p) => p.id);
    expect(placed).toContain('a');
    // Bilal opted out of the replay, so his photo stays out too.
    expect(placed).not.toContain('b');
    // Dev forgot to record but their photo still lands on the group's path.
    expect(placed).toContain('d');
    expect(out.events.find((e) => e.photoId === 'd')?.title).toBe('Photo by Dev');
  });

  it('produces sane frames', () => {
    const g = replay.group;
    expect(g.t.length).toBe(g.leader.length);
    expect(Math.max(...g.spread)).toBeGreaterThan(2000);
    expect(replay.ride.distance).toBeGreaterThan(25_000);
  });

  it('sketches the route small, with stops placed along it', () => {
    const s = sketchOf(replay)!;
    expect(Math.max(s.w, s.h)).toBe(1000);
    expect(s.path.length / 2).toBeLessThanOrEqual(140);
    // A straight east-west road collapses to its two ends.
    expect(s.path.length / 2).toBeLessThan(6);
    expect(s.profile).toHaveLength(72);
    expect(s.maxEle).toBeGreaterThan(s.minEle);
    const stop = s.marks.find((m) => m.kind === 'stop')!;
    expect(stop.at).toBeGreaterThan(0.5);
    expect(stop.at).toBeLessThan(0.8);
  });
});
