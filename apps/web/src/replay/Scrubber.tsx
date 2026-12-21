import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fmtClock, fmtDistance, type Replay, type ReplayEvent } from '@convoy/core';
import type { ReplayEngine } from './engine';
import { Icon } from '../components/Icon';
import { eventIcon } from './eventMeta';

const H = 58;
const TOP = 10;

interface Band {
  a: number;
  b: number;
  kind: 'stop' | 'partial' | 'split';
  ev: ReplayEvent;
}

/**
 * The ride as a landscape: elevation over time, with stops and splits laid
 * into it. Dragging it moves the replay; the yellow line is now.
 */
export function Scrubber({ engine, replay }: { engine: ReplayEngine | null; replay: Replay }) {
  const box = useRef<HTMLDivElement>(null);
  const playedRect = useRef<SVGRectElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const headLabel = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<{ x: number; t: number; ev: ReplayEvent | null } | null>(null);
  const [valueText, setValueText] = useState('');
  const drag = useRef<{ wasPlaying: boolean } | null>(null);
  const D = replay.ride.duration;
  const tz = replay.ride.timezone;
  const clock = (t: number) => fmtClock(replay.ride.startTime + t * 1000, tz);
  const endName = replay.ride.endLabel ?? 'the finish';

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { area, line, bands, ticks, photos } = useMemo(() => {
    const g = replay.group;
    const ele = g.ele.map((v) => (Number.isFinite(v) && v > -500 ? v : NaN));
    // Fill holes with neighbours so the landscape stays continuous.
    let last = ele.find((v) => !Number.isNaN(v)) ?? 0;
    for (let i = 0; i < ele.length; i++) {
      if (Number.isNaN(ele[i])) ele[i] = last;
      else last = ele[i];
    }
    const lo = Math.min(...ele);
    const hi = Math.max(...ele, lo + 50);
    const step = Math.max(1, Math.floor(ele.length / Math.min(900, w)));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < ele.length; i += step) {
      xs.push((g.t[i] / D) * w);
      ys.push(TOP + (1 - (ele[i] - lo) / (hi - lo)) * (H - TOP - 6));
    }
    xs.push(w);
    ys.push(ys[ys.length - 1]);
    let d = `M${xs[0].toFixed(1)},${ys[0].toFixed(1)}`;
    for (let i = 1; i < xs.length; i++) d += `L${xs[i].toFixed(1)},${ys[i].toFixed(1)}`;
    const area = `${d}L${w},${H}L0,${H}Z`;

    const bands: Band[] = [];
    const n = replay.riders.length;
    for (const e of replay.events) {
      if (e.type === 'stop' && e.t1 != null) bands.push({ a: e.t, b: e.t1, kind: (e.riderIds?.length ?? 0) >= Math.max(2, n * 0.6) ? 'stop' : 'partial', ev: e });
      if (e.type === 'split') {
        const regroup = replay.events.find((x) => x.type === 'regroup' && x.t > e.t);
        bands.push({ a: e.t, b: regroup?.t ?? e.t1 ?? D, kind: 'split', ev: e });
      }
    }
    const ticks = replay.events.filter((e) => e.type !== 'photo' && e.type !== 'stop');
    return { area, line: d, bands, ticks, photos: replay.events.filter((e) => e.type === 'photo') };
  }, [replay, w, D]);

  // Move the playhead without re-rendering React.
  useEffect(() => {
    if (!engine) return;
    let lastText = 0;
    return engine.onFrame((s) => {
      const x = (s.t / D) * w;
      playedRect.current?.setAttribute('width', String(Math.max(0, x)));
      if (head.current) head.current.style.transform = `translateX(${x}px)`;
      if (headLabel.current) headLabel.current.textContent = clock(s.t);
      const now = performance.now();
      if (now - lastText > 800) {
        lastText = now;
        setValueText(`${clock(s.t)}${s.remaining >= 0 ? `, ${fmtDistance(s.remaining)} to ${endName}` : ''}`);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, w, D]);

  const tAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(D, ((clientX - r.left) / r.width) * D));
  };
  const nearEvent = (x: number) => {
    let best: ReplayEvent | null = null;
    let bd = 9;
    for (const e of replay.events) {
      if (e.type === 'start') continue;
      const d = Math.abs((e.t / D) * w - x);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!engine || e.button !== 0) return;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    drag.current = { wasPlaying: engine.getState().playing };
    engine.pause();
    const x = e.clientX - box.current!.getBoundingClientRect().left;
    const ev = nearEvent(x);
    engine.seek(ev ? Math.max(0, ev.t - 15) : tAt(e.clientX));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = box.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const t = tAt(e.clientX);
    if (drag.current && engine) engine.seek(t, { snap: false });
    setHover({ x, t, ev: drag.current ? null : nearEvent(x) });
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !engine) return;
    (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    if (drag.current.wasPlaying) engine.play();
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!engine) return;
    const t = engine.t;
    const step = e.shiftKey ? 300 : 60;
    const map: Record<string, number> = {
      ArrowRight: t + step,
      ArrowUp: t + step,
      ArrowLeft: t - step,
      ArrowDown: t - step,
      PageUp: t + 600,
      PageDown: t - 600,
      Home: 0,
      End: D,
    };
    if (e.key in map) {
      e.preventDefault();
      e.stopPropagation();
      engine.seek(map[e.key]);
    }
  };

  const X = (t: number) => (t / D) * w;
  const tickPx = (e: ReplayEvent) => X(e.t);

  return (
    <div className="relative select-none">
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label="Ride timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(D)}
        aria-valuenow={Math.round(engine?.t ?? 0)}
        aria-valuetext={valueText}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => !drag.current && setHover(null)}
        onKeyDown={onKey}
        className="relative h-[72px] cursor-ew-resize touch-none rounded-xs focus-visible:outline-offset-4"
      >
        <svg width={w} height={72} className="absolute inset-0 overflow-visible" aria-hidden="true">
          <defs>
            <clipPath id="kf-played">
              <rect ref={playedRect} x={0} y={0} width={0} height={72} />
            </clipPath>
            <pattern id="kf-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="2" height="5" fill="#FF6A55" opacity="0.55" />
            </pattern>
          </defs>
          {bands.map((b, i) =>
            b.kind === 'split' ? (
              <rect key={i} x={X(b.a)} y={H - 1} width={Math.max(2, X(b.b) - X(b.a))} height={5} fill="url(#kf-hatch)" />
            ) : (
              <rect
                key={i}
                x={X(b.a)}
                y={0}
                width={Math.max(2, X(b.b) - X(b.a))}
                height={H}
                fill="#EEEBE3"
                opacity={b.kind === 'stop' ? 0.075 : 0.035}
              />
            ),
          )}
          <path d={area} fill="#EEEBE3" opacity={0.07} />
          <path d={line} fill="none" stroke="#3A4752" strokeWidth={1.5} />
          <g clipPath="url(#kf-played)">
            <path d={area} fill="#EEEBE3" opacity={0.16} />
            <path d={line} fill="none" stroke="#B6C0C8" strokeWidth={1.75} />
          </g>
          {ticks.map((e) => (
            <line key={e.id} x1={tickPx(e)} x2={tickPx(e)} y1={H + 7} y2={H + 13} stroke={e.type === 'split' ? '#FF6A55' : '#8695A1'} strokeWidth={1.5} strokeLinecap="round" />
          ))}
          {photos.map((e) => (
            <rect key={e.id} x={tickPx(e) - 3} y={0} width={6} height={6} rx={1.2} fill="#EEEBE3" opacity={0.8} />
          ))}
        </svg>
        {bands
          .filter((b) => b.kind === 'stop' && X(b.b) - X(b.a) > 16)
          .map((b, i) => (
            <span key={i} className="pointer-events-none absolute top-2 text-fog" style={{ left: (X(b.a) + X(b.b)) / 2 - 7 }}>
              <Icon name="chai" size={14} bare strokeWidth={1.7} />
            </span>
          ))}
        <div ref={head} className="pointer-events-none absolute inset-y-0 left-0 w-0" style={{ transform: 'translateX(0px)' }}>
          <div className="absolute -top-1 bottom-[6px] left-[-1px] w-[2px] rounded-full bg-milestone shadow-[0_0_12px_rgb(244_194_13/0.6)]" />
          <div className="absolute top-[-5px] left-[-5px] h-[10px] w-[10px] rounded-full border-2 border-tarmac bg-milestone" />
          <span ref={headLabel} className="sr-only" />
        </div>
        {hover && (
          <div
            className="pointer-events-none absolute bottom-[calc(100%+8px)] z-10 max-w-64 -translate-x-1/2 rounded-xs bg-stone px-2 py-1 text-xs font-semibold whitespace-nowrap text-tarmac"
            style={{ left: Math.max(60, Math.min(w - 60, hover.ev ? X(hover.ev.t) : hover.x)) }}
          >
            {hover.ev ? (
              <span className="flex items-center gap-1.5">
                <Icon name={eventIcon(hover.ev, replay.riders.length)} size={14} bare strokeWidth={1.8} />
                <span className="tnum">{clock(hover.ev.t)}</span>
                <span className="font-medium">{hover.ev.title}</span>
              </span>
            ) : (
              <span className="tnum">{clock(hover.t)}</span>
            )}
          </div>
        )}
        {hover && !hover.ev && <div className="pointer-events-none absolute inset-y-0 w-px bg-mist/40" style={{ left: hover.x }} />}
      </div>
    </div>
  );
}
