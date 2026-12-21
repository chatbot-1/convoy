/**
 * Browser-safe helpers for reading a columnar track at an arbitrary time.
 * Used by the pipeline and, every frame, by the replay renderer.
 */

export interface TimeSeries {
  t: ArrayLike<number>;
}

/** Largest index i with t[i] <= time, or -1 when time is before the first sample. */
export function indexAt(ts: ArrayLike<number>, time: number, hint = -1): number {
  const n = ts.length;
  if (n === 0 || time < ts[0]) return -1;
  if (time >= ts[n - 1]) return n - 1;
  // Playback moves forward a little each frame, so try the hint first.
  if (hint >= 0 && hint < n - 1 && ts[hint] <= time) {
    if (time < ts[hint + 1]) return hint;
    if (hint + 2 < n && time < ts[hint + 2]) return hint + 1;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ts[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface Sample {
  present: boolean;
  /** Index of the sample at or before `time`. */
  i: number;
  /** Fraction between sample i and i+1. */
  f: number;
  lon: number;
  lat: number;
  ele: number;
  d: number;
}

export interface SampleableTrack {
  t: ArrayLike<number>;
  lon: ArrayLike<number>;
  lat: ArrayLike<number>;
  ele: ArrayLike<number>;
  d: ArrayLike<number>;
}

/** Interpolated position at `time`. Outside the track the rider is not present. */
export function sampleTrack(track: SampleableTrack, time: number, hint = -1): Sample {
  const n = track.t.length;
  const i = indexAt(track.t, time, hint);
  if (n === 0 || i < 0 || time > track.t[n - 1]) {
    const j = Math.max(0, Math.min(n - 1, i < 0 ? 0 : n - 1));
    return {
      present: false,
      i: j,
      f: 0,
      lon: track.lon[j] ?? 0,
      lat: track.lat[j] ?? 0,
      ele: track.ele[j] ?? 0,
      d: track.d[j] ?? 0,
    };
  }
  if (i === n - 1) {
    return { present: true, i, f: 0, lon: track.lon[i], lat: track.lat[i], ele: track.ele[i], d: track.d[i] };
  }
  const t0 = track.t[i];
  const t1 = track.t[i + 1];
  const f = t1 > t0 ? (time - t0) / (t1 - t0) : 0;
  return {
    present: true,
    i,
    f,
    lon: track.lon[i] + (track.lon[i + 1] - track.lon[i]) * f,
    lat: track.lat[i] + (track.lat[i + 1] - track.lat[i]) * f,
    ele: track.ele[i] + (track.ele[i + 1] - track.ele[i]) * f,
    d: track.d[i] + (track.d[i + 1] - track.d[i]) * f,
  };
}

/** Sample a parallel array (e.g. group frames) at `time` with linear interpolation. */
export function sampleSeries(ts: ArrayLike<number>, values: ArrayLike<number>, time: number): number {
  const i = indexAt(ts, time);
  if (i < 0) return values[0];
  if (i >= ts.length - 1) return values[ts.length - 1];
  const f = (time - ts[i]) / (ts[i + 1] - ts[i] || 1);
  return values[i] + (values[i + 1] - values[i]) * f;
}

/** Nearest frame value without interpolation (for categorical series like leader index). */
export function frameAt(step: number, values: ArrayLike<number>, time: number): number {
  const i = Math.max(0, Math.min(values.length - 1, Math.round(time / step)));
  return values[i];
}
