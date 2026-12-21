/**
 * Simulates a realistic six-rider Sunday run from Chandigarh to Kasauli on real
 * road geometry and elevation (see route-data.json). Phones are imperfect on
 * purpose: correlated GPS noise, altitude drift, adaptive sampling when parked,
 * a few wild jumps, poor-accuracy fixes and one dead zone. That is exactly what
 * the processing pipeline has to cope with on real rides.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { RawPoint } from '@convoy/core';

type LLE = [number, number, number];
interface RouteData {
  common: LLE[];
  homes: Record<string, LLE[]>;
}

const data: RouteData = JSON.parse(
  readFileSync(fileURLToPath(new URL('./route-data.json', import.meta.url)), 'utf8'),
);

// ---------- helpers ----------

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(1e-9, next());
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, gauss, range: (a: number, b: number) => a + (b - a) * next() };
}

const M_PER_DEG = 111_320;
const toRad = Math.PI / 180;

interface Road {
  lon: number[];
  lat: number[];
  ele: number[];
  cum: number[];
  vmax: number[];
  length: number;
}

/** A road with a physically plausible speed limit per point: curves, climbs, braking. */
function makeRoad(coords: LLE[], cruise: number): Road {
  const n = coords.length;
  const lon = coords.map((c) => c[0]);
  const lat = coords.map((c) => c[1]);
  const ele = coords.map((c) => c[2]);
  const cum = new Array(n).fill(0);
  const kx = Math.cos(lat[0] * toRad) * M_PER_DEG;
  const xs = lon.map((v) => v * kx);
  const ys = lat.map((v) => v * M_PER_DEG);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  const heading = (i: number) => {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    return Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);
  };
  const vmax = new Array(n).fill(cruise);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3);
    let dθ = Math.abs(heading(b) - heading(a));
    if (dθ > Math.PI) dθ = 2 * Math.PI - dθ;
    const ds = Math.max(1, cum[b] - cum[a]);
    const kappa = dθ / ds;
    const vCurve = kappa > 1e-5 ? Math.sqrt(2.1 / kappa) : cruise;
    const g = Math.max(-0.1, Math.min(0.15, (ele[b] - ele[a]) / ds));
    const vGrade = cruise * Math.max(0.62, 1 - 2.6 * Math.max(0, g));
    vmax[i] = Math.max(4, Math.min(cruise, vCurve, vGrade));
  }
  // Accelerate and brake like a loaded motorcycle.
  for (let i = 1; i < n; i++) vmax[i] = Math.min(vmax[i], Math.sqrt(vmax[i - 1] ** 2 + 2 * 1.1 * (cum[i] - cum[i - 1])));
  for (let i = n - 2; i >= 0; i--) vmax[i] = Math.min(vmax[i], Math.sqrt(vmax[i + 1] ** 2 + 2 * 1.8 * (cum[i + 1] - cum[i])));
  return { lon, lat, ele, cum, vmax, length: cum[n - 1] };
}

function locate(road: Road, s: number) {
  const n = road.cum.length;
  const c = Math.max(0, Math.min(road.length, s));
  let lo = 0, hi = n - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (road.cum[mid] <= c) lo = mid;
    else hi = mid;
  }
  const seg = road.cum[hi] - road.cum[lo];
  const f = seg > 0 ? (c - road.cum[lo]) / seg : 0;
  const lon = road.lon[lo] + (road.lon[hi] - road.lon[lo]) * f;
  const lat = road.lat[lo] + (road.lat[hi] - road.lat[lo]) * f;
  const ele = road.ele[lo] + (road.ele[hi] - road.ele[lo]) * f;
  const kx = Math.cos(lat * toRad);
  const hx = (road.lon[hi] - road.lon[lo]) * kx;
  const hy = road.lat[hi] - road.lat[lo];
  const hl = Math.hypot(hx, hy) || 1;
  return { lon, lat, ele, dx: hx / hl, dy: hy / hl, vmax: road.vmax[lo] + (road.vmax[hi] - road.vmax[lo]) * f };
}

function nearestS(road: Road, lon: number, lat: number) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < road.lon.length; i++) {
    const d = Math.hypot((road.lon[i] - lon) * Math.cos(lat * toRad), road.lat[i] - lat);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return road.cum[best];
}

/** 2026-12-20 (a Sunday) at h:m:s in India Standard Time, as epoch ms. */
const ist = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 20, h, m, s) - (5 * 60 + 30) * 60_000;

// ---------- the cast ----------

interface Cast {
  key: string;
  name: string;
  color: string;
  /** When they mean to reach the meetup; departure is worked out from it. */
  arrive: number;
  pace: number;
}

export const DEMO_CAST: Cast[] = [
  { key: 'meher', name: 'Meher', color: '#3EC5FF', arrive: ist(6, 23), pace: 1.02 },
  { key: 'tanvi', name: 'Tanvi', color: '#2FE0B5', arrive: ist(6, 27, 30), pace: 0.97 },
  { key: 'kabir', name: 'Kabir', color: '#FF6B4A', arrive: ist(6, 13), pace: 1.0 },
  { key: 'zoya', name: 'Zoya', color: '#FF5FA8', arrive: ist(6, 21), pace: 1.05 },
  { key: 'vikram', name: 'Vikram', color: '#A99BFF', arrive: ist(6, 17), pace: 0.98 },
  { key: 'rohan', name: 'Rohan', color: '#B6E35A', arrive: ist(6, 25), pace: 1.04 },
];

/** Rough door-to-meetup time, so each rider can leave home at a sensible minute. */
function travelEstimate(road: Road, pace: number, lights: { dur: number }[]): number {
  let t = 20;
  for (let i = 1; i < road.cum.length; i++) t += (road.cum[i] - road.cum[i - 1]) / Math.max(2, road.vmax[i] * pace);
  for (const l of lights) t += l.dur + 14;
  return t * 1000;
}

/** Who rides where in the formation (metres behind the front) as the ride unfolds. */
function formation(sP: number, chai: number): Record<string, number> {
  if (sP < 12_400) return { kabir: 0, meher: -70, zoya: -140, rohan: -210, tanvi: -290, vikram: -370 };
  if (sP < 23_200) return { kabir: 0, zoya: -75, meher: -150, rohan: -225, tanvi: -300, vikram: -385 };
  if (sP < 25_800) return { zoya: 0, rohan: -85, kabir: -175, meher: -265, tanvi: -350, vikram: -430 };
  if (sP < chai + 50) return { zoya: 0, rohan: -120, kabir: -560, meher: -690, tanvi: -810, vikram: -900 };
  return { meher: 0, kabir: -80, zoya: -160, rohan: -240, tanvi: -320, vikram: -400 };
}

export interface DemoPhoto {
  riderKey: string;
  takenAt: number;
  file: string;
  caption: string;
}

export interface DemoRide {
  riders: { key: string; name: string; color: string; points: RawPoint[] }[];
  photos: DemoPhoto[];
  places: { fuel: [number, number]; chai: [number, number]; puncture: [number, number] };
}

export function simulateDemoRide(seed = 20_261_220): DemoRide {
  const R = rng(seed);
  const common = makeRoad(data.common, 17.5);
  const PINJORE: [number, number] = [76.9155, 30.7906];
  const DHARAMPUR: [number, number] = [77.0124, 30.8992];
  const sFuel = nearestS(common, ...PINJORE) + 380;
  const sChai = nearestS(common, ...DHARAMPUR) + 60;
  const sPuncture = 30_400;
  const sGap = 33_600;

  type Phase = 'idle' | 'home' | 'meetup' | 'convoy' | 'done';
  interface Sim extends Cast {
    depart: number;
    home: Road;
    phase: Phase;
    s: number;
    v: number;
    lights: { s: number; dur: number; until?: number }[];
    arrived?: number;
    lane: number;
    parkLat: number;
    still: number;
    lastRec: number;
    nx: number;
    ny: number;
    nz: number;
    eleBias: number;
    stopRecAt?: number;
    mode: 'formation' | 'puncture' | 'chase';
    modeUntil?: number;
    gapUntil?: number;
    points: RawPoint[];
  }

  const sims: Sim[] = DEMO_CAST.map((c, i) => {
    const home = makeRoad(data.homes[c.key], 12);
    const lights = [] as Sim['lights'];
    const count = 1 + Math.floor(R.next() * 2);
    for (let k = 0; k < count; k++)
      lights.push({ s: home.length * R.range(0.25, 0.85), dur: R.range(35, 85) });
    lights.sort((a, b) => a.s - b.s);
    return {
      ...c,
      depart: c.arrive - travelEstimate(home, c.pace, lights),
      home,
      phase: 'idle',
      s: 0,
      v: 0,
      lights,
      lane: (i % 2 ? 1 : -1) * R.range(0.6, 1.6),
      parkLat: (i - 2.5) * R.range(2.6, 3.4),
      still: 0,
      lastRec: -Infinity,
      nx: 0,
      ny: 0,
      nz: 0,
      eleBias: R.range(-6, 6),
      mode: 'formation',
      points: [],
    };
  });
  const byKey = Object.fromEntries(sims.map((s) => [s.key, s]));

  // The pace of the group: the front of the formation.
  const P = {
    started: false,
    s: 0,
    v: 0,
    stopIdx: 0,
    stoppedAt: -1,
    leaveAt: Infinity,
    finishedAt: -1,
  };
  const pStops = [
    { s: sFuel, dur: 8 * 60 },
    { s: sChai, dur: -1 }, // leaves when everyone is back together
    { s: common.length - 2, dur: Infinity },
  ];
  let depart = Infinity;
  let punctureAt = -1;
  let tvArrivedChai = -1;
  let fuelStopAt = -1;
  let chaiStopAt = -1;
  let puncturePos: [number, number] = [0, 0];

  const t0 = Math.min(...sims.map((s) => s.depart)) - 60_000;
  const dtS = 1;

  for (let t = t0; ; t += dtS * 1000) {
    // ----- pace -----
    if (!P.started && t >= depart) P.started = true;
    if (P.started && P.finishedAt < 0) {
      const stop = pStops[P.stopIdx];
      if (P.stoppedAt >= 0) {
        if (stop.dur === -1 && tvArrivedChai > 0)
          P.leaveAt = Math.max(P.stoppedAt + 25 * 60_000, tvArrivedChai + 21 * 60_000);
        if (t >= P.leaveAt) {
          P.stoppedAt = -1;
          P.stopIdx++;
        }
      } else {
        const toStop = stop.s - P.s;
        const paceBoost = P.s > 23_200 && P.s < sChai ? 1.0 : 0.9;
        let vt = locate(common, P.s).vmax * paceBoost;
        vt = Math.min(vt, Math.sqrt(2 * 1.4 * Math.max(0, toStop)));
        P.v += Math.max(-2, Math.min(1.0, vt - P.v));
        P.v = Math.max(0, P.v);
        P.s += P.v * dtS;
        if (toStop < 1.5 && P.v < 0.6) {
          P.s = stop.s;
          P.v = 0;
          P.stoppedAt = t;
          P.leaveAt = stop.dur === Infinity ? Infinity : stop.dur > 0 ? t + stop.dur * 1000 : Infinity;
          if (P.stopIdx === 0) fuelStopAt = t;
          if (P.stopIdx === 1) chaiStopAt = t;
          if (stop.dur === Infinity) P.finishedAt = t;
        }
      }
    }
    const pParked = P.stoppedAt >= 0;
    const parkS = pStops[Math.min(P.stopIdx, pStops.length - 1)].s;
    const form = formation(P.s, sChai);
    const orderIdx = Object.entries(form)
      .sort((a, b) => b[1] - a[1])
      .reduce<Record<string, number>>((acc, [k], i) => ((acc[k] = i), acc), {});

    // ----- riders -----
    let allDone = true;
    for (const r of sims) {
      if (r.phase === 'done') continue;
      allDone = false;

      if (r.phase === 'idle') {
        if (t >= r.depart) r.phase = 'home';
      } else if (r.phase === 'home') {
        const here = locate(r.home, r.s);
        let vt = here.vmax * r.pace;
        const light = r.lights.find((l) => l.until === undefined || t < l.until);
        if (light) {
          const toLight = light.s - r.s;
          if (light.until === undefined) {
            vt = Math.min(vt, Math.sqrt(2 * 1.6 * Math.max(0, toLight)));
            if (toLight < 2 && r.v < 0.7) light.until = t + light.dur * 1000;
          } else vt = 0;
        }
        vt = Math.min(vt, Math.sqrt(2 * 1.5 * Math.max(0, r.home.length - r.s)));
        r.v += Math.max(-2.2, Math.min(1.3, vt - r.v));
        r.v = Math.max(0, r.v);
        r.s += r.v * dtS;
        if (r.home.length - r.s < 3 && r.v < 0.8) {
          r.phase = 'meetup';
          r.arrived = t;
          r.v = 0;
          if (sims.every((x) => x.arrived)) depart = Math.max(...sims.map((x) => x.arrived!)) + 4 * 60_000;
        }
      } else if (r.phase === 'meetup') {
        if (P.started) {
          r.phase = 'convoy';
          r.s = 0;
          r.v = 0;
        }
      } else if (r.phase === 'convoy') {
        const vlim = locate(common, r.s).vmax * 1.14;
        // Story beats: Tanvi's rear tyre gives up on the climb; the sweep stays with her.
        if (r.key === 'tanvi' && punctureAt < 0 && r.s >= sPuncture) {
          punctureAt = t;
          const at = locate(common, r.s + 35);
          puncturePos = [at.lon, at.lat];
          for (const k of ['tanvi', 'vikram']) {
            byKey[k].mode = 'puncture';
            byKey[k].modeUntil = t + 19 * 60_000;
          }
        }
        if (r.mode === 'puncture' && t >= r.modeUntil!) r.mode = 'chase';

        let target: number;
        let vdes: number;
        if (r.mode === 'puncture') {
          const tanvi = byKey.tanvi;
          target = r.key === 'tanvi' ? sPuncture + 35 : Math.min(tanvi.s - 14, sPuncture + 21);
          const e = target - r.s;
          vdes = Math.min(vlim, Math.sqrt(2 * 1.6 * Math.max(0, e)));
        } else if (r.mode === 'chase' && pParked && P.stopIdx === 1) {
          target = parkS - (r.key === 'tanvi' ? 30 : 36);
          const e = target - r.s;
          vdes = Math.min(vlim * 0.96, Math.sqrt(2 * 1.5 * Math.max(0, e)));
          if (e < 2 && r.v < 0.6 && tvArrivedChai < 0 && r.key === 'vikram') tvArrivedChai = t;
        } else {
          if (r.mode === 'chase') r.mode = 'formation';
          const wobble = 14 * Math.sin(t / 61_000 + r.parkLat);
          if (pParked) {
            target = parkS - 6 * (orderIdx[r.key] ?? 0);
            const e = target - r.s;
            vdes = Math.min(vlim, Math.sqrt(2 * 1.5 * Math.max(0, e)), 0.09 * Math.max(0, e) + 1.2);
            if (e < 0.5) vdes = 0;
          } else {
            target = P.s + (form[r.key] ?? -400) + wobble;
            const e = target - r.s;
            vdes = P.v + 0.06 * e;
            const floor = r.v > 3 ? 0.55 * P.v : 0;
            vdes = Math.max(floor, Math.min(vlim, vdes));
          }
        }
        r.v += Math.max(-2.2, Math.min(1.3, vdes - r.v));
        r.v = Math.max(0, r.v);
        r.s = Math.min(common.length, r.s + r.v * dtS);
        if (P.finishedAt > 0 && r.stopRecAt === undefined && r.v < 0.3 && pParked)
          r.stopRecAt = t + R.range(3, 9) * 60_000;
        if (r.stopRecAt !== undefined && t >= r.stopRecAt) r.phase = 'done';
        // Rohan's phone drops out in a dead zone above Jabli.
        if (r.key === 'rohan' && r.gapUntil === undefined && r.s >= sGap) r.gapUntil = t + 150_000;
      }

      // ----- the phone -----
      if (r.phase === 'idle' && t < r.depart - 40_000) continue;
      r.still = r.v < 0.5 ? r.still + dtS : 0;
      const interval = r.still > 20 ? 10_000 : 1000; // adaptive sampling saves battery
      if (t - r.lastRec < interval) continue;
      if (r.gapUntil !== undefined && t < r.gapUntil && t > r.gapUntil - 150_000) continue;
      r.lastRec = t;

      const onCommon = r.phase === 'convoy' || r.phase === 'done';
      const road = onCommon ? common : r.home;
      const here = locate(road, r.s);
      const parked = r.v < 0.5;
      const lateral = parked ? r.parkLat : r.lane + 0.4 * Math.sin(t / 9000 + r.parkLat);
      // Correlated GPS error (AR(1)), worse in the hills.
      const hills = here.ele > 900 ? 1.35 : 1;
      r.nx = 0.93 * r.nx + R.gauss() * 0.9 * hills;
      r.ny = 0.93 * r.ny + R.gauss() * 0.9 * hills;
      r.nz = 0.97 * r.nz + R.gauss() * 0.7;
      const ex = -here.dy * lateral + r.nx;
      const ey = here.dx * lateral + r.ny;
      let lat = here.lat + ey / M_PER_DEG;
      let lon = here.lon + ex / (M_PER_DEG * Math.cos(here.lat * toRad));
      let acc = (3.5 + R.next() * 4) * hills;
      // Occasional nonsense: a multipath jump, or a fix the phone itself flags as poor.
      if (r.key === 'tanvi' && !parked && R.next() < 0.0009) {
        const a = R.next() * Math.PI * 2;
        const d = R.range(280, 700);
        lat += (Math.sin(a) * d) / M_PER_DEG;
        lon += (Math.cos(a) * d) / (M_PER_DEG * Math.cos(lat * toRad));
        acc = 14;
      } else if (r.key === 'meher' && !parked && R.next() < 0.0015) {
        lat += 130 / M_PER_DEG;
        acc = 68;
      }
      r.points.push({
        t,
        lat: Math.round(lat * 1e7) / 1e7,
        lon: Math.round(lon * 1e7) / 1e7,
        ele: Math.round((here.ele + r.eleBias + r.nz * 3) * 10) / 10,
        acc: Math.round(acc * 10) / 10,
      });
    }
    if (allDone || t - t0 > 6 * 3600_000) break;
  }

  const min = 60_000;
  const photos: DemoPhoto[] = [
    { riderKey: 'meher', takenAt: fuelStopAt + 4 * min, file: 'blue-hour.svg', caption: 'Blue hour at the fuel stop' },
    { riderKey: 'vikram', takenAt: punctureAt + 11 * min, file: 'sunrise.svg', caption: 'Puncture with a view. Sun’s up.' },
    { riderKey: 'zoya', takenAt: chaiStopAt + 7 * min, file: 'chai.svg', caption: 'Cutting chai at Dharampur' },
    { riderKey: 'kabir', takenAt: tvArrivedChai + 3 * min, file: 'together.svg', caption: 'All six again' },
    { riderKey: 'rohan', takenAt: P.finishedAt + 2 * min, file: 'pines.svg', caption: 'Pine air at Kasauli' },
    { riderKey: 'zoya', takenAt: P.finishedAt + 4 * min, file: 'milestone.svg', caption: 'Kasauli, 0 km' },
  ];
  const fuel = locate(common, sFuel);
  const chai = locate(common, sChai);

  return {
    riders: sims.map((s) => ({ key: s.key, name: s.name, color: s.color, points: s.points })),
    photos,
    places: { fuel: [fuel.lon, fuel.lat], chai: [chai.lon, chai.lat], puncture: puncturePos },
  };
}
