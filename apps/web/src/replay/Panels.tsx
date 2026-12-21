import { useEffect, useMemo, useRef } from 'react';
import { fmtClock, fmtDuration, fmtKm, fmtMeters, type Replay, type ReplayEvent } from '@convoy/core';
import { Icon } from '../components/Icon';
import { Avatar, cx } from '../components/ui';
import type { EngineState, ReplayEngine, Snapshot } from './engine';
import { AWARD_ICON, eventIcon } from './eventMeta';

// ---------- Story ----------

export function Story({
  replay,
  engine,
  snap,
  onPhoto,
}: {
  replay: Replay;
  engine: ReplayEngine | null;
  snap: Snapshot | null;
  onPhoto: (id: string) => void;
}) {
  const tz = replay.ride.timezone;
  const events = useMemo(() => replay.events.filter((e) => e.type !== 'gap' || (e.value ?? 0) >= 90), [replay]);
  const photoById = useMemo(() => new Map(replay.photos.map((p) => [p.id, p])), [replay]);
  const riderById = useMemo(() => new Map(replay.riders.map((r) => [r.id, r])), [replay]);
  /** How far along the road the group was at a moment, from the median rider. */
  const kmAt = useMemo(() => {
    const g = replay.group;
    return (t: number) => {
      const i = Math.max(0, Math.min(g.t.length - 1, Math.round(t / g.step)));
      const rem = g.remaining[i];
      if (rem == null || rem < 0) return null;
      return Math.max(0, (replay.ride.distance - rem) / 1000);
    };
  }, [replay]);
  const t = snap?.t ?? 0;
  let current = -1;
  for (let i = 0; i < events.length; i++) if (events[i].t <= t + 1) current = i;
  const listRef = useRef<HTMLOListElement>(null);
  const hovering = useRef(false);

  // Keep the current moment in view, but only inside the panel's own scroller;
  // on phones the panel is part of the page and the page shouldn't move by itself.
  useEffect(() => {
    if (current < 0 || hovering.current) return;
    const el = listRef.current?.children[current] as HTMLElement | undefined;
    const box = listRef.current?.closest('[data-scroller]') as HTMLElement | null;
    if (!el || !box) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTo({ top: Math.max(0, top - box.clientHeight / 3), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }, [current]);

  const go = (e: ReplayEvent) => {
    if (!engine) return;
    engine.seek(Math.max(0, e.t - 20));
    engine.flyTo(e.lon, e.lat);
  };

  return (
    <ol
      ref={listRef}
      className="relative flex flex-col"
      onPointerEnter={() => (hovering.current = true)}
      onPointerLeave={() => (hovering.current = false)}
    >
      {events.map((e, i) => {
        const past = i <= current;
        const now = i === current;
        const photo = e.photoId ? photoById.get(e.photoId) : undefined;
        const riders = (e.riderIds ?? []).map((id) => riderById.get(id)).filter(Boolean);
        return (
          <li key={e.id} className="relative">
            <span
              aria-hidden="true"
              className={cx('absolute top-0 bottom-0 left-[27px] w-px', i === events.length - 1 ? 'h-5' : '', past ? 'bg-gravel' : 'bg-kerb/60')}
            />
            <button
              type="button"
              onClick={() => go(e)}
              aria-current={now ? 'step' : undefined}
              className={cx(
                'group relative flex w-full gap-3 rounded-md py-2.5 pr-3 pl-4 text-left transition-colors hover:bg-lane',
                now && 'bg-lane/70 shadow-[inset_2px_0_0_var(--color-milestone)]',
                !past && 'opacity-55 hover:opacity-100',
              )}
            >
              <span
                className={cx(
                  'relative z-[1] mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border',
                  now ? 'border-milestone bg-milestone text-ink' : past ? 'border-gravel bg-lane text-stone' : 'border-kerb bg-shoulder text-fog',
                  e.type === 'split' && past && !now && 'text-signal',
                )}
              >
                <Icon name={eventIcon(e, replay.riders.length)} size={14} bare strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-stone">{e.title}</span>
                  <span className="flex shrink-0 gap-2 text-xs text-fog tnum">
                    {(() => {
                      const km = e.type === 'start' ? null : kmAt(e.t);
                      return km != null && km >= 0.5 ? <span className="text-fog/70">km {km < 10 ? km.toFixed(1) : Math.round(km)}</span> : null;
                    })()}
                    {fmtClock(replay.ride.startTime + e.t * 1000, tz)}
                  </span>
                </span>
                {e.detail && <span className="mt-0.5 block text-sm leading-snug text-mist/80">{e.detail}</span>}
                {riders.length > 0 && riders.length < replay.riders.length && e.type !== 'photo' && (
                  <span className="mt-1.5 flex -space-x-1.5">
                    {riders.map((r) => (
                      <Avatar key={r!.id} name={r!.name} initials={r!.initials} color={r!.color} size={20} />
                    ))}
                  </span>
                )}
              </span>
            </button>
            {photo && (
              <button
                type="button"
                onClick={() => onPhoto(photo.id)}
                aria-label={`Open photo${photo.caption ? `: ${photo.caption}` : ''}`}
                className={cx('group/ph relative mb-2 ml-[52px] block w-[calc(100%-68px)] max-w-[220px] cursor-zoom-in overflow-hidden rounded-sm border border-kerb', !past && 'opacity-55')}
              >
                <img src={photo.thumbUrl} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover/ph:scale-[1.03]" />
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------- Riders ----------

function status(r: Snapshot['riders'][number] | undefined, replay: Replay): { text: string; tone: 'go' | 'signal' | 'quiet' | 'lead' } {
  if (!r) return { text: '', tone: 'quiet' };
  if (!r.started) return { text: 'Not set off yet', tone: 'quiet' };
  if (r.finished) return { text: `Arrived${replay.ride.endLabel ? ` at ${replay.ride.endLabel}` : ''}`, tone: 'quiet' };
  if (r.signalLost) return { text: 'Lost GPS signal', tone: 'signal' };
  if (r.role === 'lead') return { text: 'Leading', tone: 'lead' };
  if (r.role === 'sweep') return { text: 'Sweeping', tone: 'go' };
  if (!r.moving) return { text: 'Stopped', tone: 'quiet' };
  return { text: 'Riding', tone: 'go' };
}

export function Riders({ replay, engine, snap, state }: { replay: Replay; engine: ReplayEngine | null; snap: Snapshot | null; state: EngineState }) {
  return (
    <ul className="flex flex-col">
      {replay.riders.map((r, i) => {
        const now = snap?.riders[i];
        const st = status(now, replay);
        const hidden = state.hidden.includes(r.id);
        const focused = state.focus === r.id;
        return (
          <li key={r.id} className={cx('group flex items-center gap-3 rounded-md py-2.5 pr-2 pl-4 transition-colors hover:bg-lane', focused && 'bg-lane')}>
            <span className={cx('transition-opacity', hidden && 'opacity-35')}>
              <Avatar name={r.name} initials={r.initials} color={r.color} size={34} />
            </span>
            <div className={cx('min-w-0 flex-1', hidden && 'opacity-50')}>
              <div className="flex items-center gap-2">
                <span className="truncate font-semibold text-stone">{r.name}</span>
                {st.tone === 'lead' && <Icon name="crown" size={15} bare className="shrink-0 text-milestone" />}
              </div>
              <div className="flex items-center gap-1.5 text-sm">
                <span
                  className={cx(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    st.tone === 'go' && 'bg-go',
                    st.tone === 'lead' && 'bg-milestone',
                    st.tone === 'signal' && 'bg-signal',
                    st.tone === 'quiet' && 'bg-gravel',
                  )}
                />
                <span className="truncate text-mist/85">{st.text}</span>
                <span className="ml-auto shrink-0 pl-2 text-fog tnum">{now ? fmtKm(now.covered, 1) : ''}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center">
              <RowButton label={focused ? `Stop following ${r.name}` : `Follow ${r.name}`} on={focused} onClick={() => engine?.setFocus(focused ? null : r.id)} icon="target" />
              <RowButton label={hidden ? `Show ${r.name}` : `Hide ${r.name}`} on={hidden} onClick={() => engine?.toggleHidden(r.id)} icon="eye" />
            </div>
          </li>
        );
      })}
      <li className="mt-4 border-t border-kerb px-4 pt-4">
        <RiderTotals replay={replay} />
      </li>
    </ul>
  );
}

function RowButton({ label, on, onClick, icon }: { label: string; on: boolean; onClick: () => void; icon: 'target' | 'eye' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={on}
      title={label}
      className={cx(
        'relative grid h-9 w-9 place-items-center rounded-sm transition-colors',
        on ? 'text-stone' : 'text-fog/70 hover:text-stone',
        'hover:bg-kerb',
      )}
    >
      <Icon name={icon} size={17} bare={icon === 'target'} />
      {icon === 'eye' && on && <span aria-hidden="true" className="pointer-events-none absolute h-px w-5 rotate-45 bg-current" />}
    </button>
  );
}

function RiderTotals({ replay }: { replay: Replay }) {
  return (
    <table className="w-full text-sm">
      <caption className="mb-2 text-left text-sm font-semibold text-mist">Each rider's day</caption>
      <thead>
        <tr className="text-left text-xs text-fog">
          <th className="pb-1.5 font-medium">Rider</th>
          <th className="pb-1.5 text-right font-medium">Distance</th>
          <th className="pb-1.5 text-right font-medium">Moving</th>
          <th className="pb-1.5 text-right font-medium">Climbed</th>
        </tr>
      </thead>
      <tbody className="tnum">
        {replay.riders.map((r) => (
          <tr key={r.id} className="border-t border-kerb/60">
            <td className="py-1.5">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />
                <span className="truncate text-mist">{r.name}</span>
              </span>
            </td>
            <td className="py-1.5 text-right text-stone">{fmtKm(r.stats.distance)}</td>
            <td className="py-1.5 text-right text-stone">{fmtDuration(r.stats.movingTime)}</td>
            <td className="py-1.5 text-right text-stone">{fmtMeters(r.stats.elevationGain)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- Awards ----------

export function Awards({ replay, onRider }: { replay: Replay; onRider: (id: string) => void }) {
  const riderById = new Map(replay.riders.map((r) => [r.id, r]));
  if (!replay.awards.length)
    return <p className="px-4 py-6 text-mist">Awards appear once two or more riders share a ride.</p>;
  return (
    <div className="flex flex-col">
      <p className="px-4 pb-3 text-sm text-fog">For the things that make a group ride. Nobody gets a prize for speed.</p>
      <ul className="flex flex-col">
        {replay.awards.map((a) => {
          const r = riderById.get(a.riderId);
          if (!r) return null;
          return (
            <li key={a.id} className="border-t border-kerb/70 first:border-t-0">
              <button type="button" onClick={() => onRider(r.id)} className="flex w-full items-start gap-4 rounded-md px-4 py-3.5 text-left transition-colors hover:bg-lane">
                <span
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full"
                  style={{ background: `color-mix(in srgb, ${r.color} 16%, transparent)`, color: r.color }}
                >
                  <Icon name={AWARD_ICON[a.icon]} size={22} bare strokeWidth={1.6} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="display text-[1.45rem] font-extrabold text-stone">{a.title}</span>
                    <span className="shrink-0 text-sm font-semibold text-stone tnum">{a.value}</span>
                  </span>
                  <span className="mt-0.5 block font-semibold" style={{ color: r.color }}>
                    {r.name}
                  </span>
                  <span className="mt-0.5 block text-sm text-mist/80">{a.blurb}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- Summary ----------

export function RideStats({ replay }: { replay: Replay }) {
  const r = replay.ride;
  const items = [
    { k: 'Distance', v: fmtKm(r.distance) },
    { k: 'Out for', v: fmtDuration(r.duration) },
    { k: 'Climbed', v: fmtMeters(r.elevationGain) },
    { k: 'Riders', v: String(replay.riders.length) },
  ];
  return (
    <dl className="grid grid-cols-4 gap-2">
      {items.map((i) => (
        <div key={i.k} className="min-w-0">
          <dt className="text-xs text-fog">{i.k}</dt>
          <dd className="display mt-0.5 text-[1.4rem] font-bold text-stone tnum">{i.v}</dd>
        </div>
      ))}
    </dl>
  );
}

