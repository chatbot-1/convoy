import { useEffect, useRef, useState } from 'react';
import { fmtClock, type Replay, type ReplayEvent } from '@convoy/core';
import { Icon } from '../components/Icon';
import { cx, Milestone } from '../components/ui';
import type { ReplayEngine, Snapshot } from './engine';
import { eventIcon } from './eventMeta';

// ---------- event captions over the map ----------

interface Live {
  e: ReplayEvent;
  key: number;
  until: number;
}

export function EventToasts({ engine, replay, onPhoto }: { engine: ReplayEngine | null; replay: Replay; onPhoto: (id: string) => void }) {
  const [live, setLive] = useState<Live[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    if (!engine) return;
    const offE = engine.onEvent((e) => {
      if (e.type === 'start' || (e.type === 'gap' && (e.value ?? 0) < 90)) return;
      const until = performance.now() + (e.type === 'photo' ? 3800 : 4600);
      setLive((l) => [...l.filter((x) => x.e.id !== e.id).slice(-1), { e, key: ++seq.current, until }]);
    });
    // Seeking clears what's on screen; it belongs to another moment.
    let lastT = engine.t;
    const offF = engine.onFrame((s) => {
      if (Math.abs(s.t - lastT) > 900) setLive([]);
      lastT = s.t;
    });
    const tick = setInterval(() => {
      const now = performance.now();
      setLive((l) => (l.some((x) => x.until < now) ? l.filter((x) => x.until >= now) : l));
    }, 250);
    return () => {
      offE();
      offF();
      clearInterval(tick);
    };
  }, [engine]);

  const photos = new Map(replay.photos.map((p) => [p.id, p]));
  const tz = replay.ride.timezone;
  return (
    <div className="pointer-events-none flex flex-col items-start gap-2" aria-live="polite">
      {live.map(({ e, key }) => {
        const ph = e.photoId ? photos.get(e.photoId) : undefined;
        if (ph) {
          return (
            <button
              key={key}
              type="button"
              onClick={() => onPhoto(ph.id)}
              className="animate-rise pointer-events-auto w-40 cursor-zoom-in sm:w-60 overflow-hidden rounded-md border border-white/10 bg-shoulder text-left shadow-[var(--shadow-float)]"
            >
              <img src={ph.thumbUrl} alt="" className="aspect-[4/3] w-full object-cover" />
              <span className="flex items-start gap-2 px-3 py-2 text-sm">
                <Icon name="camera" size={16} bare className="mt-0.5 shrink-0 text-fog" />
                <span className="text-stone">{ph.caption ?? e.title}</span>
              </span>
            </button>
          );
        }
        return (
          <div
            key={key}
            className={cx(
              'animate-rise flex max-w-sm items-start gap-3 rounded-md border bg-shoulder/95 py-2 pr-3 pl-2.5 text-sm sm:py-2.5 sm:pr-4 sm:pl-3 sm:text-[0.9375rem] shadow-[var(--shadow-float)] backdrop-blur-sm',
              e.type === 'split' ? 'border-signal/45' : e.type === 'regroup' || e.type === 'assembled' ? 'border-go/40' : 'border-white/10',
            )}
          >
            <span
              className={cx(
                'mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full',
                e.type === 'split' ? 'bg-signal/15 text-signal' : e.type === 'regroup' || e.type === 'assembled' ? 'bg-go/15 text-go' : 'bg-lane text-stone',
              )}
            >
              <Icon name={eventIcon(e, replay.riders.length)} size={16} bare strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="font-semibold text-stone">{e.title}</span>
                <span className="text-xs text-fog tnum">{fmtClock(replay.ride.startTime + e.t * 1000, tz)}</span>
              </span>
              {e.detail && <span className="block text-sm leading-snug text-mist/85">{e.detail}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------- the milestone readout ----------

export function MilestoneReadout({ snap, replay, width = 96 }: { snap: Snapshot | null; replay: Replay; width?: number }) {
  const place = replay.ride.endLabel ?? 'Finish';
  const rem = snap?.remaining ?? -1;
  const done = snap ? snap.t >= replay.ride.duration - 1 || (rem >= 0 && rem < 50) : false;
  const value = !snap ? '–' : done ? '0' : rem < 0 ? '–' : rem < 10_000 ? (rem / 1000).toFixed(1) : String(Math.round(rem / 1000));
  const short = place.length > 9 ? place.slice(0, 8) + '.' : place;
  return (
    <div className="flex flex-col items-center gap-2">
      <Milestone place={short} value={value} width={width} />
      {snap && snap.ele > 0 && (
        <span className="rounded-full bg-tarmac/80 px-2 py-0.5 text-xs font-semibold text-mist tnum backdrop-blur-sm">{Math.round(snap.ele).toLocaleString('en-IN')} m up</span>
      )}
    </div>
  );
}

// ---------- photo lightbox ----------

export function Lightbox({ replay, photoId, onClose, onChange }: { replay: Replay; photoId: string | null; onClose: () => void; onChange: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const photos = replay.photos;
  const i = photos.findIndex((p) => p.id === photoId);
  const ph = i >= 0 ? photos[i] : null;
  const rider = ph ? replay.riders.find((r) => r.id === ph.riderId) : undefined;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (ph && !d.open) d.showModal();
    if (!ph && d.open) d.close();
  }, [ph]);

  const step = (k: number) => {
    if (!photos.length) return;
    onChange(photos[(i + k + photos.length) % photos.length].id);
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') step(1);
        if (e.key === 'ArrowLeft') step(-1);
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto max-h-none max-w-none bg-transparent p-0 text-stone backdrop:bg-[#080b0e]/90 backdrop:backdrop-blur-sm"
      aria-label="Photo"
    >
      {ph && (
        <figure className="animate-fade flex max-h-[92dvh] w-[min(92vw,1100px)] flex-col">
          <div className="relative min-h-0 flex-1">
            <img src={ph.url} alt={ph.caption ?? 'Ride photo'} className="mx-auto max-h-[78dvh] w-auto rounded-md object-contain" />
          </div>
          <figcaption className="mt-4 flex items-start justify-between gap-6">
            <div className="min-w-0">
              {ph.caption && <p className="text-lg text-stone">{ph.caption}</p>}
              <p className="mt-1 flex items-center gap-2 text-sm text-fog">
                {rider && <span className="h-2 w-2 rounded-full" style={{ background: rider.color }} />}
                <span>
                  {rider ? `${rider.name}, ` : ''}
                  <span className="tnum">{fmtClock(replay.ride.startTime + ph.t * 1000, replay.ride.timezone)}</span>
                </span>
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <span className="mr-2 text-sm text-fog tnum">
                {i + 1} of {photos.length}
              </span>
              <LbButton label="Previous photo" icon="arrowLeft" onClick={() => step(-1)} />
              <LbButton label="Next photo" icon="arrowRight" onClick={() => step(1)} />
              <LbButton label="Close" icon="close" onClick={onClose} />
            </div>
          </figcaption>
        </figure>
      )}
    </dialog>
  );
}

function LbButton({ label, icon, onClick }: { label: string; icon: 'arrowLeft' | 'arrowRight' | 'close'; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="grid h-11 w-11 place-items-center rounded-full border border-kerb text-mist transition-colors hover:border-gravel hover:text-stone">
      <Icon name={icon} size={18} bare />
    </button>
  );
}
