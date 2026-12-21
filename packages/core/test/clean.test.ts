import { describe, expect, it } from 'vitest';
import {
  basicFilter,
  cleanTrack,
  detectStays,
  elevationGain,
  kalmanSmooth,
  removeJumps,
  trimEnds,
} from '../src/clean.ts';
import { haversine, makeProjector } from '../src/geo.ts';
import type { RawPoint } from '../src/types.ts';

const LAT = 30.7;
const M = 1 / 111_320;
/** A rider heading east at `speed` m/s for `seconds`, one fix per second. */
function eastward(seconds: number, speed = 12, t0 = 0, lon0 = 76.8): RawPoint[] {
  const kx = M / Math.cos((LAT * Math.PI) / 180);
  return Array.from({ length: seconds }, (_, i) => ({
    t: t0 + i * 1000,
    lat: LAT,
    lon: lon0 + i * speed * kx,
    ele: 400,
    acc: 5,
  }));
}

describe('basicFilter', () => {
  it('sorts, drops inaccurate fixes and keeps the better of duplicate timestamps', () => {
    const pts: RawPoint[] = [
      { t: 2000, lat: LAT, lon: 76.8, acc: 5 },
      { t: 1000, lat: LAT, lon: 76.8, acc: 80 },
      { t: 2000, lat: LAT, lon: 76.8001, acc: 3 },
      { t: 3000, lat: 0, lon: 0, acc: 3 },
    ];
    const out = basicFilter(pts, 50);
    expect(out).toHaveLength(1);
    expect(out[0].acc).toBe(3);
  });
});

describe('removeJumps', () => {
  it('drops a single multipath spike', () => {
    const pts = eastward(30);
    pts[15] = { ...pts[15], lat: pts[15].lat + 600 * M };
    const out = removeJumps(pts, 200 / 3.6);
    expect(out).toHaveLength(29);
    expect(out.every((p) => Math.abs(p.lat - LAT) < 1e-6)).toBe(true);
  });

  it('re-anchors when the first fix was the outlier', () => {
    const pts = eastward(30);
    pts[0] = { ...pts[0], lat: LAT + 2000 * M };
    const out = removeJumps(pts, 200 / 3.6);
    expect(out.at(-1)!.t).toBe(pts.at(-1)!.t);
    expect(out.length).toBeGreaterThan(20);
  });
});

describe('kalmanSmooth', () => {
  it('reduces noise on a constant-speed path', () => {
    const ts = Array.from({ length: 200 }, (_, i) => i);
    const truth = ts.map((t) => t * 10);
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
    const noisy = truth.map((v) => v + rand() * 8);
    const sm = kalmanSmooth(ts, noisy, ts.map(() => 6));
    const err = (xs: number[]) => xs.reduce((a, v, i) => a + Math.abs(v - truth[i]), 0) / xs.length;
    expect(err(sm)).toBeLessThan(err(noisy) * 0.6);
  });
});

describe('cleanTrack + trimEnds', () => {
  it('trims the first and last 500 m for privacy', () => {
    const raw = eastward(300); // 3.6 km
    const proj = makeProjector(LAT, 76.8);
    const cleaned = cleanTrack(raw, proj, 0, { maxAccuracyMeters: 50, maxSpeedKmh: 200 });
    const trimmed = trimEnds(cleaned.points, 500);
    const first = trimmed[0];
    const fromHome = haversine(raw[0].lat, raw[0].lon, first.lat, first.lon);
    expect(fromHome).toBeGreaterThanOrEqual(495);
    const toEnd = haversine(raw.at(-1)!.lat, raw.at(-1)!.lon, trimmed.at(-1)!.lat, trimmed.at(-1)!.lon);
    expect(toEnd).toBeGreaterThanOrEqual(495);
    expect(trimmed[0].d).toBe(0);
  });

  it('leaves very short tracks alone', () => {
    const proj = makeProjector(LAT, 76.8);
    const cleaned = cleanTrack(eastward(60), proj, 0, { maxAccuracyMeters: 50, maxSpeedKmh: 200 });
    expect(trimEnds(cleaned.points, 500)).toHaveLength(cleaned.points.length);
  });
});

describe('detectStays', () => {
  it('finds a 3 minute stop and ignores a 1 minute red light', () => {
    const go1 = eastward(60, 12, 0);
    const lastLon = go1.at(-1)!.lon;
    const light = Array.from({ length: 60 }, (_, i) => ({ t: 60_000 + i * 1000, lat: LAT, lon: lastLon, ele: 400, acc: 5 }));
    const go2 = eastward(60, 12, 120_000, lastLon);
    const stopLon = go2.at(-1)!.lon;
    const chai = Array.from({ length: 180 }, (_, i) => ({ t: 180_000 + i * 1000, lat: LAT, lon: stopLon, ele: 400, acc: 5 }));
    const go3 = eastward(60, 12, 360_000, stopLon);
    const proj = makeProjector(LAT, 76.8);
    const { points } = cleanTrack([...go1, ...light, ...go2, ...chai, ...go3], proj, 0, {
      maxAccuracyMeters: 50,
      maxSpeedKmh: 200,
    });
    const stays = detectStays(points, 45, 120);
    expect(stays).toHaveLength(1);
    expect(stays[0].t1 - stays[0].t0).toBeGreaterThan(160);
  });
});

describe('elevationGain', () => {
  it('ignores jitter but counts a real climb', () => {
    const flatNoisy = Array.from({ length: 100 }, (_, i) => 500 + (i % 2 ? 2 : -2));
    expect(elevationGain(flatNoisy)).toBe(0);
    const climb = Array.from({ length: 101 }, (_, i) => 500 + i * 3);
    expect(elevationGain(climb)).toBeGreaterThan(290);
  });
});
