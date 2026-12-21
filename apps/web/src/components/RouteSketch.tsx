import type { RideSketch } from '@convoy/core';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { iconMarkup } from './Icon';
import { cx } from './ui';

function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setBox((b) => (Math.abs(b.w - width) < 0.5 && Math.abs(b.h - height) < 0.5 ? b : { w: width, h: height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, box] as const;
}

/**
 * A ride's route, drawn as its signature: one strand per rider, in their
 * colours, nested like the ribbon on the replay map. Stops sit on the line.
 */
export function RouteSketch({
  sketch,
  colors,
  className,
  pad = 18,
  strand = 2,
  marks = true,
  draw = false,
  drawMs = 1800,
  label,
}: {
  sketch: RideSketch;
  colors: string[];
  className?: string;
  /** Space kept clear around the route, in px. */
  pad?: number;
  /** Width of each rider's strand, in px. */
  strand?: number;
  marks?: boolean;
  /** Draw the line on, once, when it first appears. */
  draw?: boolean;
  drawMs?: number;
  label?: string;
}) {
  const [ref, box] = useBox<HTMLDivElement>();
  const strands = (colors.length ? colors : ['#EEEBE3']).slice(0, 8);
  const gap = strand * 1.35;
  const ribbon = strands.length * gap;

  const layout = useMemo(() => {
    if (!box.w || !box.h) return null;
    const k = Math.min((box.w - pad * 2) / sketch.w, (box.h - pad * 2) / sketch.h);
    if (!(k > 0)) return null;
    const ox = (box.w - sketch.w * k) / 2;
    const oy = (box.h - sketch.h * k) / 2;
    let pts: [number, number][] = [];
    for (let i = 0; i < sketch.path.length; i += 2) pts.push([ox + sketch.path[i] * k, oy + sketch.path[i + 1] * k]);
    // Wiggles narrower than the ribbon can't be drawn with it: drop them, then round the corners.
    pts = chaikin(chaikin(rdp(pts, Math.max(1.2, ribbon * 0.45))));
    const toD = (p: [number, number][]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    // One line per rider, side by side, like the ribbon on the replay map.
    const lanes = strands.map((_, i) => toD(offsetLine(pts, (i - (strands.length - 1) / 2) * gap)));
    const X = (x: number) => ox + x * k;
    const Y = (y: number) => oy + y * k;
    return {
      d: toD(pts),
      lanes,
      start: pts[0],
      end: pts[pts.length - 1],
      marks: sketch.marks.filter((m) => m.kind === 'stop' || m.kind === 'split').map((m) => ({ ...m, px: X(m.x), py: Y(m.y) })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.w, box.h, pad, sketch, strands.join(), gap]);

  return (
    <div ref={ref} className={cx(!/\b(absolute|fixed)\b/.test(className ?? '') && 'relative', className)} role={label ? 'img' : undefined} aria-label={label}>
      {layout && (
        <svg width={box.w} height={box.h} className="absolute inset-0 overflow-visible" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* A soft glow and a dark road casing, so the strands read on any background. */}
          <path d={layout.d} stroke={strands[0]} strokeWidth={ribbon + 16} strokeOpacity={0.08} {...drawProps(draw, drawMs, 0)} />
          <path d={layout.d} stroke="#0B1014" strokeWidth={ribbon + 5} strokeOpacity={0.92} {...drawProps(draw, drawMs, 0)} />
          {layout.lanes.map((d, i) => (
            <path key={i} d={d} stroke={strands[i]} strokeWidth={strand} {...drawProps(draw, drawMs, i * 35)} />
          ))}
          {marks && (
            <g>
              <circle cx={layout.start[0]} cy={layout.start[1]} r={5} fill="#11171C" stroke="#EEEBE3" strokeWidth={2} className={draw ? 'sketch-pop' : undefined} />
              {layout.marks.map((m, i) =>
                m.kind === 'stop' ? (
                  <g key={i} className={draw ? 'sketch-pop' : undefined} style={draw ? ({ '--pop-delay': `${Math.round(m.at * drawMs)}ms` } as React.CSSProperties) : undefined}>
                    <circle cx={m.px} cy={m.py} r={9} fill="#EEEBE3" stroke="#11171C" strokeWidth={2} />
                    <g transform={`translate(${m.px - 6} ${m.py - 6})`} color="#11171C" dangerouslySetInnerHTML={{ __html: iconMarkup('chai', 12, 2) }} />
                  </g>
                ) : (
                  <circle key={i} cx={m.px} cy={m.py} r={4} fill="#FF6A55" stroke="#11171C" strokeWidth={2} className={draw ? 'sketch-pop' : undefined} style={draw ? ({ '--pop-delay': `${Math.round(m.at * drawMs)}ms` } as React.CSSProperties) : undefined} />
                ),
              )}
              <g transform={`translate(${layout.end[0] - 9} ${layout.end[1] - 20})`} className={draw ? 'sketch-pop' : undefined} style={draw ? ({ '--pop-delay': `${drawMs}ms` } as React.CSSProperties) : undefined}>
                <path d="M2 11a7 7 0 0 1 14 0v11H2z" fill="#EEEBE3" stroke="#11171C" strokeWidth={1.5} />
                <path d="M2.75 11a6.25 6.25 0 0 1 12.5 0v1.4H2.75z" fill="#F4C20D" />
              </g>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}

function rdp(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a];
    const dx = pts[b][0] - ax, dy = pts[b][1] - ay;
    const len2 = dx * dx + dy * dy || 1;
    let max = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const f = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2));
      const d = Math.hypot(pts[i][0] - ax - f * dx, pts[i][1] - ay - f * dy);
      if (d > max) [max, idx] = [d, i];
    }
    if (max > eps) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Corner cutting: each pass replaces every corner with two points a quarter in. */
function chaikin(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    out.push([x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25], [x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A polyline shifted sideways by `d` px, with mitred corners (capped so hairpins don't spike). */
function offsetLine(pts: [number, number][], d: number): [number, number][] {
  if (!d || pts.length < 2) return pts;
  const n = pts.length;
  const out: [number, number][] = [];
  const normal = (a: [number, number], b: [number, number]): [number, number] => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  };
  for (let i = 0; i < n; i++) {
    const n0 = i > 0 ? normal(pts[i - 1], pts[i]) : null;
    const n1 = i < n - 1 ? normal(pts[i], pts[i + 1]) : null;
    let nx: number, ny: number, scale = 1;
    if (n0 && n1) {
      nx = n0[0] + n1[0];
      ny = n0[1] + n1[1];
      const len = Math.hypot(nx, ny);
      if (len < 1e-6) {
        nx = n1[0];
        ny = n1[1];
      } else {
        nx /= len;
        ny /= len;
        scale = Math.min(1.4, 1 / Math.max(0.5, nx * n1[0] + ny * n1[1]));
      }
    } else [nx, ny] = (n0 ?? n1)!;
    out.push([pts[i][0] + nx * d * scale, pts[i][1] + ny * d * scale]);
  }
  return out;
}

function drawProps(draw: boolean, ms: number, delay: number) {
  if (!draw) return {};
  return {
    pathLength: 1,
    className: 'sketch-draw',
    style: { '--draw-ms': `${ms}ms`, '--draw-delay': `${delay}ms` } as React.CSSProperties,
  };
}

/**
 * The climb, as a silhouette: elevation along the road, with the group's stops
 * marked where they happened.
 */
export function ElevationStrip({
  sketch,
  className,
  tone = 'stone',
  marks = true,
  progress,
}: {
  sketch: RideSketch;
  className?: string;
  tone?: 'stone' | 'milestone';
  marks?: boolean;
  /** 0 to 1: shade the part of the road already ridden. */
  progress?: number;
}) {
  const { area, line } = useMemo(() => {
    const p = sketch.profile;
    const lo = sketch.minEle;
    const span = Math.max(sketch.maxEle - lo, 60);
    const pts = p.map((v, i) => [(i / (p.length - 1)) * 1000, 96 - ((v - lo) / span) * 88] as const);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    return { line, area: `${line}L1000 100L0 100Z` };
  }, [sketch]);
  const id = useMemo(() => `el${Math.random().toString(36).slice(2, 8)}`, []);
  const c = tone === 'milestone' ? '#F4C20D' : '#EEEBE3';
  return (
    <div className={cx(!/\b(absolute|fixed)\b/.test(className ?? '') && 'relative', className)} aria-hidden="true">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={c} stopOpacity={0.3} />
            <stop offset="1" stopColor={c} stopOpacity={0.03} />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={c} strokeOpacity={0.75} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {progress != null && <rect x={progress * 1000} y={0} width={1000 - progress * 1000} height={100} fill="#11171C" fillOpacity={0.55} />}
      </svg>
      {marks &&
        sketch.marks
          .filter((m) => m.kind === 'stop')
          .map((m, i) => <span key={i} className="absolute bottom-0 h-full w-px bg-stone/25" style={{ left: `${m.at * 100}%` }} />)}
    </div>
  );
}

/** A placeholder road for rides with no tracks yet: start, a dashed road, the milestone. */
export function RoadToBe({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 120" className={className} aria-hidden="true" fill="none" strokeLinecap="round">
      <path d="M24 92C92 92 96 40 170 44s92 50 150 34 46-44 58-44" stroke="#26313A" strokeWidth={18} />
      <path d="M24 92C92 92 96 40 170 44s92 50 150 34 46-44 58-44" stroke="#3A4752" strokeWidth={2} strokeDasharray="10 12" />
      <circle cx={24} cy={92} r={6} fill="#11171C" stroke="#EEEBE3" strokeWidth={2.5} />
      <g transform="translate(366 8)">
        <path d="M2 13a10 10 0 0 1 20 0v15H2z" fill="#EEEBE3" />
        <path d="M2 13a10 10 0 0 1 20 0v2H2z" fill="#F4C20D" />
      </g>
    </svg>
  );
}
