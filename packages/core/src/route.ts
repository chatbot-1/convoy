/**
 * A polyline in local metres with cumulative distance, used as the group's
 * shared road. Riders are projected onto it to get their position along the
 * route (who is in front, how spread out the group is).
 */
export interface Projection {
  /** Distance along the route, metres. */
  s: number;
  /** Perpendicular distance from the route, metres. */
  off: number;
  seg: number;
}

export class RouteIndex {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly cum: Float64Array;
  readonly length: number;

  constructor(xs: ArrayLike<number>, ys: ArrayLike<number>) {
    const n = xs.length;
    this.xs = Float64Array.from(xs);
    this.ys = Float64Array.from(ys);
    this.cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      this.cum[i] = this.cum[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.ys[i] - this.ys[i - 1]);
    }
    this.length = n > 0 ? this.cum[n - 1] : 0;
  }

  get segments(): number {
    return Math.max(0, this.xs.length - 1);
  }

  private projectRange(x: number, y: number, from: number, to: number): Projection {
    let best: Projection = { s: 0, off: Infinity, seg: -1 };
    const lo = Math.max(0, from);
    const hi = Math.min(this.segments - 1, to);
    for (let i = lo; i <= hi; i++) {
      const ax = this.xs[i], ay = this.ys[i];
      const dx = this.xs[i + 1] - ax, dy = this.ys[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      let f = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
      f = f < 0 ? 0 : f > 1 ? 1 : f;
      const px = ax + f * dx, py = ay + f * dy;
      const off = Math.hypot(x - px, y - py);
      if (off < best.off) best = { s: this.cum[i] + f * Math.sqrt(len2), off, seg: i };
    }
    return best;
  }

  /**
   * Project a point. With a `hint` segment (the rider's previous one) the search
   * stays local first, which keeps a rider on the right side of a hairpin where
   * the road doubles back within metres of itself.
   */
  project(x: number, y: number, hint = -1, maxOff = 150): Projection {
    if (this.segments === 0) return { s: 0, off: Infinity, seg: -1 };
    if (hint >= 0) {
      const local = this.projectRange(x, y, hint - 25, hint + 400);
      if (local.off <= maxOff) return local;
    }
    return this.projectRange(x, y, 0, this.segments - 1);
  }

  /** Point at distance `s` along the route. */
  pointAt(s: number): { x: number; y: number; seg: number } {
    const n = this.xs.length;
    if (n === 0) return { x: 0, y: 0, seg: -1 };
    if (s <= 0) return { x: this.xs[0], y: this.ys[0], seg: 0 };
    if (s >= this.length) return { x: this.xs[n - 1], y: this.ys[n - 1], seg: n - 2 };
    let lo = 0, hi = n - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const segLen = this.cum[lo + 1] - this.cum[lo];
    const f = segLen > 0 ? (s - this.cum[lo]) / segLen : 0;
    return {
      x: this.xs[lo] + (this.xs[lo + 1] - this.xs[lo]) * f,
      y: this.ys[lo] + (this.ys[lo + 1] - this.ys[lo]) * f,
      seg: lo,
    };
  }
}
