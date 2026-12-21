import { makeProjector, simplify3 } from './geo.ts';
import type { Replay } from './types.ts';

/**
 * A ride's shape, small enough to ship with every ride summary: the route as a
 * simplified line in a 1000-unit box (north up), the elevation profile along
 * the road, and where the group stopped, split, climbed and took photos.
 * Pages draw it as the ride's signature without loading the whole replay.
 */
export interface RideSketch {
  /** Box size in sketch units; the longer side is 1000. */
  w: number;
  h: number;
  /** Flat [x0, y0, x1, y1, ...] in sketch units, y down. */
  path: number[];
  /** Elevation in metres at evenly spaced points along the road. */
  profile: number[];
  minEle: number;
  maxEle: number;
  /** Things that happened, as a fraction of the way along the road (0 to 1). */
  marks: { kind: 'stop' | 'split' | 'climb' | 'photo'; at: number; x: number; y: number }[];
}

const PROFILE_POINTS = 72;

export function sketchOf(replay: Replay, maxPoints = 140): RideSketch | null {
  const ref = replay.reference;
  const n = ref.lon.length;
  if (n < 2) return null;
  const total = ref.d[n - 1] || 1;

  const lat0 = (replay.bbox[1] + replay.bbox[3]) / 2;
  const lon0 = (replay.bbox[0] + replay.bbox[2]) / 2;
  const proj = makeProjector(lat0, lon0);
  const xs = new Array<number>(n);
  const ys = new Array<number>(n);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y] = proj.toXY(ref.lat[i], ref.lon[i]);
    xs[i] = x;
    ys[i] = -y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (-y < minY) minY = -y;
    if (-y > maxY) maxY = -y;
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const k = 1000 / span;
  const w = Math.max(1, Math.round((maxX - minX) * k));
  const h = Math.max(1, Math.round((maxY - minY) * k));

  // Simplify with a tolerance that grows until the line fits the budget.
  const zs = new Array<number>(n).fill(0);
  let eps = span / 1200;
  let keep = simplify3(xs, ys, zs, eps);
  while (keep.length > maxPoints && eps < span) {
    eps *= 1.5;
    keep = simplify3(xs, ys, zs, eps);
  }
  const path: number[] = [];
  for (const i of keep) path.push(round1((xs[i] - minX) * k), round1((ys[i] - minY) * k));

  const profile: number[] = [];
  let j = 0;
  for (let p = 0; p < PROFILE_POINTS; p++) {
    const d = (p / (PROFILE_POINTS - 1)) * total;
    while (j < n - 2 && ref.d[j + 1] < d) j++;
    const span = ref.d[j + 1] - ref.d[j] || 1;
    const f = Math.min(1, Math.max(0, (d - ref.d[j]) / span));
    profile.push(Math.round(ref.ele[j] + (ref.ele[j + 1] - ref.ele[j]) * f));
  }

  /** The closest point on the route to a place: distance along it, and x/y. */
  const along = (lon: number, lat: number) => {
    const [px, q] = proj.toXY(lat, lon);
    const py = -q;
    let best = { d2: Infinity, d: 0, x: xs[0], y: ys[0] };
    for (let i = 0; i < n - 1; i++) {
      const ax = xs[i], ay = ys[i];
      const dx = xs[i + 1] - ax, dy = ys[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      const f = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const x = ax + f * dx, y = ay + f * dy;
      const d2 = (x - px) ** 2 + (y - py) ** 2;
      if (d2 < best.d2) best = { d2, d: ref.d[i] + (ref.d[i + 1] - ref.d[i]) * f, x, y };
    }
    return best;
  };
  const crowd = Math.max(2, Math.ceil(replay.riders.length * 0.6));
  const marks: RideSketch['marks'] = [];
  for (const e of replay.events) {
    const kind =
      e.type === 'stop' && (e.riderIds?.length ?? 0) >= crowd
        ? 'stop'
        : e.type === 'split'
          ? 'split'
          : e.type === 'climb'
            ? 'climb'
            : e.type === 'photo'
              ? 'photo'
              : null;
    if (!kind) continue;
    const p = along(e.lon, e.lat);
    marks.push({ kind, at: round3(p.d / total), x: round1((p.x - minX) * k), y: round1((p.y - minY) * k) });
  }

  return {
    w,
    h,
    path,
    profile,
    minEle: Math.round(Math.min(...profile)),
    maxEle: Math.round(Math.max(...profile)),
    marks,
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
