import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { fmtDate, type Replay } from '@convoy/core';
import { api, ApiError, type RideDetail } from '../lib/api';
import { tokenFor } from '../lib/session';
import { notify } from '../lib/notify';
import { Mark } from '../components/Logo';
import { Button, ButtonLink, cx, IconButton, Skeleton } from '../components/ui';
import { Tabs, tabPanelProps } from '../components/Tabs';
import { NotFound } from '../App';
import { ReplayMap } from '../replay/ReplayMap';
import { SPEEDS, type ReplayEngine } from '../replay/engine';
import { useEngineState, useMedia, useSnapshot } from '../replay/hooks';
import { Dock } from '../replay/Dock';
import { Awards, Riders, RideStats, Story } from '../replay/Panels';
import { EventToasts, Lightbox, MilestoneReadout } from '../replay/Overlays';

const ReelDialog = lazy(() => import('../replay/reel/ReelDialog'));

type Tab = 'story' | 'riders' | 'awards';

export default function ReplayPage() {
  const { id = '' } = useParams();
  const [replay, setReplay] = useState<Replay | null>(null);
  const [detail, setDetail] = useState<RideDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    setReplay(null);
    setError(null);
    api.getRide(id, tokenFor(id), ac.signal).then(setDetail).catch(() => {});
    api
      .replay(id, ac.signal)
      .then((r) => {
        setReplay(r);
        document.title = `${r.ride.name} | Convoy`;
      })
      .catch((e) => {
        if ((e as Error).name !== 'AbortError') setError(e as ApiError);
      });
    return () => ac.abort();
  }, [id]);

  if (error) {
    if (error.status === 404) return <NotFound title="No ride at this address" />;
    return (
      <NotFound
        title={error.status === 422 ? 'Not enough to replay yet' : 'The replay didn’t load'}
        body={error.message}
      />
    );
  }
  if (!replay) return <ReplaySkeleton />;
  return <ReplayView replay={replay} detail={detail} rideId={id} />;
}

function ReplaySkeleton() {
  return (
    <div className="grid h-dvh lg:grid-cols-[1fr_400px]" role="status" aria-label="Loading the replay">
      <div className="relative bg-[#10161b]">
        <div className="absolute top-6 left-6 flex flex-col gap-3">
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-4 w-56" />
        </div>
        <div className="absolute inset-x-4 bottom-4 h-[150px] rounded-lg border border-kerb bg-shoulder/80" />
      </div>
      <div className="hidden flex-col gap-4 border-l border-kerb bg-shoulder p-6 lg:flex">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-6 w-2/3" />
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    </div>
  );
}

function ReplayView({ replay, detail, rideId }: { replay: Replay; detail: RideDetail | null; rideId: string }) {
  const [engine, setEngine] = useState<ReplayEngine | null>(null);
  const state = useEngineState(engine);
  const snap = useSnapshot(engine, 8);
  const wide = useMedia('(min-width: 1024px)');
  const [tab, setTab] = useState<Tab>('story');
  const [photo, setPhoto] = useState<string | null>(null);
  const [reel, setReel] = useState(false);
  const [offline, setOffline] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const r = replay.ride;
  const [dockH, setDockH] = useState(160);

  const onEngine = useCallback((e: ReplayEngine | null) => setEngine(e), []);
  const engineOpts = useRef({
    onPhoto: (id: string) => setPhoto(id),
    onRider: (id: string) => engineRef.current?.setFocus(engineRef.current.getState().focus === id ? null : id),
  });
  const engineRef = useRef<ReplayEngine | null>(null);
  engineRef.current = engine;

  // Keep the camera framing clear of the floating header and dock.
  useEffect(() => {
    if (!engine) return;
    const update = () => {
      const top = (headRef.current?.offsetHeight ?? 90) + (wide ? 30 : 40);
      const dh = dockRef.current?.offsetHeight ?? 150;
      if (wide) setDockH(dh);
      const bottom = wide ? dh + 50 : 50;
      engine.setPadding({ top, bottom, left: wide ? 80 : 36, right: wide ? 150 : 36 });
    };
    update();
    const ro = new ResizeObserver(update);
    if (dockRef.current) ro.observe(dockRef.current);
    return () => ro.disconnect();
  }, [engine, wide]);

  // Start playing once, unless the reader prefers stillness.
  useEffect(() => {
    if (!engine) return;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t = setTimeout(() => engine.play(), 700);
      return () => clearTimeout(t);
    }
  }, [engine]);

  // Keyboard shortcuts.
  useEffect(() => {
    if (!engine) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable], dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === ' ' && !el.closest('button, a, [role="slider"], [role="tab"]')) {
        e.preventDefault();
        engine.toggle();
      } else if (k === 'ArrowRight' || k === 'ArrowLeft') {
        if (el.closest('[role="tablist"], [role="radiogroup"]')) return;
        e.preventDefault();
        engine.seek(engine.t + (k === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 300 : 60));
      } else if (k === 's' || k === 'S') engine.setFastStops(!engine.getState().fastStops);
      else if (k === 'g' || k === 'G') engine.setMode('follow');
      else if (k === 'c' || k === 'C') engine.setMode('cinematic');
      else if (k === 'o' || k === 'O') engine.setMode('overview');
      else if (k >= '1' && k <= '5') engine.setSpeed(SPEEDS[Number(k) - 1]);
      else if (k === 'Escape' && engine.getState().focus) engine.setFocus(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine]);

  const share = async () => {
    const url = `${location.origin}/r/${rideId}/replay`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: r.name, url });
      else {
        await navigator.clipboard.writeText(url);
        notify('Replay link copied', 'success');
      }
    } catch {
      /* the share sheet was dismissed */
    }
  };

  const focusRider = state.focus ? replay.riders.find((x) => x.id === state.focus) : null;
  const subtitle = [r.startLabel && r.endLabel ? `${r.startLabel} to ${r.endLabel}` : r.endLabel ?? r.startLabel, fmtDate(r.startTime, r.timezone)]
    .filter(Boolean)
    .join(', ');

  const header = (
    <div ref={headRef} className="flex items-start gap-3.5">
      <Link to="/" aria-label="Convoy home" className="mt-1 shrink-0 rounded-sm">
        <Mark size={wide ? 30 : 24} />
      </Link>
      <div className="min-w-0">
        <h1 className={cx('display font-extrabold text-stone [text-shadow:0_2px_18px_rgb(0_0_0/0.6)]', wide ? 'text-[2.5rem]' : 'text-[1.7rem]')}>{r.name}</h1>
        <p className="mt-1.5 text-sm text-mist [text-shadow:0_1px_8px_rgb(0_0_0/0.8)]">{subtitle}</p>
      </div>
    </div>
  );

  const freeChip = (state.mode === 'free' || focusRider) && (
    <div className="flex flex-col items-end gap-2">
      {state.mode === 'free' && (
        <Button size="sm" icon="target" onClick={() => engine?.setMode('follow')} className="bg-shoulder/95 shadow-[var(--shadow-float)]">
          Follow the group again
        </Button>
      )}
      {focusRider && (
        <span className="flex items-center gap-2 rounded-full border border-kerb bg-shoulder/95 py-1 pr-1 pl-3 text-sm shadow-[var(--shadow-float)]">
          <span className="h-2 w-2 rounded-full" style={{ background: focusRider.color }} />
          Following {focusRider.name}
          <IconButton icon="close" bare size="sm" label="Stop following" tipSide="bottom" onClick={() => engine?.setFocus(null)} className="h-7 w-7" />
        </span>
      )}
    </div>
  );

  const actions = (
    <div className="flex items-center gap-2">
      {detail && !detail.ride.isDemo && (
        <ButtonLink to={`/r/${rideId}`} size="sm" variant="ghost" icon="users">
          Ride page
        </ButtonLink>
      )}
      <Button size="sm" variant="secondary" icon="share" onClick={share}>
        Share
      </Button>
      <Button
        size="sm"
        variant="primary"
        icon="video"
        onClick={() => {
          engine?.pause();
          setReel(true);
        }}
      >
        Make a reel
      </Button>
    </div>
  );

  const tabs = (
    <Tabs
      idBase="rp"
      label="Replay details"
      value={tab}
      onChange={setTab}
      tabs={[
        { key: 'story', label: 'Story', count: replay.events.length },
        { key: 'riders', label: 'Riders', count: replay.riders.length },
        { key: 'awards', label: 'Awards', count: replay.awards.length },
      ]}
      className="px-5"
    />
  );
  const panel = (
    <div {...tabPanelProps('rp', tab)} className="py-3">
      {tab === 'story' && <Story replay={replay} engine={engine} snap={snap} onPhoto={setPhoto} />}
      {tab === 'riders' && <Riders replay={replay} engine={engine} snap={snap} state={state} />}
      {tab === 'awards' && (
        <Awards
          replay={replay}
          onRider={(rid) => {
            engine?.setFocus(rid);
            setTab('riders');
          }}
        />
      )}
    </div>
  );

  const map = (
    <ReplayMap
      replay={replay}
      options={engineOpts.current}
      onEngine={onEngine}
      onOffline={() => setOffline(true)}
      className="absolute inset-0"
      label={`Map replay of ${r.name}`}
    />
  );

  const offlineNote = offline && (
    <p className="rounded-full bg-shoulder/95 px-3 py-1 text-xs text-mist shadow-[var(--shadow-float)]">Map tiles are offline. The riders still replay.</p>
  );

  const lightbox = <Lightbox replay={replay} photoId={photo} onClose={() => setPhoto(null)} onChange={setPhoto} />;
  const reelDialog = reel && (
    <Suspense fallback={null}>
      <ReelDialog replay={replay} onClose={() => setReel(false)} />
    </Suspense>
  );

  if (wide) {
    return (
      <div className="grid h-dvh grid-cols-[minmax(0,1fr)_400px] overflow-hidden">
        <section
          className="relative overflow-hidden bg-[#10161b] [&_.maplibregl-ctrl-bottom-right]:bottom-[calc(var(--dock-h)+20px)] [&_.maplibregl-ctrl-bottom-right]:right-4"
          style={{ ['--dock-h' as string]: `${dockH}px` }}
          aria-label="Replay"
        >
          {map}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-[#0b1014]/80 to-transparent" />
          <div className="pointer-events-auto absolute top-6 left-6 max-w-[min(640px,60%)]">{header}</div>
          <div className="absolute top-6 right-6 flex flex-col items-end gap-3">
            <MilestoneReadout snap={snap} replay={replay} />
            {freeChip}
          </div>
          <div className="absolute left-6" style={{ bottom: dockH + 28 }}>
            <EventToasts engine={engine} replay={replay} onPhoto={setPhoto} />
          </div>
          <div className="absolute top-6 left-1/2 -translate-x-1/2">{offlineNote}</div>
          <div ref={dockRef} className="absolute inset-x-4 bottom-4 rounded-lg border border-kerb bg-shoulder/95 shadow-[var(--shadow-float)] backdrop-blur-md">
            <Dock engine={engine} replay={replay} state={state} snap={snap} />
          </div>
        </section>
        <aside className="flex min-h-0 flex-col border-l border-kerb bg-shoulder">
          <div className="flex flex-col gap-5 px-5 pt-5 pb-4">
            {actions}
            <RideStats replay={replay} />
          </div>
          {tabs}
          <div data-scroller className="scrollbar-quiet relative min-h-0 flex-1 overflow-y-auto">
            {panel}
          </div>
        </aside>
        {lightbox}
        {reelDialog}
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <section className="relative h-[58dvh] min-h-[340px] overflow-hidden bg-[#10161b]" aria-label="Replay">
        {map}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#0b1014]/85 to-transparent" />
        <div className="absolute top-4 right-[88px] left-4">{header}</div>
        <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
          <MilestoneReadout snap={snap} replay={replay} width={64} />
        </div>
        <div className="absolute right-4 bottom-12 left-4 flex flex-col items-start gap-2">
          {freeChip}
          <EventToasts engine={engine} replay={replay} onPhoto={setPhoto} />
        </div>
        <div className="absolute bottom-3 left-4">{offlineNote}</div>
      </section>
      <div className="sticky top-0 z-10 border-b border-kerb bg-shoulder">
        <Dock engine={engine} replay={replay} state={state} snap={snap} compact />
      </div>
      <div className="flex flex-col gap-4 px-4 pt-5 pb-3">
        {actions}
        <RideStats replay={replay} />
      </div>
      {tabs}
      <div className="pb-24">{panel}</div>
      {lightbox}
      {reelDialog}
    </div>
  );
}
