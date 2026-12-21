export const EARTH_RADIUS = 6371008.8;
const RAD = Math.PI / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing in degrees, 0 = north, clockwise. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const φ1 = lat1 * RAD;
  const φ2 = lat2 * RAD;
  const Δλ = (lon2 - lon1) * RAD;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/**
 * Local equirectangular projection in metres around an origin. Accurate to well
 * under 0.5% across a 100 km ride, and much cheaper than haversine in hot loops.
 */
export interface Projector {
  lat0: number;
  lon0: number;
  toXY(lat: number, lon: number): [number, number];
  toLatLon(x: number, y: number): [number, number];
}

export function makeProjector(lat0: number, lon0: number): Projector {
  const ky = EARTH_RADIUS * RAD;
  const kx = Math.cos(lat0 * RAD) * ky;
  return {
    lat0,
    lon0,
    toXY: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLatLon: (x, y) => [lat0 + y / ky, lon0 + x / kx],
  };
}

export const dist2 = (ax: number, ay: number, bx: number, by: number) =>
  Math.hypot(ax - bx, ay - by);

/**
 * Ramer–Douglas–Peucker over 3 dimensions (x, y in metres and a scaled time axis),
 * so timing survives simplification: a stop keeps its start and end points.
 * Returns the indices to keep. Iterative, so long tracks cannot overflow the stack.
 */
export function simplify3(xs: number[], ys: number[], zs: number[], epsilon: number): number[] {
  const n = xs.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const eps2 = epsilon * epsilon;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = xs[a], ay = ys[a], az = zs[a];
    const dx = xs[b] - ax, dy = ys[b] - ay, dz = zs[b] - az;
    const len2 = dx * dx + dy * dy + dz * dz;
    let maxD = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      let px = xs[i] - ax, py = ys[i] - ay, pz = zs[i] - az;
      if (len2 > 0) {
        const f = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / len2));
        px -= f * dx;
        py -= f * dy;
        pz -= f * dz;
      }
      const d = px * px + py * py + pz * pz;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > eps2 && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
