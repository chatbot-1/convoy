import {
  cleanTrack,
  computeSpeeds,
  detectStays,
  elevationGain,
  trimEnds,
  type Stay,
} from './clean.ts';
import { fmtDistance, fmtDuration, fmtKm, initials, joinNames } from './format.ts';
import { makeProjector, median, simplify3, type Projector } from './geo.ts';
import { RouteIndex } from './route.ts';
import {
  DEFAULT_OPTIONS,
  type Award,
  type CleanPoint,
  type GroupFrames,
  type ProcessOptions,
  type Replay,
  type ReplayEvent,
  type ReplayPhoto,
  type ReplayRider,
  type RideInput,
  type RiderInput,
} from './types.ts';

export class ReplayError extends Error {}

interface Working {
  input: RiderInput;
  points: CleanPoint[];
  stays: Stay[];
  gaps: [number, number][];
  pointsIn: number;
  dropped: number;
}

interface FramePos {
  x: number;
  y: number;
  lat: number;
  lon: number;
  ele: number;
  v: number;
}

const ASSEMBLE_RADIUS = 400;
const ON_ROUTE = 150;
const MOVING = 1.5; // m/s

/** Reads a cleaned track at increasing times without re-searching from the start. */
function cursor(points: CleanPoint[]) {
  let i = 0;
  return (t: number): FramePos | null => {
    const n = points.length;
    if (n === 0 || t < points[0].t || t > points[n - 1].t) return null;
    if (points[i].t > t) i = 0;
    while (i < n - 2 && points[i + 1].t <= t) i++;
    const a = points[i];
    const b = points[Math.min(n - 1, i + 1)];
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      lat: a.lat + (b.lat - a.lat) * f,
      lon: a.lon + (b.lon - a.lon) * f,
      ele: a.ele + (b.ele - a.ele) * f,
      v: a.v + (b.v - a.v) * f,
    };
  };
}

function recomputeDistance(points: CleanPoint[]) {
  let d = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) d += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    points[i].d = d;
  }
  computeSpeeds(points);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * Turn everyone's raw GPS into one replay: clean each track, put them on one
 * timeline, find the shared road, then read the group's story off it.
 */
export function buildReplay(input: RideInput, overrides: Partial<ProcessOptions> = {}): Replay {
  const opts: ProcessOptions = { ...DEFAULT_OPTIONS, ...input.options, ...overrides };
  const candidates = input.riders.filter((r) => r.visible && r.points.length >= 2);
  if (!candidates.length) throw new ReplayError('No visible tracks to replay yet.');

  // One projection for the whole ride, centred on the data.
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity, origin = Infinity;
  for (const r of candidates)
    for (const p of r.points) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || (p.lat === 0 && p.lon === 0)) continue;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
      if (p.t < origin) origin = p.t;
    }
  if (!Number.isFinite(origin)) throw new ReplayError('The uploaded tracks have no valid GPS fixes.');
  const proj: Projector = makeProjector((minLat + maxLat) / 2, (minLon + maxLon) / 2);

  // 1. Clean and trim each rider.
  let work: Working[] = [];
  for (const r of candidates) {
    const cleaned = cleanTrack(r.points, proj, origin, opts);
    const points = trimEnds(cleaned.points, opts.privacyTrimMeters);
    if (points.length < 2) continue;
    work.push({ input: r, points, stays: [], gaps: [], pointsIn: cleaned.pointsIn, dropped: cleaned.dropped });
  }
  if (!work.length) throw new ReplayError('Every track was too short or too noisy to use.');

  // 2. Re-base the timeline so t = 0 is the first fix of the first rider.
  const shift = Math.min(...work.map((w) => w.points[0].t));
  for (const w of work) for (const p of w.points) p.t -= shift;
  const startTime = origin + shift * 1000;
  // Stable rider order: by start time, then name.
  work = work.sort((a, b) => a.points[0].t - b.points[0].t || a.input.name.localeCompare(b.input.name));
  const N = work.length;
  const step = opts.frameSeconds;
  let duration = Math.max(...work.map((w) => w.points[w.points.length - 1].t));

  for (const w of work) w.stays = detectStays(w.points, opts.stopRadiusMeters, opts.stopMinSeconds);

  // 3. Sample everyone on a common clock.
  const sampleFrames = () => {
    const T = Math.floor(duration / step) + 1;
    const pos: (FramePos | null)[][] = work.map((w) => {
      const read = cursor(w.points);
      const row: (FramePos | null)[] = new Array(T);
      for (let k = 0; k < T; k++) row[k] = read(k * step);
      return row;
    });
    return { T, pos };
  };
  let { T, pos } = sampleFrames();

  // 4. When did the convoy form? First moment everyone is together.
  const togetherCount = (k: number) => {
    let best = 0;
    let centre: FramePos | null = null;
    for (let a = 0; a < N; a++) {
      const pa = pos[a][k];
      if (!pa) continue;
      let c = 0;
      for (let b = 0; b < N; b++) {
        const pb = pos[b][k];
        if (pb && Math.hypot(pa.x - pb.x, pa.y - pb.y) <= ASSEMBLE_RADIUS) c++;
      }
      if (c > best) {
        best = c;
        centre = pa;
      }
    }
    return { count: best, centre };
  };
  let assembledK = -1;
  if (N === 1) assembledK = 0;
  else {
    for (let k = 0; k < T && assembledK < 0; k++) if (togetherCount(k).count === N) assembledK = k;
    if (assembledK < 0) {
      const need = Math.max(2, Math.ceil(N * 0.6));
      for (let k = 0; k < T && assembledK < 0; k++) if (togetherCount(k).count >= need) assembledK = k;
    }
    if (assembledK < 0) assembledK = 0;
  }
  const assembledT = assembledK * step;

  // 5. Shared road: the rider who covered the most ground after the group formed.
  let refIdx = 0;
  let refBest = -1;
  work.forEach((w, i) => {
    const after = w.points.filter((p) => p.t >= assembledT);
    const cover = after.length ? after[after.length - 1].d - after[0].d : 0;
    if (cover > refBest) {
      refBest = cover;
      refIdx = i;
    }
  });
  const refSrc = work[refIdx].points.filter((p) => p.t >= assembledT);
  const thinned: CleanPoint[] = [];
  for (const p of refSrc) {
    const last = thinned[thinned.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 8) thinned.push(p);
  }
  if (thinned.length < 2) thinned.push(...refSrc.slice(-1));
  const keepRef = simplify3(
    thinned.map((p) => p.x),
    thinned.map((p) => p.y),
    thinned.map(() => 0),
    3,
  );
  const refPts = keepRef.map((i) => thinned[i]);
  const route = new RouteIndex(
    refPts.map((p) => p.x),
    refPts.map((p) => p.y),
  );
  // Elevation along the route, smoothed over ±150 m for climb detection.
  const refEle = refPts.map((p) => p.ele);
  const refEleSmooth = refEle.map((_, i) => {
    let sum = 0, c = 0;
    for (let j = i; j >= 0 && route.cum[i] - route.cum[j] <= 150; j--) { sum += refEle[j]; c++; }
    for (let j = i + 1; j < refEle.length && route.cum[j] - route.cum[i] <= 150; j++) { sum += refEle[j]; c++; }
    return sum / c;
  });

  // 6. Repair GPS gaps: if a phone lost signal mid-ride, rebuild the missing
  //    stretch along the shared road instead of cutting a straight line.
  for (const w of work) {
    const out: CleanPoint[] = [];
    let hint = -1;
    for (let i = 0; i < w.points.length; i++) {
      const p = w.points[i];
      const prev = out[out.length - 1];
      if (prev) {
        const dt = p.t - prev.t;
        const dd = Math.hypot(p.x - prev.x, p.y - prev.y);
        if (dt > 15 && dd > 150) {
          w.gaps.push([prev.t, p.t]);
          const a = route.project(prev.x, prev.y, hint, 80);
          const b = route.project(p.x, p.y, a.seg, 80);
          const along = b.s - a.s;
          if (a.off <= 80 && b.off <= 80 && along > dd * 0.8 && along < dd * 4) {
            for (let tt = prev.t + 2; tt < p.t - 0.5; tt += 2) {
              const f = (tt - prev.t) / dt;
              const q = route.pointAt(a.s + along * f);
              const [lat, lon] = proj.toLatLon(q.x, q.y);
              out.push({ t: tt, lat, lon, x: q.x, y: q.y, ele: prev.ele + (p.ele - prev.ele) * f, d: 0, v: 0, interp: true });
            }
          }
        }
      }
      if (p.t >= assembledT) hint = route.project(p.x, p.y, hint, ON_ROUTE).seg;
      out.push(p);
    }
    w.points = out;
    recomputeDistance(w.points);
  }
  duration = Math.max(...work.map((w) => w.points[w.points.length - 1].t));
  ({ T, pos } = sampleFrames());

  // 7. Position along the road for every rider at every frame.
  const S: number[][] = work.map(() => new Array(T).fill(NaN));
  for (let r = 0; r < N; r++) {
    let hint = -1;
    for (let k = assembledK; k < T; k++) {
      const p = pos[r][k];
      if (!p) continue;
      const pr = route.project(p.x, p.y, hint, ON_ROUTE);
      if (pr.off <= ON_ROUTE) {
        S[r][k] = pr.s;
        hint = pr.seg;
      }
    }
  }

  const group: GroupFrames = {
    step,
    t: [],
    spread: [],
    clusters: [],
    leader: [],
    sweep: [],
    moving: [],
    ele: [],
    remaining: [],
  };
  const rawLeader: number[] = new Array(T).fill(-1);
  const rawSweep: number[] = new Array(T).fill(-1);
  const groupMoving: boolean[] = new Array(T).fill(false);
  const medianS: number[] = new Array(T).fill(NaN);
  const partitions: number[][][] = new Array(T);
  // Hysteresis: a split starts at `splitDistanceMeters`, but the group only counts
  // as back together once everyone is within a much tighter gap.
  const regroupDistance = Math.min(600, opts.splitDistanceMeters / 3);
  const tight: number[] = new Array(T).fill(0);

  for (let k = 0; k < T; k++) {
    const present: number[] = [];
    let moving = 0;
    const eles: number[] = [];
    for (let r = 0; r < N; r++) {
      const p = pos[r][k];
      if (!p) continue;
      present.push(r);
      eles.push(p.ele);
      if (p.v > MOVING) moving++;
    }
    groupMoving[k] = present.length > 0 && moving >= Math.max(1, Math.ceil(present.length / 2));
    group.t.push(k * step);
    group.moving.push(moving);
    group.ele.push(eles.length ? r1(median(eles)) : NaN);

    const onRoute = k >= assembledK ? present.filter((r) => !Number.isNaN(S[r][k])) : [];
    if (!onRoute.length) {
      group.spread.push(-1);
      group.clusters.push(0);
      group.remaining.push(-1);
      partitions[k] = [];
      continue;
    }
    const sorted = onRoute.slice().sort((a, b) => S[b][k] - S[a][k]); // front first
    rawLeader[k] = sorted[0];
    rawSweep[k] = sorted[sorted.length - 1];
    const parts: number[][] = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i++) {
      if (S[sorted[i - 1]][k] - S[sorted[i]][k] > opts.splitDistanceMeters) parts.push([]);
      parts[parts.length - 1].push(sorted[i]);
    }
    partitions[k] = parts;
    let tc = 1;
    for (let i = 1; i < sorted.length; i++) if (S[sorted[i - 1]][k] - S[sorted[i]][k] > regroupDistance) tc++;
    tight[k] = tc;
    group.spread.push(Math.round(S[sorted[0]][k] - S[sorted[sorted.length - 1]][k]));
    group.clusters.push(parts.length);
    medianS[k] = median(onRoute.map((r) => S[r][k]));
    group.remaining.push(Math.round(Math.max(0, route.length - medianS[k])));
  }

  // 8. Leader and sweep, debounced so brief overtakes don't count, and frozen
  //    while the group is parked (whoever parked furthest is not "leading").
  const hold = Math.max(1, Math.round(60 / step));
  const debounce = (raw: number[]) => {
    const out = new Array<number>(T).fill(-1);
    let cur = -1, cand = -1, count = 0;
    for (let k = 0; k < T; k++) {
      const v = raw[k];
      if (v < 0) {
        out[k] = cur;
        continue;
      }
      if (cur < 0) cur = v;
      if (!groupMoving[k] || v === cur) {
        cand = -1;
        count = 0;
      } else if (v === cand) {
        if (++count >= hold) {
          cur = cand;
          for (let j = k - count + 1; j <= k; j++) out[j] = cur;
          cand = -1;
          count = 0;
        }
      } else {
        cand = v;
        count = 1;
      }
      out[k] = cur;
    }
    // Nobody leads after they have finished.
    for (let k = 0; k < T; k++) if (out[k] >= 0 && !pos[out[k]][k]) out[k] = raw[k];
    return out;
  };
  group.leader = debounce(rawLeader);
  group.sweep = N > 1 ? debounce(rawSweep) : group.leader.slice();

  const timeLeading = new Array(N).fill(0);
  const timeSweeping = new Array(N).fill(0);
  let groupMovingTime = 0;
  for (let k = 0; k < T; k++) {
    if (!groupMoving[k]) continue;
    groupMovingTime += step;
    if (k < assembledK) continue;
    if (group.leader[k] >= 0) timeLeading[group.leader[k]] += step;
    if (group.sweep[k] >= 0 && N > 1) timeSweeping[group.sweep[k]] += step;
  }

  const names = work.map((w) => w.input.name);
  const ids = work.map((w) => w.input.id);
  const events: ReplayEvent[] = [];
  const ll = (x: number, y: number) => {
    const [lat, lon] = proj.toLatLon(x, y);
    return { lat: r6(lat), lon: r6(lon) };
  };
  const posAt = (r: number, t: number) => pos[r][Math.max(0, Math.min(T - 1, Math.round(t / step)))];

  // 9. Stops: cluster every rider's stays that overlap in place and time.
  const allStays = work.flatMap((w, r) => w.stays.map((s) => ({ ...s, r })));
  const parent = allStays.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let a = 0; a < allStays.length; a++)
    for (let b = a + 1; b < allStays.length; b++) {
      const A = allStays[a], B = allStays[b];
      if (A.r === B.r) continue;
      if (Math.hypot(A.x - B.x, A.y - B.y) < 150 && A.t0 <= B.t1 + 120 && B.t0 <= A.t1 + 120)
        parent[find(a)] = find(b);
    }
  const clustersMap = new Map<number, typeof allStays>();
  allStays.forEach((s, i) => {
    const root = find(i);
    if (!clustersMap.has(root)) clustersMap.set(root, []);
    clustersMap.get(root)!.push(s);
  });

  interface GroupStop {
    id: string;
    t0: number;
    t1: number;
    x: number;
    y: number;
    riders: number[];
    perRider: Map<number, number>;
    kind: 'meetup' | 'finish' | 'group' | 'partial';
  }
  const stops: GroupStop[] = [];
  const groupNeed = Math.max(2, Math.ceil(N * 0.6));
  for (const members of clustersMap.values()) {
    const t0 = Math.min(...members.map((m) => m.t0));
    const t1 = Math.max(...members.map((m) => m.t1));
    const x = members.reduce((a, m) => a + m.x, 0) / members.length;
    const y = members.reduce((a, m) => a + m.y, 0) / members.length;
    const perRider = new Map<number, number>();
    for (const m of members) perRider.set(m.r, (perRider.get(m.r) ?? 0) + (m.t1 - m.t0));
    const riders = [...perRider.keys()].sort((a, b) => a - b);
    const endsHere = riders.every((r) => {
      const pts = work[r].points;
      return t1 >= pts[pts.length - 1].t - 90;
    });
    let kind: GroupStop['kind'] = riders.length >= (N === 1 ? 1 : groupNeed) ? 'group' : 'partial';
    if (N > 1 && t0 <= assembledT + 60 && t1 >= assembledT - 60 && riders.length >= groupNeed) kind = 'meetup';
    else if (endsHere) kind = 'finish';
    stops.push({ id: `stop-${Math.round(t0 / 60)}`, t0, t1, x, y, riders, perRider, kind });
  }
  stops.sort((a, b) => a.t0 - b.t0);

  const stopAt = (t: number) =>
    stops.find((s) => (s.kind === 'group' || s.kind === 'meetup') && t >= s.t0 - 120 && t <= s.t1 + 120);

  const chaiTime = new Array(N).fill(0);
  for (const s of stops) {
    if (s.kind === 'meetup' || s.kind === 'finish') continue;
    const dur = s.t1 - s.t0;
    const at = ll(s.x, s.y);
    const who = s.riders.map((r) => names[r]);
    if (s.kind === 'group') {
      for (const [r, d] of s.perRider) chaiTime[r] += d;
      const title = dur < 600 ? 'Quick halt' : dur <= 45 * 60 ? 'Chai stop' : 'Long break';
      const missing = N - s.riders.length;
      events.push({
        id: s.id,
        type: 'stop',
        t: s.t0,
        t1: s.t1,
        ...at,
        title,
        detail: `${fmtDuration(dur)} off the bikes${missing > 0 ? `, ${s.riders.length} of ${N} riders` : ''}`,
        riderIds: s.riders.map((r) => ids[r]),
        value: dur,
      });
    } else {
      // A smaller stop: measure how far ahead the rest of the group was.
      const mid = Math.round(((s.t0 + s.t1) / 2) / step);
      const others = work
        .map((_, r) => r)
        .filter((r) => !s.riders.includes(r) && mid < T && !Number.isNaN(S[r][mid]));
      const mine = s.riders.map((r) => S[r][Math.min(T - 1, mid)]).filter((v) => !Number.isNaN(v));
      let ahead = '';
      if (others.length && mine.length) {
        const gap = Math.max(...others.map((r) => S[r][mid])) - Math.max(...mine);
        if (gap > 200) ahead = `, the group ${fmtDistance(gap)} ahead`;
      }
      events.push({
        id: s.id,
        type: 'stop',
        t: s.t0,
        t1: s.t1,
        ...at,
        title: `${joinNames(who)} stopped`,
        detail: `${fmtDuration(dur)} at the roadside${ahead}`,
        riderIds: s.riders.map((r) => ids[r]),
        value: dur,
      });
    }
  }

  // 10. Splits and regroups, with the same one-minute hold to ignore blips.
  {
    let state: 'together' | 'split' = 'together';
    let run = 0;
    let splitK = -1;
    for (let k = assembledK; k < T; k++) {
      const c = group.clusters[k];
      if (c === 0) continue;
      const want = state === 'together' ? c > 1 : tight[k] === 1;
      run = want ? run + 1 : 0;
      if (run < hold) continue;
      const k0 = k - hold + 1;
      if (state === 'together') {
        state = 'split';
        splitK = k0;
      } else {
        emitSplit(splitK, k0);
        state = 'together';
        splitK = -1;
      }
      run = 0;
    }
    if (state === 'split' && splitK >= 0) emitSplit(splitK, -1);
  }

  function emitSplit(k0: number, k1: number) {
    const end = k1 < 0 ? T - 1 : k1;
    // The moment of widest separation tells us who was where.
    let peakK = k0;
    for (let k = k0; k <= end; k++) if (group.spread[k] > group.spread[peakK]) peakK = k;
    const parts = partitions[peakK];
    if (!parts || parts.length < 2) return;
    const front = parts[0];
    const back = parts.slice(1).flat();
    const behind = back.length <= front.length;
    const small = behind ? back : front;
    let gap = 0;
    for (let i = 1; i < parts.length; i++) {
      const a = Math.min(...parts[i - 1].map((r) => S[r][peakK]));
      const b = Math.max(...parts[i].map((r) => S[r][peakK]));
      gap = Math.max(gap, a - b);
    }
    const who = small.map((r) => names[r]);
    const anchor = posAt(small[0], k0 * step) ?? posAt(front[0], k0 * step);
    const splitT = k0 * step;
    events.push({
      id: `split-${Math.round(splitT / 60)}`,
      type: 'split',
      t: splitT,
      t1: k1 < 0 ? undefined : k1 * step,
      ...(anchor ? ll(anchor.x, anchor.y) : { lat: 0, lon: 0 }),
      title: behind ? `${joinNames(who)} fell behind` : `${joinNames(who)} broke away`,
      detail: `The gap grew to ${fmtDistance(gap)}`,
      riderIds: small.map((r) => ids[r]),
      value: gap,
    });
    if (k1 >= 0) {
      const t = k1 * step;
      const sw = group.sweep[k1] >= 0 ? group.sweep[k1] : small[0];
      const p = posAt(sw, t);
      const at = stopAt(t);
      let where = '';
      if (at) {
        const custom = input.labels?.[at.id];
        const generated = events.find((ev) => ev.id === at.id)?.title;
        where = custom
          ? `. Regrouped at ${custom}`
          : generated
            ? `. Regrouped at the ${generated.toLowerCase()}`
            : at.kind === 'meetup'
              ? '. Regrouped at the meetup'
              : '';
      }
      events.push({
        id: `regroup-${Math.round(t / 60)}`,
        type: 'regroup',
        t,
        ...(p ? ll(p.x, p.y) : { lat: 0, lon: 0 }),
        title: 'Back together',
        detail: `After ${fmtDuration(t - splitT)} apart${where}`,
        riderIds: ids,
        value: t - splitT,
      });
    }
  }

  // 11. Leadership changes worth telling (held for 3+ minutes while moving).
  {
    let k = assembledK;
    let prevLeader = -1;
    while (k < T) {
      const L = group.leader[k];
      let j = k;
      let movingFrames = 0;
      while (j < T && group.leader[j] === L) {
        if (groupMoving[j]) movingFrames++;
        j++;
      }
      if (L >= 0 && L !== prevLeader && movingFrames * step >= 180 && N > 1) {
        const p = posAt(L, k * step);
        if (p)
          events.push({
            id: `lead-${Math.round((k * step) / 60)}`,
            type: 'lead',
            t: k * step,
            ...ll(p.x, p.y),
            title: prevLeader < 0 ? `${names[L]} leads out` : `${names[L]} takes the front`,
            detail: `Led for ${fmtDuration(movingFrames * step)}`,
            riderIds: [ids[L]],
            value: movingFrames * step,
          });
        prevLeader = L;
      }
      k = j;
    }
  }

  // 12. The big climb on the shared road. Find rises (tolerating dips under
  //     30 m), trim the gentle approach and run-out, then pick the hardest by
  //     gain x gradient, the way riders judge a climb.
  {
    const E = refEleSmooth;
    const C = route.cum;
    const rises: [number, number][] = [];
    let v = 0, p = 0;
    for (let i = 1; i < E.length; i++) {
      if (E[i] > E[p]) p = i;
      if (E[i] < E[p] - 30) {
        if (p > v) rises.push([v, p]);
        v = i;
        p = i;
      } else if (E[i] < E[v]) {
        v = i;
        p = i;
      }
    }
    if (p > v) rises.push([v, p]);
    const gradeOver = (a: number, b: number) => (C[b] > C[a] ? (E[b] - E[a]) / (C[b] - C[a]) : 0);
    const ahead = (i: number, m: number) => {
      let j = i;
      while (j < E.length - 1 && C[j] - C[i] < m) j++;
      return j;
    };
    const behind = (i: number, m: number) => {
      let j = i;
      while (j > 0 && C[i] - C[j] < m) j--;
      return j;
    };
    // A long flat stretch (1.5 km under 1.5%) ends one climb and starts another.
    const pieces: [number, number][] = [];
    for (const [a0, b0] of rises) {
      let start = a0;
      let i = a0;
      while (i < b0) {
        const j = Math.min(b0, ahead(i, 1500));
        if (C[j] - C[i] >= 1500 && gradeOver(i, j) < 0.015) {
          if (i > start) pieces.push([start, i]);
          start = j;
          i = j;
        } else i++;
      }
      if (b0 > start) pieces.push([start, b0]);
    }
    let best: { a: number; b: number; gain: number; score: number } | null = null;
    for (let [a, b] of pieces) {
      while (a < b && gradeOver(a, Math.min(b, ahead(a, 1000))) < 0.04) a++;
      while (b > a && gradeOver(Math.max(a, behind(b, 1000)), b) < 0.04) b--;
      const gain = E[b] - E[a];
      const len = C[b] - C[a];
      if (gain < 80 || len < 300) continue;
      const score = gain * (gain / len);
      if (!best || score > best.score) best = { a, b, gain, score };
    }
    if (best) {
      const { a, b, gain } = best;
      const sA = C[a], sB = C[b];
      const len = sB - sA;
      let kA = -1, kB = -1;
      for (let k = assembledK; k < T; k++) {
        if (kA < 0 && medianS[k] >= sA) kA = k;
        if (kB < 0 && medianS[k] >= sB - 50) kB = k;
      }
      if (kA >= 0) {
        const at = ll(route.xs[a], route.ys[a]);
        events.push({
          id: `climb-${Math.round(sA / 100)}`,
          type: 'climb',
          t: kA * step,
          t1: kB >= 0 ? kB * step : undefined,
          ...at,
          title: 'The big climb',
          detail: `+${Math.round(gain).toLocaleString('en-IN')} m over ${fmtKm(len)}, ${((gain / len) * 100).toFixed(1)}% average`,
          value: gain,
        });
      }
    }
  }

  // 13. Signal losses that were long enough to notice.
  work.forEach((w, r) => {
    for (const [a, b] of w.gaps) {
      if (b - a < 60) continue;
      const p = posAt(r, a);
      if (!p) continue;
      events.push({
        id: `gap-${ids[r]}-${Math.round(a / 60)}`,
        type: 'gap',
        t: a,
        t1: b,
        ...ll(p.x, p.y),
        title: `${names[r]} lost GPS signal`,
        detail: `${fmtDuration(b - a)} without a fix; path rebuilt along the road`,
        riderIds: [ids[r]],
        value: b - a,
      });
    }
  });

  // 14. Photos, pinned where and when they were taken.
  const photos: ReplayPhoto[] = [];
  const photoCount = new Array(N).fill(0);
  for (const ph of input.photos ?? []) {
    const own = ids.indexOf(ph.riderId);
    if (own < 0) {
      // A rider who opted out keeps their photos out too. One who simply has no
      // track (forgot to record) can still share photos, placed on the group's path.
      const rider = input.riders.find((x) => x.id === ph.riderId);
      if (!rider || !rider.visible) continue;
    }
    const candidates = own >= 0 ? [own] : ids.map((_, i) => i);
    let r = -1;
    let t: number | null = null;
    for (const c of candidates) {
      const pts = work[c].points;
      const first = pts[0].t, last = pts[pts.length - 1].t;
      if (ph.takenAt != null) {
        const rel = (ph.takenAt - startTime) / 1000;
        if (rel >= first - 900 && rel <= last + 900) {
          t = Math.max(first, Math.min(last, rel));
          r = c;
          break;
        }
      }
    }
    if (t == null && ph.lat != null && ph.lon != null) {
      const [x, y] = proj.toXY(ph.lat, ph.lon);
      let bestD = Infinity;
      for (const c of candidates) {
        for (const p of work[c].points) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < bestD) {
            bestD = d;
            t = p.t;
            r = c;
          }
        }
      }
      if (bestD > 1000) t = null;
    }
    if (t == null || r < 0) continue;
    const p = cursor(work[r].points)(t);
    if (!p) continue;
    if (own >= 0) photoCount[own]++;
    const by = own >= 0 ? names[own] : (input.riders.find((x) => x.id === ph.riderId)?.name ?? 'a rider');
    photos.push({
      id: ph.id,
      riderId: ph.riderId,
      t: r1(t),
      ...ll(p.x, p.y),
      url: ph.url,
      thumbUrl: ph.thumbUrl,
      caption: ph.caption ?? null,
      width: ph.width ?? null,
      height: ph.height ?? null,
    });
    events.push({
      id: `photo-${ph.id}`,
      type: 'photo',
      t: r1(t),
      ...ll(p.x, p.y),
      title: ph.caption || `Photo by ${by}`,
      detail: ph.caption ? `Photo by ${by}` : undefined,
      riderIds: [ph.riderId],
      photoId: ph.id,
    });
  }
  photos.sort((a, b) => a.t - b.t);

  // 15. Bookends.
  {
    const r0 = 0;
    const p0 = work[r0].points[0];
    events.push({
      id: 'start',
      type: 'start',
      t: 0,
      ...ll(p0.x, p0.y),
      title: 'First wheels roll',
      detail: N > 1 ? `${names[r0]} heads out first` : `${names[r0]} sets off`,
      riderIds: [ids[r0]],
    });
    if (N > 1) {
      const tc = togetherCount(Math.min(T - 1, assembledK));
      const meetup = stops.find((s) => s.kind === 'meetup');
      const centre = tc.centre ?? posAt(0, assembledT);
      const wait = meetup ? Math.max(0, assembledT - meetup.t0) : 0;
      events.push({
        id: 'assembled',
        type: 'assembled',
        t: assembledT,
        ...(centre ? ll(centre.x, centre.y) : ll(p0.x, p0.y)),
        title: 'The convoy is complete',
        detail:
          tc.count === N
            ? `All ${N} riders together${wait >= 120 ? ` after a ${fmtDuration(wait)} wait` : ''}`
            : `${tc.count} of ${N} riders together`,
        riderIds: ids,
      });
    }
    let finishK = -1;
    for (let k = assembledK; k < T; k++)
      if (!Number.isNaN(medianS[k]) && medianS[k] >= route.length - 300) {
        finishK = k;
        break;
      }
    const finishT = finishK >= 0 ? finishK * step : duration;
    const pf = route.pointAt(route.length);
    events.push({
      id: 'finish',
      type: 'finish',
      t: finishT,
      ...ll(pf.x, pf.y),
      title: input.endLabel ? `Arrived at ${input.endLabel}` : 'Destination reached',
      detail: `${fmtKm(route.length)} together, ${fmtDuration(finishT - assembledT)} on the road`,
      riderIds: ids,
    });
  }

  // Custom names win over generated titles.
  for (const e of events) if (input.labels?.[e.id]) e.title = input.labels[e.id];
  events.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));

  // 16. Per-rider stats.
  const riders: ReplayRider[] = work.map((w, r) => {
    const pts = w.points;
    let movingTime = 0, stoppedTime = 0;
    for (let i = 1; i < pts.length; i++) {
      const dt = pts[i].t - pts[i - 1].t;
      if (pts[i].v > MOVING) movingTime += dt;
      else stoppedTime += dt;
    }
    const distance = pts[pts.length - 1].d;
    // Thin the track for transport, keeping timing (time is the 3rd axis).
    const keep = simplify3(
      pts.map((p) => p.x),
      pts.map((p) => p.y),
      pts.map((p) => p.t * 3),
      2.5,
    );
    return {
      id: w.input.id,
      name: w.input.name,
      color: w.input.color,
      initials: initials(w.input.name),
      track: {
        t: keep.map((i) => r1(pts[i].t)),
        lon: keep.map((i) => r6(pts[i].lon)),
        lat: keep.map((i) => r6(pts[i].lat)),
        ele: keep.map((i) => r1(pts[i].ele)),
        d: keep.map((i) => r1(pts[i].d)),
        gaps: w.gaps.map(([a, b]) => [r1(a), r1(b)] as [number, number]),
      },
      stats: {
        distance: Math.round(distance),
        movingTime: Math.round(movingTime),
        stoppedTime: Math.round(stoppedTime),
        elevationGain: Math.round(elevationGain(pts.map((p) => p.ele))),
        maxEle: Math.round(Math.max(...pts.map((p) => p.ele))),
        timeLeading: timeLeading[r],
        timeSweeping: timeSweeping[r],
        photos: photoCount[r],
        startT: r1(pts[0].t),
        endT: r1(pts[pts.length - 1].t),
        avgMovingSpeed: movingTime > 0 ? r1((distance / movingTime) * 3.6) : 0,
        pointsIn: w.pointsIn,
        pointsDropped: w.dropped,
      },
    };
  });

  // 17. Awards. Deliberately nothing for speed: celebrate the ride, not racing.
  const awards: Award[] = [];
  const argmax = (vals: number[]) => vals.reduce((best, v, i) => (v > vals[best] ? i : best), 0);
  if (N > 1) {
    const L = argmax(timeLeading);
    if (timeLeading[L] >= 300)
      awards.push({
        id: 'pathfinder',
        title: 'Pathfinder',
        riderId: ids[L],
        value: fmtDuration(timeLeading[L]),
        blurb: `Led the convoy for ${fmtDuration(timeLeading[L])}, longer than anyone.`,
        icon: 'lead',
      });
    const Sw = argmax(timeSweeping);
    if (timeSweeping[Sw] >= 300)
      awards.push({
        id: 'sweep',
        title: 'Sweep',
        riderId: ids[Sw],
        value: fmtDuration(timeSweeping[Sw]),
        blurb: `Rode at the back for ${fmtDuration(timeSweeping[Sw])} so nobody got left behind.`,
        icon: 'sweep',
      });
    const C = argmax(chaiTime);
    if (chaiTime[C] >= 300)
      awards.push({
        id: 'chai',
        title: 'Chai connoisseur',
        riderId: ids[C],
        value: fmtDuration(chaiTime[C]),
        blurb: `Spent ${fmtDuration(chaiTime[C])} at the group's stops. First off the bike, last back on.`,
        icon: 'chai',
      });
    // Early bird: first to reach the spot where the group formed.
    const meetup = stops.find((s) => s.kind === 'meetup');
    if (meetup) {
      const arrivals = [...meetup.perRider.keys()].map((r) => ({
        r,
        t: Math.min(...work[r].stays.filter((s) => Math.hypot(s.x - meetup.x, s.y - meetup.y) < 200).map((s) => s.t0)),
      }));
      arrivals.sort((a, b) => a.t - b.t);
      const early = arrivals[0];
      const wait = assembledT - early.t;
      if (early && Number.isFinite(early.t) && wait >= 180)
        awards.push({
          id: 'early',
          title: 'Early bird',
          riderId: ids[early.r],
          value: `${fmtDuration(wait)} early`,
          blurb: `First at the meetup, ${fmtDuration(wait)} before the convoy was complete.`,
          icon: 'early',
        });
    }
  }
  const P = argmax(photoCount);
  if (photoCount[P] > 0)
    awards.push({
      id: 'shutterbug',
      title: 'Shutterbug',
      riderId: ids[P],
      value: `${photoCount[P]} photo${photoCount[P] === 1 ? '' : 's'}`,
      blurb: `Caught the ride on camera ${photoCount[P]} time${photoCount[P] === 1 ? '' : 's'}.`,
      icon: 'photo',
    });
  const gains = riders.map((r) => r.stats.elevationGain);
  const G = argmax(gains);
  if (gains[G] >= 100)
    awards.push({
      id: 'goat',
      title: 'Mountain goat',
      riderId: ids[G],
      value: `+${gains[G].toLocaleString('en-IN')} m`,
      blurb: `Climbed ${gains[G].toLocaleString('en-IN')} m in all, the most of anyone.`,
      icon: 'climb',
    });
  const dists = riders.map((r) => r.stats.distance);
  const D = argmax(dists);
  if (N > 1)
    awards.push({
      id: 'hauler',
      title: 'Long hauler',
      riderId: ids[D],
      value: fmtKm(dists[D]),
      blurb: `Covered the most road, ${fmtKm(dists[D])} counting the ride to the meetup.`,
      icon: 'distance',
    });

  // 18. Reference road for the profile and the ghost line on the map.
  const refKeep = simplify3(
    Array.from(route.xs),
    Array.from(route.ys),
    Array.from(route.xs, () => 0),
    4,
  );
  const reference = {
    lon: [] as number[],
    lat: [] as number[],
    ele: [] as number[],
    d: [] as number[],
  };
  for (const i of refKeep) {
    const p = ll(route.xs[i], route.ys[i]);
    reference.lon.push(p.lon);
    reference.lat.push(p.lat);
    reference.ele.push(r1(refEleSmooth[i]));
    reference.d.push(r1(route.cum[i]));
  }

  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const r of riders)
    for (let i = 0; i < r.track.lon.length; i++) {
      w = Math.min(w, r.track.lon[i]);
      e = Math.max(e, r.track.lon[i]);
      s = Math.min(s, r.track.lat[i]);
      n = Math.max(n, r.track.lat[i]);
    }

  const allEle = riders.flatMap((r) => r.track.ele);
  return {
    version: 1,
    ride: {
      id: input.id,
      name: input.name,
      timezone: input.timezone ?? null,
      startLabel: input.startLabel ?? null,
      endLabel: input.endLabel ?? null,
      startTime,
      duration: r1(duration),
      distance: Math.round(median(riders.map((r) => r.stats.distance))),
      movingTime: groupMovingTime,
      elevationGain: Math.round(median(gains)),
      maxEle: Math.round(Math.max(...allEle)),
      minEle: Math.round(Math.min(...allEle)),
      assembledAt: assembledT,
    },
    riders,
    reference,
    group,
    events,
    awards,
    photos,
    bbox: [w, s, e, n],
    options: opts,
    generatedAt: Date.now(),
  };
}
