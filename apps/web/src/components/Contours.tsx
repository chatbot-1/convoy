import { memo, useMemo } from 'react';
import { cx } from './ui';

/**
 * A topographic contour texture, like the hills on a survey sheet. Seeded, so a
 * ride always gets the same terrain behind it. Every fifth line is an index
 * contour, drawn heavier, as on a real map.
 */
export const Contours = memo(function Contours({
  seed,
  className,
  cols = 72,
  rows = 44,
  levels = 16,
  relief = 1,
}: {
  seed: string;
  className?: string;
  cols?: number;
  rows?: number;
  levels?: number;
  /** Above 1, hillier: more, tighter lines. */
  relief?: number;
}) {
  const { minor, index } = useMemo(() => contourPaths(seed, cols, rows, levels, relief), [seed, cols, rows, levels, relief]);
  const W = cols * 10;
  const H = rows * 10;
  return (
    <svg
      className={cx('pointer-events-none', className)}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <path d={minor} strokeWidth={0.9} opacity={0.55} vectorEffect="non-scaling-stroke" />
      <path d={index} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

const cache = new Map<string, { minor: string; index: string }>();

function contourPaths(seed: string, cols: number, rows: number, levels: number, relief: number) {
  const key = `${seed}|${cols}|${rows}|${levels}|${relief}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const noise = valueNoise(hash(seed));
  const field = new Float32Array((cols + 1) * (rows + 1));
  const aspect = rows / cols;
  let lo = Infinity;
  let hi = -Infinity;
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const x = (c / cols) * 3.2;
      const y = (r / rows) * 3.2 * aspect;
      // Ridged fbm: sharp crests and soft valleys, like foothills.
      let v = 0;
      let amp = 1;
      let f = 1;
      for (let o = 0; o < 4; o++) {
        const n = noise(x * f + o * 17.3, y * f - o * 9.1);
        v += amp * (o === 0 ? 1 - Math.abs(n * 2 - 1) : n);
        amp *= 0.5;
        f *= 2.03;
      }
      field[r * (cols + 1) + c] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }

  const n = Math.round(levels * relief);
  const minor: string[] = [];
  const index: string[] = [];
  const at = (c: number, r: number) => field[r * (cols + 1) + c];
  const p = (v: number) => Math.round(v * 10) / 10;

  for (let l = 1; l < n; l++) {
    const iso = lo + ((hi - lo) * l) / n;
    const out = l % 5 === 0 ? index : minor;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = at(c, r), b = at(c + 1, r), d = at(c, r + 1), e = at(c + 1, r + 1);
        const k = (a > iso ? 8 : 0) | (b > iso ? 4 : 0) | (e > iso ? 2 : 0) | (d > iso ? 1 : 0);
        if (k === 0 || k === 15) continue;
        const x = c * 10, y = r * 10;
        // Where the iso line crosses each edge of the cell.
        const top = (): [number, number] => [x + 10 * ((iso - a) / (b - a)), y];
        const right = (): [number, number] => [x + 10, y + 10 * ((iso - b) / (e - b))];
        const bottom = (): [number, number] => [x + 10 * ((iso - d) / (e - d)), y + 10];
        const left = (): [number, number] => [x, y + 10 * ((iso - a) / (d - a))];
        const seg = (s: [number, number], t: [number, number]) => out.push(`M${p(s[0])} ${p(s[1])}L${p(t[0])} ${p(t[1])}`);
        switch (k) {
          case 1: case 14: seg(left(), bottom()); break;
          case 2: case 13: seg(bottom(), right()); break;
          case 3: case 12: seg(left(), right()); break;
          case 4: case 11: seg(top(), right()); break;
          case 6: case 9: seg(top(), bottom()); break;
          case 7: case 8: seg(left(), top()); break;
          case 5: seg(left(), top()); seg(bottom(), right()); break;
          case 10: seg(top(), right()); seg(left(), bottom()); break;
        }
      }
    }
  }
  const res = { minor: minor.join(''), index: index.join('') };
  cache.set(key, res);
  return res;
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function valueNoise(seed: number) {
  let a = seed || 1;
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const vals = Float32Array.from({ length: 256 }, rand);
  const perm = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const lattice = (i: number, j: number) => vals[(perm[j & 255] + i) & 255];
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = fade(x - xi), fy = fade(y - yi);
    const v00 = lattice(xi, yi), v10 = lattice(xi + 1, yi), v01 = lattice(xi, yi + 1), v11 = lattice(xi + 1, yi + 1);
    return (v00 + (v10 - v00) * fx) * (1 - fy) + (v01 + (v11 - v01) * fx) * fy;
  };
}
