import { useEffect, useRef, useState } from 'react';
import { fmtDistance, type Replay } from '@convoy/core';
import type { Snapshot } from './engine';

const GAP_PX = 92;
const BREAK_M = 1200;

interface Placed {
  id: string;
  color: string;
  initials: string;
  name: string;
  x: number;
  role: 'lead' | 'sweep' | null;
  stopped: boolean;
}

/**
 * The group as a line of riders along the road: sweep on the left, leader on
 * the right. A split shows as a break in the road with the gap written in it.
 */
export function Convoy({ snap, replay, focus }: { snap: Snapshot | null; replay: Replay; focus: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = replay.riders.length;
  let caption = '';
  let placed: Placed[] = [];
  let gaps: { x: number; m: number }[] = [];

  if (snap) {
    const on = snap.riders.filter((r) => r.present && !Number.isNaN(r.s)).sort((a, b) => a.s - b.s);
    if (!snap.assembled || on.length < 2) {
      const out = snap.riders.filter((r) => r.started).length;
      caption = !snap.assembled ? (out === 0 ? 'Nobody has set off yet' : `${out} of ${n} riders on the way to the meetup`) : `${snap.present} of ${n} riders on the road`;
    } else {
      // Split into clusters wherever the road gap is long, then lay them out.
      const clusters: (typeof on)[] = [[on[0]]];
      for (let i = 1; i < on.length; i++) {
        if (on[i].s - on[i - 1].s > BREAK_M) {
          gaps.push({ x: 0, m: on[i].s - on[i - 1].s });
          clusters.push([]);
        }
        clusters[clusters.length - 1].push(on[i]);
      }
      const pad = 14;
      const usable = Math.max(40, w - pad * 2 - gaps.length * GAP_PX);
      const extents = clusters.map((c) => Math.max(60, c[c.length - 1].s - c[0].s));
      const total = extents.reduce((a, b) => a + b, 0);
      let x = pad;
      clusters.forEach((c, ci) => {
        const cw = (extents[ci] / total) * usable;
        const span = c[c.length - 1].s - c[0].s;
        for (const r of c) {
          const rr = replay.riders[r.idx];
          const off = span > 0 ? ((r.s - c[0].s) / span) * cw : cw / 2;
          placed.push({ id: r.id, color: rr.color, initials: rr.initials, name: rr.name, x: x + off, role: r.role, stopped: !r.moving });
        }
        x += cw;
        if (ci < gaps.length) {
          gaps[ci].x = x + GAP_PX / 2;
          x += GAP_PX;
        }
      });
      const spread = on[on.length - 1].s - on[0].s;
      caption = gaps.length ? `Split into ${clusters.length} groups` : `Spread over ${fmtDistance(spread)}`;
    }
  }

  return (
    <div className="min-w-0">
      <div ref={ref} className="relative h-7" aria-hidden="true">
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-kerb" />
        {gaps.map((g, i) => (
          <div key={i} className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1" style={{ left: g.x }}>
            <span className="h-3 w-px rotate-[20deg] bg-signal" />
            <span className="rounded-[3px] bg-signal/15 px-1 text-[10px] leading-4 font-bold text-signal tnum">{fmtDistance(g.m)}</span>
            <span className="h-3 w-px rotate-[20deg] bg-signal" />
          </div>
        ))}
        {placed.map((p) => (
          <span
            key={p.id}
            title={p.name}
            className="absolute top-1/2 grid h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-shoulder text-[7px] font-bold text-[#0d1216] transition-[left] duration-200 ease-linear"
            style={{
              left: p.x,
              background: p.color,
              zIndex: p.role === 'lead' ? 3 : p.id === focus ? 4 : 1,
              boxShadow: p.id === focus ? '0 0 0 2px #EEEBE3' : p.role === 'lead' ? '0 0 0 2px #F4C20D' : undefined,
              opacity: p.stopped ? 0.75 : 1,
            }}
          >
            {p.initials}
          </span>
        ))}
      </div>
      <p className="mt-0.5 truncate text-xs text-fog tnum">{caption || '\u00a0'}</p>
    </div>
  );
}
