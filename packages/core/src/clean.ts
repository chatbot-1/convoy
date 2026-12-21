import { haversine, type Projector } from './geo.ts';
import type { CleanPoint, ProcessOptions, RawPoint } from './types.ts';

export interface CleanResult {
  points: CleanPoint[];
  pointsIn: number;
  dropped: number;
  hasElevation: boolean;
}

const DEFAULT_SIGMA = 6;

function validFix(p: RawPoint): boolean {
  return (
    Number.isFinite(p.t) &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lon) <= 180 &&
    !(p.lat === 0 && p.lon === 0)
  );
}

/** Sort, de-duplicate timestamps (keeping the more accurate fix) and drop poor fixes. */
export function basicFilter(raw: RawPoint[], maxAccuracy: number): RawPoint[] {
  const pts = raw.filter(validFix).sort((a, b) => a.t - b.t);
  const out: RawPoint[] = [];
  for (const p of pts) {
    if (p.acc != null && p.acc > maxAccuracy) continue;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.t - p.t) < 500) {
      if ((p.acc ?? DEFAULT_SIGMA) < (prev.acc ?? DEFAULT_SIGMA)) out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

/**
 * Remove GPS jumps. First drop isolated spikes (a point far from both neighbours
 * while the neighbours agree), then gate on implied speed. If many fixes in a row
 * fail the gate, the anchor itself was probably bad, so re-anchor on the new fix.
 */
export function removeJumps(pts: RawPoint[], maxSpeed: number): RawPoint[] {
  if (pts.length < 3) return pts;
  const spike = new Uint8Array(pts.length);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const dab = haversine(a.lat, a.lon, b.lat, b.lon);
    const dbc = haversine(b.lat, b.lon, c.lat, c.lon);
    const dac = haversine(a.lat, a.lon, c.lat, c.lon);
    const tab = Math.max(1, (b.t - a.t) / 1000);
    const tbc = Math.max(1, (c.t - b.t) / 1000);
    const fast = dab / tab > maxSpeed || dbc / tbc > maxSpeed;
    const detour = dab + dbc > 3 * dac + 60;
    if (fast && detour) spike[i] = 1;
  }
  const out: RawPoint[] = [];
  let rejected = 0;
  for (let i = 0; i < pts.length; i++) {
    if (spike[i]) continue;
    const p = pts[i];
    const last = out[out.length - 1];
    if (!last) {
      out.push(p);
      continue;
    }
    const dt = Math.max(1, (p.t - last.t) / 1000);
    const v = haversine(last.lat, last.lon, p.lat, p.lon) / dt;
    if (v <= maxSpeed) {
      out.push(p);
      rejected = 0;
    } else if (++rejected >= 5) {
      // The track is consistently somewhere else: the earlier anchor was the outlier.
      out.push(p);
      rejected = 0;
    }
  }
  return out;
}

/**
 * Constant-velocity Kalman filter with a Rauch–Tung–Striebel backward pass on one
 * axis. Handles irregular sampling (adaptive recording, gaps) and per-fix accuracy.
 */
export function kalmanSmooth(ts: number[], zs: number[], sigmas: number[], q = 2): number[] {
  const n = zs.length;
  if (n < 3) return zs.slice();
  const xp = new Float64Array(n), vp = new Float64Array(n); // filtered
  const P00 = new Float64Array(n), P01 = new Float64Array(n), P11 = new Float64Array(n);
  const xq = new Float64Array(n), vq = new Float64Array(n); // predicted
  const Q00 = new Float64Array(n), Q01 = new Float64Array(n), Q11 = new Float64Array(n);

  xp[0] = zs[0];
  vp[0] = 0;
  P00[0] = sigmas[0] ** 2;
  P01[0] = 0;
  P11[0] = 100;
  for (let k = 1; k < n; k++) {
    const dt = Math.max(0.2, ts[k] - ts[k - 1]);
    // Predict.
    const x = xp[k - 1] + vp[k - 1] * dt;
    const v = vp[k - 1];
    const dt2 = dt * dt, dt3 = dt2 * dt, dt4 = dt3 * dt;
    const p00 = P00[k - 1] + 2 * dt * P01[k - 1] + dt2 * P11[k - 1] + (q * dt4) / 4;
    const p01 = P01[k - 1] + dt * P11[k - 1] + (q * dt3) / 2;
    const p11 = P11[k - 1] + q * dt2;
    xq[k] = x; vq[k] = v; Q00[k] = p00; Q01[k] = p01; Q11[k] = p11;
    // Update.
    const r = sigmas[k] ** 2;
    const s = p00 + r;
    const k0 = p00 / s, k1 = p01 / s;
    const innov = zs[k] - x;
    xp[k] = x + k0 * innov;
    vp[k] = v + k1 * innov;
    P00[k] = (1 - k0) * p00;
    P01[k] = (1 - k0) * p01;
    P11[k] = p11 - k1 * p01;
  }
  // RTS smoother on the state mean.
  const xs = new Float64Array(n), vs = new Float64Array(n);
  xs[n - 1] = xp[n - 1];
  vs[n - 1] = vp[n - 1];
  for (let k = n - 2; k >= 0; k--) {
    const dt = Math.max(0.2, ts[k + 1] - ts[k]);
    // C = P_k F^T (P_pred_{k+1})^-1, with F = [[1, dt], [0, 1]].
    const a00 = P00[k] + dt * P01[k], a01 = P01[k];
    const a10 = P01[k] + dt * P11[k], a11 = P11[k];
    const det = Q00[k + 1] * Q11[k + 1] - Q01[k + 1] * Q01[k + 1];
    if (Math.abs(det) < 1e-12) {
      xs[k] = xp[k];
      vs[k] = vp[k];
      continue;
    }
    const i00 = Q11[k + 1] / det, i01 = -Q01[k + 1] / det, i11 = Q00[k + 1] / det;
    const c00 = a00 * i00 + a01 * i01, c01 = a00 * i01 + a01 * i11;
    const c10 = a10 * i00 + a11 * i01, c11 = a10 * i01 + a11 * i11;
    const dx = xs[k + 1] - xq[k + 1], dv = vs[k + 1] - vq[k + 1];
    xs[k] = xp[k] + c00 * dx + c01 * dv;
    vs[k] = vp[k] + c10 * dx + c11 * dv;
  }
  return Array.from(xs);
}

/** Centred moving average over a time window, skipping missing values. */
export function smoothByTime(ts: number[], vs: (number | null)[], halfWindow: number): (number | null)[] {
  const n = vs.length;
  const out: (number | null)[] = new Array(n).fill(null);
  let lo = 0, hi = 0, sum = 0, count = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && ts[hi] <= ts[i] + halfWindow) {
      if (vs[hi] != null) { sum += vs[hi]!; count++; }
      hi++;
    }
    while (ts[lo] < ts[i] - halfWindow) {
      if (vs[lo] != null) { sum -= vs[lo]!; count--; }
      lo++;
    }
    out[i] = count ? sum / count : null;
  }
  return out;
}

/** Fill nulls by linear interpolation; leading/trailing nulls copy the nearest value. */
export function fillGaps(vs: (number | null)[], fallback = 0): number[] {
  const n = vs.length;
  const out = new Array<number>(n);
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (vs[i] == null) continue;
    if (last === -1) for (let j = 0; j < i; j++) out[j] = vs[i]!;
    else for (let j = last + 1; j < i; j++) out[j] = vs[last]! + ((vs[i]! - vs[last]!) * (j - last)) / (i - last);
    out[i] = vs[i]!;
    last = i;
  }
  if (last === -1) return new Array(n).fill(fallback);
  for (let j = last + 1; j < n; j++) out[j] = vs[last]!;
  return out;
}

/**
 * Full cleaning for one rider: filter, de-jump, smooth, and compute distance and speed.
 * `origin` is the ride start (epoch ms), so output times are ride-relative seconds.
 */
export function cleanTrack(
  raw: RawPoint[],
  proj: Projector,
  origin: number,
  opts: Pick<ProcessOptions, 'maxAccuracyMeters' | 'maxSpeedKmh'>,
): CleanResult {
  const filtered = removeJumps(basicFilter(raw, opts.maxAccuracyMeters), opts.maxSpeedKmh / 3.6);
  const n = filtered.length;
  if (n === 0) return { points: [], pointsIn: raw.length, dropped: raw.length, hasElevation: false };

  const ts = filtered.map((p) => (p.t - origin) / 1000);
  const xy = filtered.map((p) => proj.toXY(p.lat, p.lon));
  const sig = filtered.map((p) => Math.max(3, Math.min(30, p.acc ?? DEFAULT_SIGMA)));
  const xs = kalmanSmooth(ts, xy.map((v) => v[0]), sig);
  const ys = kalmanSmooth(ts, xy.map((v) => v[1]), sig);

  const rawEle = filtered.map((p) => (p.ele == null || !Number.isFinite(p.ele) ? null : p.ele));
  const hasElevation = rawEle.some((e) => e != null);
  const ele = fillGaps(smoothByTime(ts, rawEle, 20));

  const points: CleanPoint[] = new Array(n);
  let d = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) d += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
    const [lat, lon] = proj.toLatLon(xs[i], ys[i]);
    points[i] = { t: ts[i], lat, lon, ele: ele[i], x: xs[i], y: ys[i], d, v: 0 };
  }
  computeSpeeds(points);
  return { points, pointsIn: raw.length, dropped: raw.length - n, hasElevation };
}

/** Speed from distance over a ±4 s window, which tames per-fix noise. */
export function computeSpeeds(points: CleanPoint[], half = 4): void {
  const n = points.length;
  let lo = 0, hi = 0;
  for (let i = 0; i < n; i++) {
    while (lo < i && points[lo].t < points[i].t - half) lo++;
    if (hi < i) hi = i;
    while (hi < n - 1 && points[hi + 1].t <= points[i].t + half) hi++;
    const a = points[lo === i && i > 0 ? i - 1 : lo];
    const b = points[hi === i && i < n - 1 ? i + 1 : hi];
    const dt = b.t - a.t;
    points[i].v = dt > 0 ? (b.d - a.d) / dt : 0;
  }
}

/**
 * Privacy: cut the first and last `meters` of the path so the replay does not
 * reveal where anyone lives. Tracks too short to trim safely are returned as-is.
 */
export function trimEnds(points: CleanPoint[], meters: number): CleanPoint[] {
  if (meters <= 0 || points.length < 2) return points;
  const total = points[points.length - 1].d;
  if (total < meters * 2 + 200) return points;
  const out = points.filter((p) => p.d >= meters && p.d <= total - meters);
  const base = out[0]?.d ?? 0;
  for (const p of out) p.d -= base;
  return out;
}

export interface Stay {
  t0: number;
  t1: number;
  x: number;
  y: number;
  lat: number;
  lon: number;
}

/**
 * Stay-point detection: a rider stopped if they remained within `radius` metres
 * for at least `minSeconds`. More robust to GPS jitter than a raw speed threshold.
 */
export function detectStays(points: CleanPoint[], radius: number, minSeconds: number): Stay[] {
  const stays: Stay[] = [];
  const n = points.length;
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y) <= radius) j++;
    const last = j - 1;
    if (points[last].t - points[i].t >= minSeconds) {
      let sx = 0, sy = 0, slat = 0, slon = 0;
      for (let k = i; k <= last; k++) {
        sx += points[k].x; sy += points[k].y; slat += points[k].lat; slon += points[k].lon;
      }
      const c = last - i + 1;
      stays.push({ t0: points[i].t, t1: points[last].t, x: sx / c, y: sy / c, lat: slat / c, lon: slon / c });
      i = j;
    } else {
      i++;
    }
  }
  // Merge stays that are really one stop interrupted by a short shuffle.
  const merged: Stay[] = [];
  for (const s of stays) {
    const prev = merged[merged.length - 1];
    if (prev && s.t0 - prev.t1 < 90 && Math.hypot(s.x - prev.x, s.y - prev.y) < radius * 2) {
      prev.t1 = s.t1;
    } else merged.push({ ...s });
  }
  return merged;
}

/** Elevation gain with a hysteresis threshold so GPS noise does not add up. */
export function elevationGain(eles: number[], threshold = 4): number {
  if (eles.length < 2) return 0;
  let gain = 0;
  let ref = eles[0];
  for (const e of eles) {
    if (e > ref + threshold) {
      gain += e - ref;
      ref = e;
    } else if (e < ref - threshold) {
      ref = e;
    }
  }
  return gain;
}
