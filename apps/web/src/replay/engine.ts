import maplibregl, { type GeoJSONSource, type Map as MlMap, type PaddingOptions } from 'maplibre-gl';
import {
  bearing as geoBearing,
  makeProjector,
  RouteIndex,
  sampleSeries,
  sampleTrack,
  type Projector,
  type Replay,
  type ReplayEvent,
  type ReplayRider,
} from '@convoy/core';
import { iconMarkup } from '../components/Icon';
import { SKY } from '../lib/mapStyle';

export type CameraMode = 'follow' | 'cinematic' | 'overview' | 'free';
export const SPEEDS = [30, 60, 120, 300, 600] as const;

export interface EngineState {
  playing: boolean;
  speed: number;
  fastStops: boolean;
  mode: CameraMode;
  focus: string | null;
  hidden: readonly string[];
  ended: boolean;
}

export interface RiderNow {
  id: string;
  idx: number;
  started: boolean;
  finished: boolean;
  present: boolean;
  lon: number;
  lat: number;
  ele: number;
  /** Metres this rider has covered so far. */
  covered: number;
  /** Position along the shared road, metres; NaN when off it. */
  s: number;
  role: 'lead' | 'sweep' | null;
  moving: boolean;
  signalLost: boolean;
}

export interface Snapshot {
  t: number;
  frame: number;
  riders: RiderNow[];
  leader: number;
  sweep: number;
  spread: number;
  clusters: number;
  remaining: number;
  assembled: boolean;
  moving: number;
  present: number;
  ele: number;
}

export interface Head {
  id: string;
  x: number;
  y: number;
  color: string;
  initials: string;
  name: string;
  role: 'lead' | 'sweep' | null;
}

interface RiderRt {
  r: ReplayRider;
  i: number;
  lane: number;
  coords: [number, number][];
  hint: number;
  routeHint: number;
  el?: HTMLDivElement;
  marker?: maplibregl.Marker;
  role?: RiderNow['role'];
  dir: [number, number];
  tagW: number;
}

const TAIL_SECONDS = 260;
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Pixels between adjacent rider lanes at a zoom, mirroring the layer expression. */
const LANE_STOPS: [number, number][] = [
  [7, 1.1],
  [11, 2.3],
  [15, 3.8],
];
const LANE_EXPR = [
  'interpolate',
  ['linear'],
  ['zoom'],
  ...LANE_STOPS.flatMap(([z, px]) => [z, ['*', ['get', 'lane'], px]]),
] as unknown as maplibregl.ExpressionSpecification;

function lanePx(zoom: number): number {
  if (zoom <= LANE_STOPS[0][0]) return LANE_STOPS[0][1];
  for (let i = 1; i < LANE_STOPS.length; i++) {
    const [z1, p1] = LANE_STOPS[i];
    const [z0, p0] = LANE_STOPS[i - 1];
    if (zoom <= z1) return p0 + ((p1 - p0) * (zoom - z0)) / (z1 - z0);
  }
  return LANE_STOPS[LANE_STOPS.length - 1][1];
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A stop most of the group shared (chai), as opposed to a few riders at the roadside. */
export function isGroupStop(e: ReplayEvent, riders: number) {
  return (e.riderIds?.length ?? 0) >= Math.max(2, Math.ceil(riders * 0.6));
}

function shortestAngle(from: number, to: number) {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

export interface EngineOptions {
  /** DOM markers for riders and pins. Off for video export, which draws its own. */
  dom?: boolean;
  mode?: CameraMode;
  speed?: number;
  padding?: PaddingOptions;
  onPhoto?: (photoId: string) => void;
  onRider?: (riderId: string) => void;
  /** No animation loop; the caller drives every frame with renderAt (video export). */
  manual?: boolean;
  /** Ride time to open at; defaults to just before the group forms. */
  startAt?: number;
}

export class ReplayEngine {
  readonly replay: Replay;
  readonly map: MlMap;
  t = 0;
  snapshot: Snapshot;
  private state: EngineState;
  private rts: RiderRt[];
  private proj: Projector;
  private route: RouteIndex;
  private stateFns = new Set<() => void>();
  private frameFns = new Set<(s: Snapshot) => void>();
  private eventFns = new Set<(e: ReplayEvent) => void>();
  private raf = 0;
  private lastWall = 0;
  private warp = 1;
  private settleUntil = 0;
  private lastTrails = 0;
  private lastLabels = 0;
  private cam: { lon: number; lat: number; zoom: number; bearing: number; pitch: number } | null = null;
  private snapCam = true;
  private padding: PaddingOptions;
  private pins = new Map<string, maplibregl.Marker>();
  private dom: boolean;
  private opts: EngineOptions;
  private destroyed = false;
  private terrainOn = false;

  constructor(map: MlMap, replay: Replay, opts: EngineOptions = {}) {
    this.map = map;
    this.replay = replay;
    this.opts = opts;
    this.dom = opts.dom ?? true;
    this.padding = opts.padding ?? { top: 80, bottom: 80, left: 60, right: 60 };
    this.state = {
      playing: false,
      speed: opts.speed ?? 120,
      fastStops: true,
      mode: opts.mode ?? 'follow',
      focus: null,
      hidden: [],
      ended: false,
    };
    const [w, s, e, n] = replay.bbox;
    this.proj = makeProjector((s + n) / 2, (w + e) / 2);
    const ref = replay.reference;
    const xy = ref.lat.map((lat, i) => this.proj.toXY(lat, ref.lon[i]));
    this.route = new RouteIndex(
      xy.map((p) => p[0]),
      xy.map((p) => p[1]),
    );
    const n0 = replay.riders.length;
    this.rts = replay.riders.map((r, i) => ({
      r,
      i,
      lane: i - (n0 - 1) / 2,
      coords: r.track.lon.map((lon, k) => [lon, r.track.lat[k]] as [number, number]),
      hint: 0,
      routeHint: -1,
      dir: [1, 0],
      tagW: 34 + r.name.length * 7,
    }));
    this.t = opts.startAt ?? Math.max(0, replay.ride.assembledAt - 30);
    this.install();
    this.snapshot = this.computeSnapshot(this.t);
    if (!opts.manual) this.bindInteraction();
    this.applyMode(true);
    this.render(0, true);
    if (!opts.manual) this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- public API ----------

  getState = () => this.state;
  onState(fn: () => void) {
    this.stateFns.add(fn);
    return () => void this.stateFns.delete(fn);
  }
  onFrame(fn: (s: Snapshot) => void) {
    this.frameFns.add(fn);
    fn(this.snapshot);
    return () => void this.frameFns.delete(fn);
  }
  onEvent(fn: (e: ReplayEvent) => void) {
    this.eventFns.add(fn);
    return () => void this.eventFns.delete(fn);
  }

  get duration() {
    return this.replay.ride.duration;
  }

  play() {
    if (this.t >= this.duration - 0.5) this.seek(0);
    this.set({ playing: true, ended: false });
  }
  pause() {
    this.set({ playing: false });
  }
  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }
  seek(t: number, opts: { snap?: boolean } = {}) {
    this.t = Math.max(0, Math.min(this.duration, t));
    if (opts.snap ?? true) this.snapCam = true;
    for (const rt of this.rts) rt.routeHint = -1;
    this.lastTrails = 0;
    this.kick();
    if (this.state.ended && this.t < this.duration) this.set({ ended: false });
  }
  setSpeed(speed: number) {
    this.set({ speed });
  }
  setFastStops(fastStops: boolean) {
    this.set({ fastStops });
  }
  setMode(mode: CameraMode) {
    if (mode === this.state.mode && mode !== 'overview') return;
    this.set({ mode });
    this.applyMode(false);
  }
  setFocus(id: string | null) {
    this.set({ focus: id });
    if (id && (this.state.mode === 'overview' || this.state.mode === 'free')) this.setMode('follow');
    this.snapCam = false;
    this.kick();
  }
  toggleHidden(id: string) {
    const hidden = this.state.hidden.includes(id) ? this.state.hidden.filter((h) => h !== id) : [...this.state.hidden, id];
    this.set({ hidden });
    this.lastTrails = 0;
    this.kick();
  }
  setPadding(p: PaddingOptions) {
    this.padding = p;
    this.kick();
  }

  /** Bring a map location into view (used by the story list in overview/free mode). */
  flyTo(lon: number, lat: number) {
    if (this.state.mode === 'follow' || this.state.mode === 'cinematic') return;
    this.map.easeTo({ center: [lon, lat], zoom: Math.max(this.map.getZoom(), 12.5), duration: 900, padding: this.padding });
  }

  /** Render a specific moment, deterministically, for video export. */
  renderAt(t: number, dt: number) {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.render(dt, true);
  }

  /** Where each rider's head is on screen, in CSS pixels, lanes included. */
  heads(): Head[] {
    const out: Head[] = [];
    const zoom = this.map.getZoom();
    const lp = lanePx(zoom);
    for (const rt of this.rts) {
      const now = this.snapshot.riders[rt.i];
      if (!now.present || this.state.hidden.includes(rt.r.id)) continue;
      const p = this.map.project([now.lon, now.lat]);
      out.push({
        id: rt.r.id,
        x: p.x - rt.dir[1] * rt.lane * lp,
        y: p.y + rt.dir[0] * rt.lane * lp,
        color: rt.r.color,
        initials: rt.r.initials,
        name: rt.r.name,
        role: now.role,
      });
    }
    return out;
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    for (const rt of this.rts) rt.marker?.remove();
    for (const p of this.pins.values()) p.remove();
    this.pins.clear();
    this.stateFns.clear();
    this.frameFns.clear();
    this.eventFns.clear();
  }

  // ---------- internals ----------

  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.stateFns) fn();
    this.kick();
  }

  private kick() {
    this.settleUntil = performance.now() + 1600;
  }

  private install() {
    const m = this.map;
    const ref = this.replay.reference;
    m.addSource('kf-route', {
      type: 'geojson',
      data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ref.lon.map((lon, i) => [lon, ref.lat[i]]) } },
    });
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    m.addLayer({
      id: 'kf-route',
      type: 'line',
      source: 'kf-route',
      layout: round,
      paint: {
        'line-color': '#EEEBE3',
        'line-opacity': 0.26,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.1, 14, 2.2],
        'line-dasharray': [0.6, 2.2],
      },
    });
    m.addSource('kf-trails', { type: 'geojson', data: EMPTY, tolerance: 0.25 });
    m.addLayer({
      id: 'kf-trails',
      type: 'line',
      source: 'kf-trails',
      layout: round,
      paint: {
        'line-color': ['get', 'color'],
        'line-opacity': 0.62,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.4, 13, 2.4, 16, 3.6],
        'line-offset': LANE_EXPR,
      },
    });
    m.addSource('kf-tails', { type: 'geojson', data: EMPTY, tolerance: 0.2 });
    m.addLayer({
      id: 'kf-tails-glow',
      type: 'line',
      source: 'kf-tails',
      layout: round,
      paint: {
        'line-color': ['get', 'color'],
        'line-opacity': 0.42,
        'line-blur': ['interpolate', ['linear'], ['zoom'], 8, 3, 14, 7],
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 6, 14, 14],
        'line-offset': LANE_EXPR,
      },
    });
    m.addLayer({
      id: 'kf-tails',
      type: 'line',
      source: 'kf-tails',
      layout: round,
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.2, 14, 4.2],
        'line-offset': LANE_EXPR,
      },
    });

    if (!this.dom) return;
    for (const rt of this.rts) {
      const el = document.createElement('div');
      el.className = 'rm';
      el.style.setProperty('--c', rt.r.color);
      el.innerHTML = `<div class="rm__dot">${escapeHtml(rt.r.initials)}</div><div class="rm__tag"><span class="rm__role"></span><span>${escapeHtml(rt.r.name)}</span></div>`;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `Follow ${rt.r.name}`);
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.opts.onRider?.(rt.r.id);
      });
      el.style.zIndex = '3';
      rt.el = el;
      rt.marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(rt.coords[0]).addTo(m);
    }
  }

  private bindInteraction() {
    const toFree = (e: { originalEvent?: unknown }) => {
      if (!e.originalEvent) return;
      if (this.state.mode === 'follow' || this.state.mode === 'cinematic') this.set({ mode: 'free' });
    };
    this.map.on('dragstart', toFree);
    this.map.on('wheel', toFree);
    this.map.on('rotatestart', toFree);
    this.map.on('pitchstart', toFree);
    this.map.on('resize', () => this.kick());
  }

  private applyMode(initial: boolean) {
    const mode = this.state.mode;
    const wantTerrain = mode === 'cinematic';
    if (wantTerrain !== this.terrainOn) {
      this.terrainOn = wantTerrain;
      try {
        this.map.setTerrain(wantTerrain ? { source: 'kf-dem', exaggeration: 1.45 } : null);
        if (wantTerrain) this.map.setSky(SKY);
      } catch {
        /* style without terrain source */
      }
    }
    if (mode === 'overview') {
      const [w, s, e, n] = this.replay.bbox;
      this.map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: this.padding, pitch: 0, bearing: 0, duration: initial ? 0 : 1100 },
      );
    }
    this.snapCam = initial;
    this.cam = null;
    this.kick();
  }

  private loop = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = this.lastWall ? Math.min(0.1, (now - this.lastWall) / 1000) : 0;
    this.lastWall = now;
    const s = this.state;
    if (s.playing) {
      let target = 1;
      if (s.fastStops) {
        const f = this.frameOf(this.t);
        const mv = this.replay.group.moving[f];
        const present = this.snapshot.present;
        if (present > 0 && mv === 0) target = 12;
        else if (present > 1 && mv < present / 2) target = 4;
      }
      this.warp += (target - this.warp) * (1 - Math.exp(-dt * 4));
      let nt = this.t + dt * s.speed * this.warp;
      if (nt >= this.duration) nt = this.duration;
      this.emitBetween(this.t, nt);
      this.t = nt;
      if (nt >= this.duration) this.set({ playing: false, ended: true });
      this.render(dt, false);
    } else if (now < this.settleUntil) {
      this.render(dt, false);
    }
  };

  private emitBetween(a: number, b: number) {
    if (!this.eventFns.size) return;
    for (const e of this.replay.events) if (e.t > a && e.t <= b) for (const fn of this.eventFns) fn(e);
  }

  private frameOf(t: number) {
    const g = this.replay.group;
    return Math.max(0, Math.min(g.t.length - 1, Math.round(t / g.step)));
  }

  private computeSnapshot(t: number): Snapshot {
    const g = this.replay.group;
    const f = this.frameOf(t);
    const leader = g.leader[f];
    const sweep = g.sweep[f];
    const assembled = t >= this.replay.ride.assembledAt;
    let present = 0;
    const riders = this.rts.map((rt): RiderNow => {
      const tr = rt.r.track;
      const n = tr.t.length;
      const smp = sampleTrack(tr, t, rt.hint);
      rt.hint = smp.i;
      const started = t >= tr.t[0];
      const finished = t > tr.t[n - 1];
      if (smp.present) present++;
      let moving = false;
      if (smp.present && smp.i < n - 1) {
        const dt = tr.t[smp.i + 1] - tr.t[smp.i];
        moving = dt > 0 && (tr.d[smp.i + 1] - tr.d[smp.i]) / dt > 1.2;
      }
      let s = NaN;
      if (assembled && smp.present) {
        const [x, y] = this.proj.toXY(smp.lat, smp.lon);
        const pr = this.route.project(x, y, rt.routeHint, 150);
        if (pr.off <= 150) {
          s = pr.s;
          rt.routeHint = pr.seg;
        }
      }
      return {
        id: rt.r.id,
        idx: rt.i,
        started,
        finished,
        present: smp.present,
        lon: smp.lon,
        lat: smp.lat,
        ele: smp.ele,
        covered: smp.d,
        s,
        role: smp.present && rt.i === leader ? 'lead' : smp.present && rt.i === sweep && sweep !== leader ? 'sweep' : null,
        moving,
        signalLost: tr.gaps.some(([a, b]) => t >= a && t <= b),
      };
    });
    const remA = g.remaining[f];
    const remaining = remA >= 0 ? Math.max(0, sampleSeries(g.t, g.remaining, t)) : -1;
    return {
      t,
      frame: f,
      riders,
      leader,
      sweep,
      spread: g.spread[f],
      clusters: g.clusters[f],
      remaining: remaining >= 0 && remA >= 0 ? remaining : -1,
      assembled,
      moving: g.moving[f],
      present,
      ele: sampleSeries(g.t, g.ele, t),
    };
  }

  private render(dt: number, force: boolean) {
    const snap = this.computeSnapshot(this.t);
    this.snapshot = snap;
    this.updateCamera(dt, snap);
    this.updateTrails(snap, force);
    if (this.dom) {
      this.updateMarkers(snap);
      this.updatePins(snap.t);
    }
    for (const fn of this.frameFns) fn(snap);
  }

  private updateTrails(snap: Snapshot, force: boolean) {
    const now = performance.now();
    const t = snap.t;
    const doBase = force || now - this.lastTrails > 90;
    const trails: GeoJSON.Feature[] = [];
    const tails: GeoJSON.Feature[] = [];
    for (const rt of this.rts) {
      if (this.state.hidden.includes(rt.r.id)) continue;
      const tr = rt.r.track;
      const now0 = snap.riders[rt.i];
      if (!now0.started) continue;
      const n = tr.t.length;
      const end = now0.present ? Math.min(n - 1, rt.hint) : n - 1;
      const props = { color: rt.r.color, lane: rt.lane };
      if (doBase) {
        const coords = rt.coords.slice(0, end + 1);
        if (now0.present) coords.push([now0.lon, now0.lat]);
        if (coords.length >= 2) trails.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
      }
      if (now0.present) {
        const t0 = Math.max(tr.t[0], t - TAIL_SECONDS);
        const s0 = sampleTrack(tr, t0);
        const coords: [number, number][] = [[s0.lon, s0.lat], ...rt.coords.slice(s0.i + 1, end + 1), [now0.lon, now0.lat]];
        if (coords.length >= 2) tails.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
      }
    }
    if (doBase) {
      (this.map.getSource('kf-trails') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: trails });
      this.lastTrails = now;
    }
    (this.map.getSource('kf-tails') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: tails });

    // Heading in screen space, for lane offsets of the heads.
    for (const rt of this.rts) {
      const r = snap.riders[rt.i];
      if (!r.present) continue;
      const back = sampleTrack(rt.r.track, Math.max(rt.r.track.t[0], t - 25));
      const a = this.map.project([back.lon, back.lat]);
      const b = this.map.project([r.lon, r.lat]);
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.8) rt.dir = [dx / len, dy / len];
    }
  }

  private updateMarkers(snap: Snapshot) {
    const lp = lanePx(this.map.getZoom());
    const labels = performance.now() - this.lastLabels > 120;
    const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const order = [...this.rts].sort((a, b) => this.priority(b, snap) - this.priority(a, snap));
    for (const rt of order) {
      const r = snap.riders[rt.i];
      const el = rt.el!;
      const hidden = this.state.hidden.includes(rt.r.id);
      if (!r.present || hidden) {
        el.dataset.absent = '';
        continue;
      }
      delete el.dataset.absent;
      const ox = -rt.dir[1] * rt.lane * lp;
      const oy = rt.dir[0] * rt.lane * lp;
      rt.marker!.setLngLat([r.lon, r.lat]).setOffset([ox, oy]);
      if (rt.role !== r.role) {
        rt.role = r.role;
        if (r.role) el.dataset.role = r.role;
        else delete el.dataset.role;
        (el.querySelector('.rm__role') as HTMLElement).innerHTML = r.role === 'lead' ? iconMarkup('crown', 14, 1.8) : r.role === 'sweep' ? iconMarkup('helmet', 14, 1.8) : '';
      }
      if (this.state.focus === rt.r.id) el.dataset.focus = '';
      else delete el.dataset.focus;
      if (labels) {
        const p = this.map.project([r.lon, r.lat]);
        const x = p.x + ox, y = p.y + oy;
        const box = { x0: x - 14, y0: y - 13, x1: x + 18 + rt.tagW, y1: y + 13 };
        const clash = boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0);
        const tag = el.querySelector('.rm__tag') as HTMLElement;
        tag.hidden = clash;
        boxes.push(clash ? { x0: x - 14, y0: y - 13, x1: x + 14, y1: y + 13 } : box);
      }
    }
    if (labels) this.lastLabels = performance.now();
  }

  private priority(rt: RiderRt, snap: Snapshot) {
    if (this.state.focus === rt.r.id) return 100;
    const r = snap.riders[rt.i];
    if (r.role === 'lead') return 50;
    if (r.role === 'sweep') return 40;
    return 10 - rt.i * 0.1;
  }

  private updatePins(t: number) {
    const want = new Set<string>();
    for (const ph of this.replay.photos) if (t >= ph.t) want.add(`p:${ph.id}`);
    for (const e of this.replay.events) if (e.type === 'stop' && e.t1 != null && t >= e.t) want.add(`s:${e.id}`);
    for (const [k, m] of this.pins) if (!want.has(k)) {
      m.remove();
      this.pins.delete(k);
    }
    for (const k of want) {
      if (this.pins.has(k)) continue;
      const el = document.createElement('div');
      let lngLat: [number, number];
      if (k.startsWith('p:')) {
        const ph = this.replay.photos.find((p) => `p:${p.id}` === k)!;
        el.className = 'pin-photo';
        el.style.zIndex = '2';
        el.style.backgroundImage = `url("${ph.thumbUrl}")`;
        el.title = ph.caption ?? 'Photo';
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', `Open photo${ph.caption ? `: ${ph.caption}` : ''}`);
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.opts.onPhoto?.(ph.id);
        });
        lngLat = [ph.lon, ph.lat];
        this.pins.set(k, new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -14] }).setLngLat(lngLat).addTo(this.map));
      } else {
        const e = this.replay.events.find((x) => `s:${x.id}` === k)!;
        el.className = 'pin-stop';
        const mins = Math.round(((e.t1 ?? e.t) - e.t) / 60);
        el.innerHTML = `${iconMarkup(isGroupStop(e, this.replay.riders.length) ? 'chai' : 'clock', 13, 1.7)}<span>${mins} min</span>`;
        el.title = e.title;
        el.setAttribute('aria-label', `${e.title}, ${mins} minutes`);
        el.style.zIndex = '1';
        lngLat = [e.lon, e.lat];
        this.pins.set(k, new maplibregl.Marker({ element: el, anchor: 'left', offset: [16, 0] }).setLngLat(lngLat).addTo(this.map));
      }
    }
  }

  private updateCamera(dt: number, snap: Snapshot) {
    const mode = this.state.mode;
    if (mode === 'overview' || mode === 'free') return;
    const m = this.map;
    const focus = this.state.focus;
    let pts = snap.riders.filter((r) => r.present && !this.state.hidden.includes(r.id));
    if (focus) {
      const f = snap.riders.find((r) => r.id === focus);
      if (f?.present) pts = [f];
    }
    if (!pts.length) pts = snap.riders.filter((r) => !this.state.hidden.includes(r.id));
    if (!pts.length) return;

    // When the group has split, the cinematic camera stays with the front.
    if (mode === 'cinematic' && !focus && snap.leader >= 0 && snap.spread > 2500) {
      const lead = snap.riders[snap.leader];
      if (lead && !Number.isNaN(lead.s)) pts = pts.filter((r) => !Number.isNaN(r.s) && lead.s - r.s < 1500);
      if (!pts.length) pts = [lead];
    }

    let lon = 0, lat = 0;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const p of pts) {
      lon += p.lon;
      lat += p.lat;
      w = Math.min(w, p.lon);
      e = Math.max(e, p.lon);
      s = Math.min(s, p.lat);
      n = Math.max(n, p.lat);
    }
    lon /= pts.length;
    lat /= pts.length;

    let zoom: number;
    let pitch: number;
    let bearing: number;
    if (mode === 'follow') {
      const pad = 0.004;
      const fit = m.cameraForBounds(
        [
          [w - pad, s - pad],
          [e + pad, n + pad],
        ],
        { padding: this.padding, maxZoom: 14.6, bearing: 0 },
      );
      zoom = Math.max(9.2, Math.min(14.6, fit?.zoom ?? 13));
      // cameraForBounds already offsets its centre for padding; jumpTo applies the
      // padding again, so aim at the middle of the bounds instead.
      lon = (w + e) / 2;
      lat = (s + n) / 2;
      pitch = 38;
      bearing = this.cam?.bearing ?? -12;
      bearing += shortestAngle(bearing, -12) * 0.05;
    } else {
      // Cinematic: low and behind the front of the group, looking down the road.
      const leadIdx = focus ? snap.riders.findIndex((r) => r.id === focus) : snap.leader >= 0 ? snap.leader : pts[0].idx;
      const lead = snap.riders[leadIdx] ?? pts[0];
      const tr = this.rts[lead.idx].r.track;
      const ahead = sampleTrack(tr, Math.min(tr.t[tr.t.length - 1], snap.t + 70));
      const behind = sampleTrack(tr, Math.max(tr.t[0], snap.t - 70));
      const travel = Math.hypot((ahead.lon - behind.lon) * Math.cos((lat * Math.PI) / 180), ahead.lat - behind.lat) * 111_000;
      const heading = travel > 60 ? geoBearing(behind.lat, behind.lon, ahead.lat, ahead.lon) : (this.cam?.bearing ?? 0);
      bearing = heading;
      const spreadM = Math.hypot((e - w) * 111_000 * Math.cos((lat * Math.PI) / 180), (n - s) * 111_000);
      zoom = Math.max(11.6, Math.min(13.9, 14.4 - Math.log2(Math.max(1, spreadM / 260))));
      pitch = 64;
    }

    const target = { lon, lat, zoom, bearing, pitch };
    if (!this.cam || this.snapCam) {
      this.cam = { ...target };
      this.snapCam = false;
    } else {
      // Faster playback (or a warp through a stop) needs a tighter camera to keep up.
      const pace = this.state.playing ? Math.min(4, Math.max(1, Math.sqrt((this.state.speed * this.warp) / 120))) : 1;
      const k = (rate: number) => 1 - Math.exp(-dt * rate * pace);
      const c = this.cam;
      c.lon += (target.lon - c.lon) * k(mode === 'cinematic' ? 2.2 : 3);
      c.lat += (target.lat - c.lat) * k(mode === 'cinematic' ? 2.2 : 3);
      c.zoom += (target.zoom - c.zoom) * k(1.4);
      c.pitch += (target.pitch - c.pitch) * k(2);
      c.bearing += shortestAngle(c.bearing, target.bearing) * k(mode === 'cinematic' ? 0.9 : 2);
    }
    m.jumpTo({ center: [this.cam.lon, this.cam.lat], zoom: this.cam.zoom, pitch: this.cam.pitch, bearing: this.cam.bearing, padding: this.padding });
  }
}
