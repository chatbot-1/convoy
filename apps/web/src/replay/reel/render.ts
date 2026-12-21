import maplibregl from 'maplibre-gl';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { fmtClock, fmtDate, fmtDuration, fmtKm, type Replay, type ReplayEvent } from '@convoy/core';
import { iconMarkup, type IconName } from '../../components/Icon';
import { styleOrFallback } from '../ReplayMap';
import { ReplayEngine, type Head } from '../engine';
import { AWARD_ICON, EVENT_ICON, eventIcon } from '../eventMeta';

export interface ReelOptions {
  seconds: number;
  camera: 'follow' | 'cinematic';
  photos: boolean;
  awards: boolean;
}

export interface ReelProgress {
  frame: number;
  frames: number;
  phase: 'preparing' | 'rendering' | 'finishing';
}

const W = 1080;
const H = 1920;
const FPS = 30;
const CSS_W = W / 2;
const CSS_H = H / 2;

const C = {
  tarmac: '#11171C',
  shoulder: '#161E24',
  lane: '#1C262E',
  kerb: '#26313A',
  fog: '#8695A1',
  mist: '#B6C0C8',
  stone: '#EEEBE3',
  yellow: '#F4C20D',
  signal: '#FF6A55',
  go: '#34D9A9',
  ink: '#191405',
};
const DISPLAY = '"Big Shoulders Display Variable", "Arial Narrow", sans-serif';
const SANS = '"Instrument Sans Variable", system-ui, sans-serif';

export function reelSupported(): boolean {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window;
}

async function pickCodec(): Promise<VideoEncoderConfig> {
  const base = { width: W, height: H, bitrate: 9_000_000, framerate: FPS, latencyMode: 'quality' as const, avc: { format: 'avc' as const } };
  for (const codec of ['avc1.640033', 'avc1.640032', 'avc1.640028', 'avc1.4d0033', 'avc1.4d0028', 'avc1.42003e', 'avc1.42002a']) {
    const cfg = { ...base, codec };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return cfg;
    } catch {
      /* try the next */
    }
  }
  throw new Error('This browser can’t encode H.264 video. Try Chrome, Edge or Safari 17 or later.');
}

// ---------- timing ----------

interface Plan {
  frames: number;
  intro: number;
  body: number;
  awards: number;
  end: number;
  rideT: Float64Array;
  eventFrames: { e: ReplayEvent; f: number }[];
}

function plan(replay: Replay, opts: ReelOptions): Plan {
  const total = Math.round(opts.seconds * FPS);
  const intro = Math.round(2.2 * FPS);
  const end = Math.round(2.6 * FPS);
  const awards = opts.awards && replay.awards.length ? Math.round(Math.min(5, 1.6 + replay.awards.length * 0.55) * FPS) : 0;
  const body = Math.max(FPS * 6, total - intro - end - awards);

  // Spend reel time where the group moves; fly over waits and stops.
  const g = replay.group;
  const n = g.t.length;
  const raw = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const t = g.t[k];
    const pre = t < replay.ride.assembledAt;
    const mv = g.moving[k];
    raw[k] = pre ? (mv > 0 ? 0.32 : 0.06) : mv === 0 ? 0.06 : mv < 2 ? 0.4 : 1;
  }
  const R = 8;
  const w = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    let c = 0;
    for (let j = Math.max(0, k - R); j <= Math.min(n - 1, k + R); j++) {
      s += raw[j];
      c++;
    }
    w[k] = s / c;
  }
  const cum = new Float64Array(n);
  for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + (w[k] + w[k - 1]) / 2;
  const totalW = cum[n - 1] || 1;
  const rideT = new Float64Array(body);
  let k = 0;
  for (let f = 0; f < body; f++) {
    const target = (f / (body - 1)) * totalW;
    while (k < n - 2 && cum[k + 1] < target) k++;
    const span = cum[k + 1] - cum[k] || 1;
    const a = Math.max(0, Math.min(1, (target - cum[k]) / span));
    rideT[f] = g.t[k] + a * (g.t[k + 1] - g.t[k]);
  }
  const keep = new Set(['assembled', 'stop', 'split', 'regroup', 'climb', 'lead', 'finish', ...(opts.photos ? ['photo'] : [])]);
  const eventFrames: { e: ReplayEvent; f: number }[] = [];
  let leads = 0;
  for (const e of replay.events) {
    if (!keep.has(e.type)) continue;
    if (e.type === 'stop' && (e.riderIds?.length ?? 0) < Math.max(2, replay.riders.length * 0.6) && !/stopped/i.test(e.title)) continue;
    if (e.type === 'lead' && ++leads > 3) continue;
    let f = rideT.findIndex((t) => t >= e.t);
    if (f < 0) f = body - 1;
    eventFrames.push({ e, f: intro + f });
  }
  return { frames: intro + body + awards + end, intro, body, awards, end, rideT, eventFrames };
}

// ---------- drawing helpers ----------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('A picture for the reel didn’t load. Check the server is running, then try again.'));
    img.src = src;
  });
}

const iconCache = new Map<string, Promise<HTMLImageElement>>();
function iconImage(name: IconName, color: string, px: number, stroke = 1.6): Promise<HTMLImageElement> {
  const key = `${name}|${color}|${px}|${stroke}`;
  let p = iconCache.get(key);
  if (!p) {
    const svg = iconMarkup(name, px, stroke, true).replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" style="color:${color}" `);
    p = loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
    iconCache.set(key, p);
  }
  return p;
}

const ease = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    } else line = test;
  }
  const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const rest = words.slice(used).join(' ');
  if (rest) {
    let l = rest;
    while (ctx.measureText(l).width > maxW && l.length > 3) l = l.slice(0, -2).trimEnd() + '…';
    lines.push(l);
  }
  return lines.slice(0, maxLines);
}

function milestone(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, place: string, value: string) {
  const h = w * 1.42;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [w / 2, w / 2, 8, 8]);
  ctx.fillStyle = '#F2EFE7';
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [w / 2, w / 2, 8, 8]);
  ctx.clip();
  ctx.fillStyle = C.yellow;
  ctx.fillRect(x, y, w, w * 0.46);
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  ctx.fillRect(x + w - 14, y, 14, h);
  ctx.restore();
  ctx.fillStyle = '#111';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${Math.round(w * 0.15)}px ${DISPLAY}`;
  ctx.letterSpacing = `${Math.round(w * 0.01)}px`;
  ctx.fillText(place.toUpperCase(), x + w / 2, y + w * 0.46 - 10);
  ctx.letterSpacing = '0px';
  ctx.font = `800 ${Math.round(w * 0.44)}px ${DISPLAY}`;
  ctx.fillText(value, x + w / 2, y + w * 0.46 + w * 0.5);
  ctx.font = `700 ${Math.round(w * 0.16)}px ${DISPLAY}`;
  ctx.fillText('km', x + w / 2, y + w * 0.46 + w * 0.72);
}

function mark(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 32;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(s, s);
  ctx.fillStyle = C.stone;
  ctx.fill(new Path2D('M7 14a9 9 0 0 1 18 0v14H7z'));
  ctx.fillStyle = C.yellow;
  ctx.fill(new Path2D('M7 14a9 9 0 0 1 18 0v1.5H7z'));
  ctx.fillStyle = C.tarmac;
  ctx.beginPath();
  ctx.roundRect(11, 20, 10, 2.6, 1.3);
  ctx.fill();
  ctx.restore();
}

// ---------- the renderer ----------

export async function renderReel(
  replay: Replay,
  opts: ReelOptions,
  { onProgress, signal, preview }: { onProgress: (p: ReelProgress) => void; signal: AbortSignal; preview?: HTMLCanvasElement | null },
): Promise<Blob> {
  if (!reelSupported()) throw new Error('This browser can’t make videos yet. Try a recent Chrome, Edge or Safari.');
  onProgress({ frame: 0, frames: 1, phase: 'preparing' });
  const config = await pickCodec();
  const P = plan(replay, opts);
  const r = replay.ride;
  const tz = r.timezone;

  await Promise.all([
    document.fonts.load(`800 76px ${DISPLAY}`),
    document.fonts.load(`600 30px ${SANS}`),
    document.fonts.load(`700 30px ${SANS}`),
  ]).catch(() => {});

  const photoImgs = new Map<string, HTMLImageElement>();
  if (opts.photos) {
    await Promise.all(
      replay.photos.map((p) =>
        loadImage(p.url)
          .then((img) => photoImgs.set(p.id, img))
          .catch(() => {}),
      ),
    );
  }
  const crown = await iconImage('crown', C.yellow, 30, 1.9);
  const helmet = await iconImage('helmet', C.mist, 28, 1.9);
  const evIcons = new Map<string, HTMLImageElement>();
  for (const name of new Set<IconName>([...Object.values(EVENT_ICON), 'clock'])) {
    for (const col of [C.stone, C.signal, C.go]) evIcons.set(`${name}|${col}`, await iconImage(name, col, 40, 1.7));
  }
  const awardIcons = new Map<string, HTMLImageElement>();
  for (const a of replay.awards) {
    const rider = replay.riders.find((x) => x.id === a.riderId);
    if (rider) awardIcons.set(a.id, await iconImage(AWARD_ICON[a.icon], rider.color, 54, 1.6));
  }
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  // A hidden map, drawn at 2× for a 1080 × 1920 frame.
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-${CSS_W * 3}px;top:0;width:${CSS_W}px;height:${CSS_H}px;pointer-events:none;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  const { style } = await styleOrFallback();
  const [bw, bs, be, bn] = replay.bbox;
  const map = new maplibregl.Map({
    container: host,
    style,
    pixelRatio: 2,
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    bounds: [
      [bw, bs],
      [be, bn],
    ],
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
  });
  let engine: ReplayEngine | null = null;
  let encoder: VideoEncoder | null = null;
  try {
    await new Promise<void>((res, rej) => {
      map.once('load', () => res());
      map.once('error', (e) => (map.loaded() ? null : rej(e.error)));
      signal.addEventListener('abort', () => rej(new DOMException('Cancelled', 'AbortError')), { once: true });
    });
    engine = new ReplayEngine(map, replay, {
      dom: false,
      manual: true,
      mode: opts.camera,
      startAt: P.rideT[0],
      padding: { top: 300, bottom: 620, left: 80, right: 80 },
    });

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
    let encErr: Error | null = null;
    encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => (encErr = e as Error),
    });
    encoder.configure(config);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const pctx = preview?.getContext('2d') ?? null;

    const mapCanvas = map.getCanvas();
    const settle = () =>
      new Promise<void>((res) => {
        const to = setTimeout(res, 4000);
        map.once('idle', () => {
          clearTimeout(to);
          res();
        });
        map.triggerRepaint();
      });

    // Profile for the progress line.
    const prof = profile(replay);
    const bodyEnd = P.intro + P.body;
    let lastRideT = P.rideT[0];

    for (let f = 0; f < P.frames; f++) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (encErr) throw encErr;
      const inBody = f >= P.intro && f < bodyEnd;
      const bf = Math.max(0, Math.min(P.body - 1, f - P.intro));
      const rideT = f < P.intro ? P.rideT[0] : P.rideT[bf];
      const needsMap = f < bodyEnd + P.awards;
      if (needsMap && (f === 0 || inBody || f === bodyEnd)) {
        engine.renderAt(rideT, 1 / FPS);
        await settle();
        lastRideT = rideT;
      }

      // Map
      if (needsMap) ctx.drawImage(mapCanvas, 0, 0, W, H);
      else {
        ctx.fillStyle = C.tarmac;
        ctx.fillRect(0, 0, W, H);
      }

      if (f < bodyEnd) {
        drawScrims(ctx);
        drawHeads(ctx, engine.heads(), crown, helmet);
        drawTitle(ctx, replay, f < P.intro ? 1 : 1);
        if (f < P.intro + 12) drawRoster(ctx, replay, 1 - clamp01((f - P.intro + 12) / 12), ease(f / 14));
        drawClock(ctx, replay, lastRideT);
        const snap = engine.snapshot;
        const rem = snap.remaining;
        const done = lastRideT >= r.duration - 1 || (rem >= 0 && rem < 50);
        const val = done ? '0' : rem < 0 ? '–' : rem < 10_000 ? (rem / 1000).toFixed(1) : String(Math.round(rem / 1000));
        const place = (r.endLabel ?? 'Finish').slice(0, 9);
        milestone(ctx, W - 64 - 190, H - 380, 190, place, val);
        drawProfile(ctx, prof, lastRideT / r.duration);
        drawEvents(ctx, replay, P, f, evIcons, photoImgs);
        ctx.font = `500 18px ${SANS}`;
        ctx.fillStyle = 'rgba(238,235,227,0.45)';
        ctx.textAlign = 'right';
        ctx.fillText('© OpenStreetMap contributors, OpenFreeMap', W - 40, H - 28);
      } else if (f < bodyEnd + P.awards) {
        drawAwards(ctx, replay, (f - bodyEnd) / FPS, awardIcons);
      } else {
        drawEndCard(ctx, replay, (f - bodyEnd - P.awards) / FPS);
      }

      const frame = new VideoFrame(canvas, { timestamp: Math.round((f * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 6) await new Promise((res) => setTimeout(res, 4));
      if (pctx && f % 3 === 0) pctx.drawImage(canvas, 0, 0, preview!.width, preview!.height);
      onProgress({ frame: f + 1, frames: P.frames, phase: 'rendering' });
    }
    onProgress({ frame: P.frames, frames: P.frames, phase: 'finishing' });
    await encoder.flush();
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    try {
      if (encoder && encoder.state !== 'closed') encoder.close();
    } catch {
      /* already closed */
    }
    engine?.destroy();
    map.remove();
    host.remove();
  }
}

// ---------- layers of a frame ----------

function drawScrims(ctx: CanvasRenderingContext2D) {
  let g = ctx.createLinearGradient(0, 0, 0, 520);
  g.addColorStop(0, 'rgba(11,16,20,0.92)');
  g.addColorStop(0.55, 'rgba(11,16,20,0.55)');
  g.addColorStop(1, 'rgba(11,16,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 520);
  g = ctx.createLinearGradient(0, H - 700, 0, H);
  g.addColorStop(0, 'rgba(11,16,20,0)');
  g.addColorStop(0.5, 'rgba(11,16,20,0.7)');
  g.addColorStop(1, 'rgba(11,16,20,0.96)');
  ctx.fillStyle = g;
  ctx.fillRect(0, H - 700, W, 700);
}

function drawHeads(ctx: CanvasRenderingContext2D, heads: Head[], crown: HTMLImageElement, helmet: HTMLImageElement) {
  const order = [...heads].sort((a, b) => (a.role === 'lead' ? 1 : 0) - (b.role === 'lead' ? 1 : 0));
  const boxes: [number, number, number, number][] = [];
  for (const h of [...order].reverse()) {
    const x = h.x * 2,
      y = h.y * 2;
    ctx.font = `600 24px ${SANS}`;
    const tw = ctx.measureText(h.name).width + (h.role ? 40 : 24);
    const box: [number, number, number, number] = [x - 26, y - 26, x + 34 + tw, y + 26];
    const clash = boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    boxes.push(clash ? [x - 26, y - 26, x + 26, y + 26] : box);
    (h as Head & { tag?: boolean }).tag = !clash;
  }
  for (const h of order) {
    const x = h.x * 2,
      y = h.y * 2;
    if ((h as Head & { tag?: boolean }).tag) {
      ctx.font = `600 24px ${SANS}`;
      const tw = ctx.measureText(h.name).width;
      const pad = h.role ? 40 : 16;
      ctx.fillStyle = 'rgba(14,19,23,0.86)';
      ctx.beginPath();
      ctx.roundRect(x + 32, y - 22, tw + pad + 16, 44, 22);
      ctx.fill();
      if (h.role) ctx.drawImage(h.role === 'lead' ? crown : helmet, x + 42, y - 15, 28, 28);
      ctx.fillStyle = C.stone;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(h.name, x + 32 + pad, y + 1);
    }
    ctx.beginPath();
    ctx.arc(x, y, 30, 0, Math.PI * 2);
    ctx.fillStyle = h.color + '66';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 25, 0, Math.PI * 2);
    ctx.fillStyle = '#0d1216';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 21, 0, Math.PI * 2);
    ctx.fillStyle = h.color;
    ctx.fill();
    ctx.fillStyle = '#0d1216';
    ctx.font = `700 17px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(h.initials, x, y + 1);
  }
  ctx.textBaseline = 'alphabetic';
}

function drawTitle(ctx: CanvasRenderingContext2D, replay: Replay, alpha: number) {
  const r = replay.ride;
  ctx.save();
  ctx.globalAlpha = alpha;
  mark(ctx, 92, 112, 64);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.stone;
  ctx.font = `800 78px ${DISPLAY}`;
  const lines = wrap(ctx, r.name, W - 220, 2);
  lines.forEach((l, i) => ctx.fillText(l, 140, 138 + i * 74));
  const y = 138 + (lines.length - 1) * 74 + 52;
  ctx.font = `600 30px ${SANS}`;
  ctx.fillStyle = C.mist;
  const route = r.startLabel && r.endLabel ? `${r.startLabel} to ${r.endLabel}` : (r.endLabel ?? '');
  ctx.fillText([route, fmtDate(r.startTime, r.timezone)].filter(Boolean).join(', '), 142, y);
  ctx.restore();
}

function drawRoster(ctx: CanvasRenderingContext2D, replay: Replay, alpha: number, enter: number) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = alpha * enter;
  let x = 142;
  let y = 330 + (1 - enter) * 20;
  ctx.font = `600 28px ${SANS}`;
  for (const rd of replay.riders) {
    const tw = ctx.measureText(rd.name).width;
    if (x + tw + 60 > W - 60) {
      x = 142;
      y += 56;
    }
    ctx.beginPath();
    ctx.arc(x + 12, y - 9, 12, 0, Math.PI * 2);
    ctx.fillStyle = rd.color;
    ctx.fill();
    ctx.fillStyle = C.stone;
    ctx.textAlign = 'left';
    ctx.fillText(rd.name, x + 34, y);
    x += tw + 72;
  }
  ctx.restore();
}

function drawClock(ctx: CanvasRenderingContext2D, replay: Replay, t: number) {
  const txt = fmtClock(replay.ride.startTime + t * 1000, replay.ride.timezone);
  const m = txt.match(/^(.*?)(am|pm)$/i);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.stone;
  ctx.font = `800 168px ${DISPLAY}`;
  const main = m ? m[1] : txt;
  ctx.fillText(main, 64, H - 210);
  const w = ctx.measureText(main).width;
  ctx.font = `700 60px ${DISPLAY}`;
  ctx.fillStyle = C.fog;
  ctx.fillText(m ? m[2] : '', 64 + w + 12, H - 210);
}

interface Prof {
  xs: number[];
  ys: number[];
}
function profile(replay: Replay): Prof {
  const g = replay.group;
  const ele = g.ele.map((v) => (Number.isFinite(v) && v > -500 ? v : NaN));
  let last = ele.find((v) => !Number.isNaN(v)) ?? 0;
  for (let i = 0; i < ele.length; i++) {
    if (Number.isNaN(ele[i])) ele[i] = last;
    else last = ele[i];
  }
  const lo = Math.min(...ele);
  const hi = Math.max(...ele, lo + 50);
  const step = Math.max(1, Math.floor(ele.length / 400));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < ele.length; i += step) {
    xs.push(g.t[i] / replay.ride.duration);
    ys.push(1 - (ele[i] - lo) / (hi - lo));
  }
  return { xs, ys };
}

function drawProfile(ctx: CanvasRenderingContext2D, p: Prof, at: number) {
  const x0 = 64,
    x1 = W - 64,
    y0 = H - 140,
    h = 60;
  const path = new Path2D();
  p.xs.forEach((x, i) => {
    const px = x0 + x * (x1 - x0);
    const py = y0 + p.ys[i] * h;
    if (i === 0) path.moveTo(px, py);
    else path.lineTo(px, py);
  });
  const area = new Path2D(path);
  area.lineTo(x1, y0 + h);
  area.lineTo(x0, y0 + h);
  area.closePath();
  ctx.fillStyle = 'rgba(238,235,227,0.07)';
  ctx.fill(area);
  ctx.strokeStyle = 'rgba(134,149,161,0.55)';
  ctx.lineWidth = 3;
  ctx.stroke(path);
  const hx = x0 + at * (x1 - x0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0 - 20, hx - x0, h + 40);
  ctx.clip();
  ctx.fillStyle = 'rgba(238,235,227,0.18)';
  ctx.fill(area);
  ctx.strokeStyle = C.stone;
  ctx.stroke(path);
  ctx.restore();
  ctx.fillStyle = C.yellow;
  ctx.fillRect(hx - 2, y0 - 16, 4, h + 20);
}

function drawEvents(ctx: CanvasRenderingContext2D, replay: Replay, P: Plan, f: number, icons: Map<string, HTMLImageElement>, photos: Map<string, HTMLImageElement>) {
  const HOLD = Math.round(2.8 * FPS);
  const FADE = 7;
  // Newest caption and newest photo still on screen.
  let cap: { e: ReplayEvent; f: number } | null = null;
  let pic: { e: ReplayEvent; f: number } | null = null;
  for (const ef of P.eventFrames) {
    if (ef.f > f || f - ef.f > HOLD) continue;
    if (ef.e.type === 'photo') pic = ef;
    else cap = ef;
  }
  if (pic && pic.e.photoId) {
    const img = photos.get(pic.e.photoId);
    const ph = replay.photos.find((p) => p.id === pic!.e.photoId);
    if (img && ph) {
      const age = f - pic.f;
      const a = Math.min(clamp01(age / FADE), clamp01((HOLD - age) / FADE));
      const s = 0.92 + 0.08 * ease(age / 10);
      const cw = 720;
      const ih = Math.round((cw - 28) * (img.naturalHeight / img.naturalWidth));
      const ch = ih + 28 + (ph.caption ? 76 : 0);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(W / 2, 560 + ch / 2);
      ctx.rotate(-0.025);
      ctx.scale(s, s);
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 50;
      ctx.shadowOffsetY = 20;
      ctx.fillStyle = '#F2EFE7';
      ctx.beginPath();
      ctx.roundRect(-cw / 2, -ch / 2, cw, ch, 10);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.drawImage(img, -cw / 2 + 14, -ch / 2 + 14, cw - 28, ih);
      if (ph.caption) {
        ctx.fillStyle = '#1b1f22';
        ctx.font = `600 30px ${SANS}`;
        ctx.textAlign = 'left';
        const line = wrap(ctx, ph.caption, cw - 60, 1)[0];
        ctx.fillText(line, -cw / 2 + 26, ch / 2 - 30);
      }
      ctx.restore();
    }
  }
  if (cap) {
    const e = cap.e;
    const age = f - cap.f;
    const a = Math.min(clamp01(age / FADE), clamp01((HOLD - age) / FADE));
    const tone = e.type === 'split' ? C.signal : e.type === 'regroup' || e.type === 'assembled' ? C.go : C.stone;
    const icon = icons.get(`${eventIcon(e, replay.riders.length)}|${tone}`);
    const x = 64,
      y = H - 640 + (1 - ease(age / FADE)) * 24,
      w = W - 128;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = `700 44px ${SANS}`;
    const title = wrap(ctx, e.title, w - 160, 1)[0];
    ctx.font = `500 30px ${SANS}`;
    const detail = e.detail ? wrap(ctx, e.detail, w - 160, 2) : [];
    const h = 64 + 44 + detail.length * 40 + 8;
    ctx.fillStyle = 'rgba(22,30,36,0.94)';
    ctx.strokeStyle = tone === C.stone ? 'rgba(255,255,255,0.10)' : tone + '77';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 20);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 64, y + 66, 36, 0, Math.PI * 2);
    ctx.fillStyle = tone === C.stone ? C.lane : tone + '26';
    ctx.fill();
    if (icon) ctx.drawImage(icon, x + 44, y + 46, 40, 40);
    ctx.textAlign = 'left';
    ctx.fillStyle = C.stone;
    ctx.font = `700 44px ${SANS}`;
    ctx.fillText(title, x + 128, y + 80);
    ctx.font = `500 30px ${SANS}`;
    ctx.fillStyle = C.mist;
    detail.forEach((d, i) => ctx.fillText(d, x + 128, y + 126 + i * 40));
    ctx.restore();
  }
}

function drawAwards(ctx: CanvasRenderingContext2D, replay: Replay, sec: number, icons: Map<string, HTMLImageElement>) {
  ctx.fillStyle = `rgba(11,16,20,${0.55 + 0.33 * ease(sec / 0.5)})`;
  ctx.fillRect(0, 0, W, H);
  const a0 = ease(sec / 0.4);
  ctx.save();
  ctx.globalAlpha = a0;
  ctx.textAlign = 'left';
  ctx.fillStyle = C.stone;
  ctx.font = `800 110px ${DISPLAY}`;
  ctx.fillText('The awards', 72, 330);
  ctx.font = `500 32px ${SANS}`;
  ctx.fillStyle = C.fog;
  ctx.fillText('Nobody gets a prize for speed.', 76, 390);
  ctx.restore();
  const awards = replay.awards.slice(0, 7);
  const rowH = Math.min(178, 1260 / Math.max(1, awards.length));
  awards.forEach((a, i) => {
    const rider = replay.riders.find((x) => x.id === a.riderId);
    if (!rider) return;
    const t = ease((sec - 0.35 - i * 0.16) / 0.45);
    if (t <= 0) return;
    const y = 470 + i * rowH + (1 - t) * 30;
    ctx.save();
    ctx.globalAlpha = t;
    ctx.beginPath();
    ctx.arc(126, y + 56, 50, 0, Math.PI * 2);
    ctx.fillStyle = rider.color + '29';
    ctx.fill();
    const ic = icons.get(a.id);
    if (ic) ctx.drawImage(ic, 99, y + 29, 54, 54);
    ctx.textAlign = 'left';
    ctx.fillStyle = C.stone;
    ctx.font = `800 58px ${DISPLAY}`;
    ctx.fillText(a.title, 210, y + 50);
    ctx.font = `700 34px ${SANS}`;
    ctx.fillStyle = rider.color;
    ctx.fillText(rider.name, 212, y + 100);
    const nw = ctx.measureText(rider.name).width;
    ctx.font = `500 30px ${SANS}`;
    ctx.fillStyle = C.mist;
    ctx.fillText(a.value, 212 + nw + 20, y + 100);
    ctx.restore();
  });
}

function drawEndCard(ctx: CanvasRenderingContext2D, replay: Replay, sec: number) {
  const r = replay.ride;
  ctx.fillStyle = C.tarmac;
  ctx.fillRect(0, 0, W, H);
  const a = ease(sec / 0.5);
  ctx.save();
  ctx.globalAlpha = a;
  mark(ctx, W / 2, 760, 200);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.stone;
  ctx.font = `800 150px ${DISPLAY}`;
  ctx.fillText('convoy', W / 2, 1010);
  ctx.font = `600 36px ${SANS}`;
  ctx.fillStyle = C.mist;
  ctx.fillText(`${replay.riders.length} riders, ${fmtKm(r.distance)}, ${fmtDuration(r.duration)} out`, W / 2, 1250);
  ctx.font = `500 30px ${SANS}`;
  ctx.fillStyle = C.fog;
  ctx.fillText(r.name, W / 2, 1306);
  ctx.restore();
}
