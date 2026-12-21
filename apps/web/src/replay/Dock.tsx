import { fmtClock, type Replay } from '@convoy/core';
import { useEffect, useRef } from 'react';
import { Icon } from '../components/Icon';
import { cx, IconButton, Kbd, Segmented, Tip } from '../components/ui';
import { Convoy } from './Convoy';
import { SPEEDS, type CameraMode, type EngineState, type ReplayEngine, type Snapshot } from './engine';
import { Scrubber } from './Scrubber';

const SPEED_LABEL: Record<number, string> = { 30: '½', 60: '1', 120: '2', 300: '5', 600: '10' };

const CAMERAS: { mode: CameraMode; label: string; icon: 'target' | 'video' | 'map'; key: string }[] = [
  { mode: 'follow', label: 'Follow the group', icon: 'target', key: 'G' },
  { mode: 'cinematic', label: 'Ride along, in 3D', icon: 'video', key: 'C' },
  { mode: 'overview', label: 'Whole route', icon: 'map', key: 'O' },
];

export function Dock({
  engine,
  replay,
  state,
  snap,
  compact,
}: {
  engine: ReplayEngine | null;
  replay: Replay;
  state: EngineState;
  snap: Snapshot | null;
  compact?: boolean;
}) {
  const clockRef = useRef<HTMLSpanElement>(null);
  const ampmRef = useRef<HTMLSpanElement>(null);
  const tz = replay.ride.timezone;

  useEffect(() => {
    if (!engine) return;
    let lastMin = '';
    return engine.onFrame((s) => {
      const txt = fmtClock(replay.ride.startTime + s.t * 1000, tz);
      if (txt === lastMin) return;
      lastMin = txt;
      const m = txt.match(/^(.*?)(am|pm)$/i);
      if (clockRef.current) clockRef.current.textContent = m ? m[1] : txt;
      if (ampmRef.current) ampmRef.current.textContent = m ? m[2] : '';
    });
  }, [engine, replay, tz]);

  const play = (
    <button
      type="button"
      onClick={() => engine?.toggle()}
      disabled={!engine}
      aria-label={state.playing ? 'Pause' : state.ended ? 'Play again' : 'Play'}
      className="group/ib relative grid h-14 w-14 shrink-0 place-items-center rounded-full bg-stone text-tarmac transition-[transform,background-color] duration-150 hover:bg-white active:scale-95 disabled:opacity-40"
    >
      {state.playing ? (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <rect x="4" y="3" width="4" height="14" rx="1.2" fill="currentColor" />
          <rect x="12" y="3" width="4" height="14" rx="1.2" fill="currentColor" />
        </svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="translate-x-[1px]">
          <path d="M5 3.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 5 3.2Z" fill="currentColor" />
        </svg>
      )}
      <Tip>
        {state.playing ? 'Pause' : 'Play'}
        <Kbd>Space</Kbd>
      </Tip>
    </button>
  );

  const clock = (
    <div className="w-[7.5rem] shrink-0 leading-none" aria-hidden="true">
      <div className="flex items-baseline gap-1">
        <span ref={clockRef} className="display text-[2.6rem] font-extrabold text-stone tnum">
          –
        </span>
        <span ref={ampmRef} className="display text-lg font-bold text-fog" />
      </div>
      <div className="mt-1 text-xs text-fog">{snapLine(snap, replay)}</div>
    </div>
  );

  const controls = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-2">
        <span className="text-xs text-fog" id="kf-speed-label">
          Ride min/s
        </span>
        <Segmented
          label="Playback speed, in ride minutes per second"
          size="sm"
          value={state.speed}
          onChange={(v) => engine?.setSpeed(v)}
          options={SPEEDS.map((s) => ({ value: s, label: SPEED_LABEL[s], title: `${s / 60} ride minutes per second` }))}
        />
      </div>
      <IconButton
        icon="forward"
        bare
        size="sm"
        label={state.fastStops ? 'Breezing through stops' : 'Breeze through stops'}
        shortcut="S"
        pressed={state.fastStops}
        onClick={() => engine?.setFastStops(!state.fastStops)}
        className={cx('border', state.fastStops ? 'border-gravel' : 'border-transparent')}
      />
      <div role="radiogroup" aria-label="Camera" className="flex items-center gap-0.5 rounded-sm border border-kerb p-0.5">
        {CAMERAS.map((c) => (
          <IconButton
            key={c.mode}
            icon={c.icon}
            size="sm"
            label={c.label}
            shortcut={c.key}
            role="radio"
            aria-checked={state.mode === c.mode}
            onClick={() => engine?.setMode(c.mode)}
            className={cx('h-7 w-8', state.mode === c.mode && 'bg-stone text-tarmac hover:bg-stone hover:text-tarmac')}
          />
        ))}
      </div>
    </div>
  );

  if (compact) {
    return (
      <div className="flex flex-col gap-3 px-4 pt-3 pb-4">
        <div className="flex items-center gap-3">
          {play}
          {clock}
          <div className="min-w-0 flex-1">
            <Convoy snap={snap} replay={replay} focus={state.focus} />
          </div>
        </div>
        <Scrubber engine={engine} replay={replay} />
        {controls}
      </div>
    );
  }

  return (
    <div className="flex items-stretch gap-5 px-5 pt-4 pb-3.5">
      <div className="flex items-center gap-4">
        {play}
        {clock}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <Scrubber engine={engine} replay={replay} />
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1">
            <Convoy snap={snap} replay={replay} focus={state.focus} />
          </div>
          {controls}
        </div>
      </div>
    </div>
  );
}

function snapLine(snap: Snapshot | null, replay: Replay): string {
  if (!snap) return '\u00a0';
  if (snap.t >= replay.ride.duration - 1) return 'Ride complete';
  if (!snap.assembled) return 'Gathering';
  if (snap.present > 0 && snap.moving === 0) return 'Everyone stopped';
  if (snap.clusters > 1) return 'Group split';
  return `${snap.moving} of ${snap.present} moving`;
}

export function ShortcutHint() {
  return (
    <span className="hidden items-center gap-1 text-xs text-fog lg:flex">
      <Icon name="info" size={14} /> Space plays, arrows step a minute
    </span>
  );
}
