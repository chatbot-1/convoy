import { del, get, set } from 'idb-keyval';
import { haversine, type RawPoint } from '@convoy/core';
import { api } from './api';

export type RecState = 'idle' | 'starting' | 'recording' | 'paused';

export interface RecStats {
  state: RecState;
  kept: number;
  uploaded: number;
  pending: number;
  distance: number;
  startedAt: number | null;
  elapsed: number;
  lastFix: { lat: number; lon: number; acc: number | null; t: number } | null;
  lastUpload: number | null;
  error: string | null;
  uploadError: string | null;
  wakeLock: boolean;
}

interface Stored {
  pending: RawPoint[];
  uploaded: number;
  kept: number;
  distance: number;
  startedAt: number | null;
  elapsedBefore: number;
  last: RawPoint | null;
}

const UPLOAD_EVERY = 15_000;
const STILL_EVERY = 15_000;
const MAX_ACC = 60;

/**
 * Records this phone's track in the browser. Fixes are thinned on the device
 * (about one a second when moving, one every 15 s when still), kept in
 * IndexedDB so a closed tab loses nothing, and uploaded in small batches.
 */
export class Recorder {
  private key: string;
  private watch: number | null = null;
  private timer: number | null = null;
  private tick: number | null = null;
  private lock: WakeLockSentinel | null = null;
  private fns = new Set<() => void>();
  private store: Stored = { pending: [], uploaded: 0, kept: 0, distance: 0, startedAt: null, elapsedBefore: 0, last: null };
  private segmentStart: number | null = null;
  private saving: Promise<void> | null = null;
  private inflight: Promise<boolean> | null = null;
  stats: RecStats = {
    state: 'idle',
    kept: 0,
    uploaded: 0,
    pending: 0,
    distance: 0,
    startedAt: null,
    elapsed: 0,
    lastFix: null,
    lastUpload: null,
    error: null,
    uploadError: null,
    wakeLock: false,
  };

  constructor(
    private rideId: string,
    private riderId: string,
    private token: string,
  ) {
    this.key = `convoy.rec.${rideId}.${riderId}`;
  }

  async load() {
    let s = (await get<Stored>(this.key)) ?? null;
    if (!s) {
      // A recording started before the rename (when the app was Kaafila).
      const oldKey = `kaafila.rec.${this.rideId}.${this.riderId}`;
      s = (await get<Stored>(oldKey)) ?? null;
      if (s) {
        await set(this.key, s);
        await del(oldKey);
      }
    }
    if (s) this.store = s;
    // A recording left mid-ride (tab closed, phone restarted) comes back paused.
    this.emit(this.store.startedAt != null && this.stats.state === 'idle' ? { state: 'paused' } : {});
    if (this.store.pending.length) void this.upload();
  }

  subscribe(fn: () => void) {
    this.fns.add(fn);
    return () => void this.fns.delete(fn);
  }

  start() {
    if (!('geolocation' in navigator)) return this.emit({ error: 'This browser can’t read your location.' });
    if (!window.isSecureContext) return this.emit({ error: 'Recording needs a secure (https) connection. Open the https address on your phone.' });
    this.emit({ state: 'starting', error: null });
    this.watch = navigator.geolocation.watchPosition(this.onFix, this.onError, { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 });
    this.store.startedAt ??= Date.now();
    this.segmentStart = Date.now();
    this.timer = window.setInterval(() => void this.upload(), UPLOAD_EVERY);
    this.tick = window.setInterval(() => this.emit({}), 1000);
    void this.acquireLock();
    document.addEventListener('visibilitychange', this.onVisible);
  }

  pause() {
    this.stopWatching();
    if (this.segmentStart) this.store.elapsedBefore += Date.now() - this.segmentStart;
    this.segmentStart = null;
    void this.persist();
    void this.upload();
    this.emit({ state: 'paused' });
  }

  /** Stop recording and send everything that's left. */
  async finish(): Promise<boolean> {
    this.pause();
    const ok = await this.upload(true);
    if (ok && !this.store.pending.length) {
      await del(this.key);
      this.store = { pending: [], uploaded: this.store.uploaded, kept: this.store.kept, distance: this.store.distance, startedAt: null, elapsedBefore: 0, last: null };
      this.emit({ state: 'idle' });
    }
    return ok;
  }

  destroy() {
    this.stopWatching();
    this.fns.clear();
  }

  // ---------- internals ----------

  private stopWatching() {
    if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    if (this.timer != null) clearInterval(this.timer);
    if (this.tick != null) clearInterval(this.tick);
    this.timer = this.tick = null;
    document.removeEventListener('visibilitychange', this.onVisible);
    void this.lock?.release().catch(() => {});
    this.lock = null;
    this.stats.wakeLock = false;
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible' && this.watch != null && !this.lock) void this.acquireLock();
    if (document.visibilityState === 'hidden') void this.persist();
  };

  private async acquireLock() {
    try {
      if (!('wakeLock' in navigator)) return;
      this.lock = await navigator.wakeLock.request('screen');
      this.lock.addEventListener('release', () => {
        this.lock = null;
        this.emit({ wakeLock: false });
      });
      this.emit({ wakeLock: true });
    } catch {
      this.emit({ wakeLock: false });
    }
  }

  private onFix = (pos: GeolocationPosition) => {
    const c = pos.coords;
    const p: RawPoint = {
      t: pos.timestamp || Date.now(),
      lat: c.latitude,
      lon: c.longitude,
      ele: c.altitude ?? null,
      acc: c.accuracy ?? null,
    };
    const fix = { lat: p.lat, lon: p.lon, acc: p.acc ?? null, t: p.t };
    if (this.stats.state === 'starting') this.emit({ state: 'recording' });
    if (this.stats.error) this.emit({ error: null });
    if (p.acc != null && p.acc > MAX_ACC) return this.emit({ lastFix: fix });
    const last = this.store.last;
    let keep = !last;
    let moved = 0;
    if (last) {
      const dt = p.t - last.t;
      moved = haversine(last.lat, last.lon, p.lat, p.lon);
      keep = dt >= 900 && (moved >= Math.max(5, (p.acc ?? 10) / 2) || dt >= STILL_EVERY);
    }
    if (!keep) return this.emit({ lastFix: fix });
    if (last && moved < 400) this.store.distance += moved;
    this.store.last = p;
    this.store.pending.push(p);
    this.store.kept++;
    this.emit({ lastFix: fix });
    this.schedulePersist();
  };

  private onError = (e: GeolocationPositionError) => {
    if (e.code === e.PERMISSION_DENIED) {
      this.pause();
      this.emit({ state: 'idle', error: 'Location is blocked for this site. Allow location for this page in your browser settings, then tap Record again.' });
    } else if (e.code === e.POSITION_UNAVAILABLE) {
      this.emit({ error: 'Your phone can’t find a GPS signal right now. Keep the tab open; recording resumes when it does.' });
    }
  };

  private persistTimer: number | null = null;
  private schedulePersist() {
    if (this.persistTimer != null) return;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      void this.persist();
    }, 2000);
  }

  private persist() {
    this.saving = set(this.key, this.store).catch(() => {});
    return this.saving;
  }

  /** One upload at a time; anyone who asks meanwhile waits for it, then for one more pass. */
  private async upload(force = false): Promise<boolean> {
    while (this.inflight) await this.inflight;
    if (!this.store.pending.length) return true;
    if (!force && !navigator.onLine) return false;
    this.inflight = this.sendPending();
    try {
      return await this.inflight;
    } finally {
      this.inflight = null;
    }
  }

  private async sendPending(): Promise<boolean> {
    try {
      while (this.store.pending.length) {
        const batch = this.store.pending.slice(0, 2000);
        await api.uploadPoints(this.rideId, this.riderId, this.token, batch);
        this.store.pending = this.store.pending.slice(batch.length);
        this.store.uploaded += batch.length;
        await this.persist();
      }
      this.emit({ lastUpload: Date.now(), uploadError: null });
      return true;
    } catch (e) {
      this.emit({ uploadError: navigator.onLine ? (e as Error).message : 'No signal. Points are saved on this phone and will upload when you’re back online.' });
      return false;
    }
  }

  private emit(patch: Partial<RecStats>) {
    const s = this.store;
    const live = this.segmentStart ? Date.now() - this.segmentStart : 0;
    this.stats = {
      ...this.stats,
      ...patch,
      kept: s.kept,
      uploaded: s.uploaded,
      pending: s.pending.length,
      distance: s.distance,
      startedAt: s.startedAt,
      elapsed: s.elapsedBefore + live,
    };
    for (const fn of this.fns) fn();
  }
}
