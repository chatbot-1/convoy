import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { fmtDate, fmtDuration, fmtKm, fmtMeters, type Replay } from '@convoy/core';
import { api, type RideListItem } from '../lib/api';
import { memberships } from '../lib/session';
import { Logo, Mark } from '../components/Logo';
import { buttonClass, ButtonLink, cx, Skeleton } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { Contours } from '../components/Contours';
import { ElevationStrip, RoadToBe, RouteSketch } from '../components/RouteSketch';
import { QrStub, RidePass } from '../components/RidePass';
import { AWARD_ICON } from '../replay/eventMeta';
import { ReplayMap } from '../replay/ReplayMap';
import type { ReplayEngine } from '../replay/engine';
import { useReducedMotion, useSnapshot } from '../replay/hooks';
import { MilestoneReadout } from '../replay/Overlays';

const DEMO = 'demo-kasauli';

export default function Home() {
  const [rides, setRides] = useState<RideListItem[] | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    document.title = 'Convoy: your group ride, replayed as one';
    const ids = memberships().map((m) => m.rideId);
    api
      .listRides(ids)
      .then(setRides)
      .catch((e) => setError((e as Error).message));
    const ac = new AbortController();
    api.replay(DEMO, ac.signal).then(setReplay).catch(() => {});
    return () => ac.abort();
  }, []);
  const mine = rides?.filter((r) => !r.isDemo) ?? [];
  const demo = rides?.find((r) => r.isDemo) ?? null;

  return (
    <div className="min-h-dvh">
      <Hero replay={replay} />
      <main>
        <section className="mx-auto max-w-6xl px-6 pt-24 sm:px-10" aria-labelledby="your-rides">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="your-rides" className="display text-[clamp(2.4rem,5vw,3.2rem)] font-extrabold">
                {mine.length ? 'Your rides' : 'Rides'}
              </h2>
              {rides && !mine.length && <p className="mt-2 max-w-lg text-mist">Rides you start or join on this browser land here. Until then, the Sunday run to Kasauli is yours to explore.</p>}
            </div>
            {mine.length > 0 && (
              <ButtonLink to="/new" variant="secondary" icon="plus">
                Start a ride
              </ButtonLink>
            )}
          </div>
          <div className="mt-8">
            {error ? (
              <p className="rounded-md border border-signal/40 px-4 py-3 text-mist">{error}</p>
            ) : !rides ? (
              <Skeleton className="h-[420px] rounded-[20px]" />
            ) : (
              <>
                {(mine[0] ?? demo) && <FeaturedRide ride={(mine[0] ?? demo)!} />}
                {!mine.length && <FirstRide />}
                {(mine.length > 1 || (mine.length > 0 && demo)) && (
                  <ul className="mt-6 flex flex-col border-t border-kerb">
                    {[...mine.slice(1), ...(demo ? [demo] : [])].map((r) => (
                      <RideRow key={r.id} ride={r} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>
        <HowItWorks demo={demo} replay={replay} />
        <Principles />
      </main>
      <Footer />
    </div>
  );
}

// ---------- hero: the demo ride, playing ----------

function Hero({ replay }: { replay: Replay | null }) {
  const [engine, setEngine] = useState<ReplayEngine | null>(null);
  const reduced = useReducedMotion();
  const snap = useSnapshot(engine, 4);
  const onEngine = useCallback((e: ReplayEngine | null) => setEngine(e), []);

  useEffect(() => {
    if (!engine || !replay) return;
    // Keep the riders clear of the headline: to the right on wide screens, up top on phones.
    engine.setPadding(
      innerWidth >= 768
        ? { top: 120, bottom: 120, left: Math.min(innerWidth * 0.45, 620), right: 80 }
        : { top: 90, bottom: Math.round(innerHeight * 0.58), left: 30, right: 30 },
    );
    engine.setSpeed(60);
    // Open on the climb, where the hills read in 3D.
    const climb = replay.events.find((e) => e.type === 'climb');
    engine.seek(climb ? climb.t + 120 : replay.ride.assembledAt + 600);
    if (reduced) return;
    engine.play();
    // Loop the middle of the ride, quietly.
    const off = engine.onState(() => {
      if (engine.getState().ended) {
        engine.seek(replay.ride.assembledAt + 60);
        engine.play();
      }
    });
    return off;
  }, [engine, replay, reduced]);

  return (
    <header className="relative isolate h-[min(100dvh,920px)] min-h-[620px] overflow-hidden bg-[#0e1418]">
      {replay && (
        <ReplayMap
          replay={replay}
          interactive={false}
          options={{ mode: 'cinematic', speed: 60 }}
          onEngine={onEngine}
          className="absolute inset-0 -z-10"
          label="The demo ride replaying"
        />
      )}
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(90deg,rgb(14_20_24/0.96)_0%,rgb(14_20_24/0.82)_34%,rgb(14_20_24/0.15)_68%,rgb(14_20_24/0)_100%)] max-md:bg-[linear-gradient(180deg,rgb(14_20_24/0.35)_0%,rgb(14_20_24/0.2)_30%,rgb(14_20_24/0.94)_58%)]" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-40 bg-gradient-to-t from-tarmac to-transparent" />

      <div className="mx-auto flex h-full max-w-6xl flex-col px-6 sm:px-10">
        <nav className="flex h-20 items-center justify-between" aria-label="Main">
          <Logo />
          <div className="flex items-center gap-1">
            <Link to={`/r/${DEMO}/replay`} className="hidden h-10 items-center rounded-sm px-3 text-sm font-semibold text-mist hover:text-stone sm:flex">
              Demo ride
            </Link>
            <ButtonLink to="/new" size="sm" variant="secondary">
              Start a ride
            </ButtonLink>
          </div>
        </nav>
        <div className="flex flex-1 flex-col justify-center pb-16 max-md:justify-end">
          <h1 className="animate-rise display max-w-[11ch] text-[clamp(3.6rem,9vw,7.4rem)] font-extrabold text-stone">
            Your group ride, replayed as one.
          </h1>
          <p className="animate-rise mt-6 max-w-[34rem] text-lg leading-relaxed text-mist [animation-delay:90ms]">
            Everyone records on their own phone. Convoy merges the tracks into one moving map: who led, where the group split, how long that chai stop really was. Then it cuts the reel.
          </p>
          <div className="animate-rise mt-9 flex flex-wrap items-center gap-3 [animation-delay:160ms]">
            <ButtonLink to="/new" variant="primary" size="lg">
              Start a ride
            </ButtonLink>
            <ButtonLink to={`/r/${DEMO}/replay`} variant="secondary" size="lg" icon="play">
              Watch the Kasauli run
            </ButtonLink>
          </div>
        </div>
      </div>
      {replay && (
        <div className="absolute right-8 bottom-12 hidden flex-col items-end gap-3 md:flex" aria-hidden="true">
          <MilestoneReadout snap={snap} replay={replay} width={92} />
          <span className="text-right text-xs text-fog">
            Live from the demo:
            <br />6 riders, Chandigarh to Kasauli
          </span>
        </div>
      )}
    </header>
  );
}

function rideWhen(ride: RideListItem) {
  const s = ride.summary;
  return s ? fmtDate(s.startTime, ride.timezone) : ride.date ? fmtDate(Date.parse(`${ride.date}T12:00:00`), null) : null;
}

/** The most recent ride, large: its route, its climb, its riders. */
function FeaturedRide({ ride }: { ride: RideListItem }) {
  const s = ride.summary;
  const sketch = s?.sketch ?? null;
  const when = rideWhen(ride);
  const tracksIn = ride.riders.filter((r) => r.points > 0).length;
  const to = sketch ? `/r/${ride.id}/replay` : `/r/${ride.id}`;
  return (
    <article className="surface-plate group relative isolate overflow-hidden rounded-[22px]">
      <Contours seed={ride.id} className="absolute inset-0 -z-10 h-full w-full text-stone/[0.06]" relief={1.1} />
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_80%_at_20%_45%,var(--color-lane)_25%,transparent_80%)]" />
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col p-7 sm:p-10">
          <div className="flex flex-wrap items-center gap-3 text-mist">
            {when && <span>{when}</span>}
            {ride.isDemo && <span className="rounded-full border border-white/10 px-2.5 py-px text-xs text-mist">Example ride</span>}
          </div>
          <h3 className="display mt-3 text-[clamp(2.3rem,5vw,3.6rem)] font-extrabold text-stone">
            <Link to={to} className="rounded-sm after:absolute after:inset-0 after:z-0 after:content-['']">
              {ride.name}
            </Link>
          </h3>
          {(ride.startLabel || ride.endLabel) && (
            <p className="mt-3 text-lg font-semibold text-mist">{[ride.startLabel, ride.endLabel].filter(Boolean).join(' to ')}</p>
          )}
          <dl className="mt-10 flex flex-wrap gap-x-10 gap-y-4">
            {s ? (
              <>
                <Stat k="Distance" v={fmtKm(s.distance)} />
                <Stat k="Out for" v={fmtDuration(s.duration)} />
                <Stat k="Climbed" v={fmtMeters(s.elevationGain)} />
              </>
            ) : (
              <Stat k="Tracks in" v={`${tracksIn} of ${ride.riders.length}`} />
            )}
          </dl>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4 lg:mt-auto lg:pt-10">
            <span className={cx(buttonClass(sketch && !ride.isDemo ? 'primary' : 'secondary', 'md'), 'pointer-events-none')} aria-hidden="true">
              <Icon name={sketch ? 'play' : 'arrowRight'} size={18} bare={!sketch} />
              {sketch ? 'Watch the replay' : 'Open the ride'}
            </span>
            <span className="flex items-center gap-2.5">
              <span className="flex -space-x-1.5">
                {ride.riders.slice(0, 8).map((r) => (
                  <span key={r.id} className="h-6 w-6 rounded-full ring-[2.5px] ring-lane" style={{ background: r.color }} />
                ))}
              </span>
              <span className="text-sm text-mist tnum">{ride.riders.length} riders</span>
            </span>
          </div>
        </div>
        <div className="relative min-h-[260px] lg:min-h-[380px]">
          {sketch ? (
            <RouteSketch sketch={sketch} colors={s!.colors} pad={36} strand={1.6} draw className="absolute inset-0" />
          ) : (
            <div className="absolute inset-0 grid place-items-center p-10">
              <RoadToBe className="w-full max-w-[360px]" />
            </div>
          )}
        </div>
      </div>
      {sketch && <ElevationStrip sketch={sketch} className="h-16 w-full" />}
    </article>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-sm text-fog">{k}</dt>
      <dd className="display mt-1 text-[2rem] leading-none font-bold text-stone tnum">{v}</dd>
    </div>
  );
}

function FirstRide() {
  return (
    <div className="mt-6 flex flex-col items-start gap-6 rounded-[22px] border border-dashed border-gravel px-7 py-7 sm:flex-row sm:items-center sm:px-10">
      <RoadToBe className="w-40 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold text-stone">Your first ride goes here</p>
        <p className="mt-1 text-mist">Name it, send the pass to the group, and everyone’s track lands on one map.</p>
      </div>
      <ButtonLink to="/new" variant="primary" icon="plus">
        Start a ride
      </ButtonLink>
    </div>
  );
}

function RideRow({ ride }: { ride: RideListItem }) {
  const s = ride.summary;
  const sketch = s?.sketch ?? null;
  const to = sketch ? `/r/${ride.id}/replay` : `/r/${ride.id}`;
  const when = rideWhen(ride);
  return (
    <li className="group relative grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-5 gap-y-3 border-b border-kerb py-4 sm:grid-cols-[96px_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
      <div className="relative h-16 overflow-hidden rounded-md bg-shoulder ring-1 ring-white/[0.05]">
        {sketch ? <RouteSketch sketch={sketch} colors={s!.colors} pad={9} strand={0.9} marks={false} className="absolute inset-0" /> : <RoadToBe className="absolute inset-0 m-auto w-[80%]" />}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <Link to={to} className="truncate text-lg font-semibold text-stone after:absolute after:inset-0 after:content-[''] group-hover:underline group-hover:decoration-gravel group-hover:underline-offset-4">
            {ride.name}
          </Link>
          {ride.isDemo && <span className="shrink-0 rounded-full border border-kerb px-2 py-px text-xs text-fog">Example</span>}
        </div>
        <p className="mt-0.5 truncate text-sm text-fog">
          {[ride.startLabel && ride.endLabel ? `${ride.startLabel} to ${ride.endLabel}` : null, when].filter(Boolean).join(', ') || 'No date set'}
        </p>
      </div>
      <div className="col-span-2 flex items-center gap-4 sm:col-span-1">
        <span className="flex -space-x-1.5">
          {ride.riders.slice(0, 8).map((r) => (
            <span key={r.id} title={r.name} className="h-5 w-5 rounded-full border-2 border-tarmac" style={{ background: r.color }} />
          ))}
        </span>
        <span className="text-sm text-mist tnum">
          {s ? `${fmtKm(s.distance)}, ${fmtDuration(s.duration)}` : `${ride.riders.filter((r) => r.points > 0).length} of ${ride.riders.length} tracks in`}
        </span>
      </div>
      <span className={cx('hidden items-center gap-1.5 text-sm font-semibold sm:flex', sketch ? 'text-stone' : 'text-fog')} aria-hidden="true">
        {sketch ? 'Watch replay' : 'Open ride'}
        <Icon name="arrowRight" size={16} bare className="transition-transform group-hover:translate-x-0.5" />
      </span>
    </li>
  );
}

// ---------- how a ride works (a real sequence) ----------

const STEPS = [
  {
    title: 'Start a ride, send the pass',
    body: 'Name the ride and drop the invite in the group chat, or let people scan it at the meetup. Riders join with a name and a colour. No accounts, no app.',
  },
  {
    title: 'Everyone rides with it recording',
    body: 'Each phone records its own track in the browser and uploads as it goes. Forgot? Upload a GPX or TCX from a watch afterwards.',
  },
  {
    title: 'Watch it back together',
    body: 'Every track on one clock, with the story told: the regroups, the chai stops, the big climb, who swept. Then cut a 9:16 reel for the group.',
  },
];

function HowItWorks({ demo, replay }: { demo: RideListItem | null; replay: Replay | null }) {
  const stages = [<PassStage key="pass" demo={demo} />, <PhoneStage key="phone" />, <ReelStage key="reel" demo={demo} replay={replay} />];
  return (
    <section className="mx-auto max-w-6xl px-6 pt-32 sm:px-10" aria-labelledby="how">
      <h2 id="how" className="display text-[clamp(2.4rem,5vw,3.2rem)] font-extrabold">
        How a ride works
      </h2>
      <ol className="relative mt-10 grid gap-14 lg:grid-cols-3 lg:gap-6">
        <span aria-hidden="true" className="absolute top-[calc(31rem+24px+30px)] right-[8%] left-[28px] hidden h-0 border-t-2 border-dashed border-kerb lg:block" />
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex flex-col">
            <div className="relative isolate grid h-[31rem] place-items-center overflow-hidden rounded-[22px] border border-white/[0.05] bg-shoulder px-6" aria-hidden="true">
              <Contours seed={`how-${i}`} className="absolute inset-0 -z-10 h-full w-full text-stone/[0.045]" cols={40} rows={56} />
              {stages[i]}
            </div>
            <div className="mt-6 flex gap-5">
              <div className="milestone relative z-[1] shrink-0 self-start pb-2" style={{ ['--w' as string]: '48px' }} aria-hidden="true">
                <div className="milestone__cap" />
                <div className="milestone__value">{i + 1}</div>
              </div>
              <div className="pt-1">
                <h3 className="text-lg font-semibold text-stone">{s.title}</h3>
                <p className="mt-2 text-mist">{s.body}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function PassStage({ demo }: { demo: RideListItem | null }) {
  if (!demo) return null;
  const organizer = demo.riders[0]?.name ?? null;
  return (
    <div className="w-full max-w-[300px] -rotate-[2.5deg]">
      <RidePass
        ride={demo}
        riders={demo.riders}
        organizer={organizer}
        sketch={demo.summary?.sketch}
        headingLevel={3}
        stub={<QrStub url={`${location.origin}/join/${demo.inviteCode}`} code={demo.inviteCode} />}
      />
    </div>
  );
}

/** A phone mid-ride, drawn from the recorder screen. */
function PhoneStage() {
  return (
    <div className="w-[230px] rounded-[38px] border border-white/10 bg-[#0b0f12] p-2.5 shadow-[var(--shadow-deep)]">
      <div className="relative flex h-[420px] flex-col overflow-hidden rounded-[30px] bg-tarmac px-5 pt-9 pb-5">
        <span className="absolute top-2.5 left-1/2 h-5 w-20 -translate-x-1/2 rounded-full bg-black" />
        <div className="flex items-center gap-2 text-xs text-mist">
          <span className="h-2.5 w-2.5 rounded-full bg-[#3EC5FF]" />
          Recording as <span className="font-semibold text-stone">Meher</span>
          <span className="ml-auto h-2 w-2 animate-[pulse-ring_1.6s_ease-out_infinite] rounded-full bg-signal" />
        </div>
        <div className="display mt-7 text-[3.6rem] leading-none font-extrabold text-stone tnum">1:12:40</div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div>
            <p className="text-[11px] text-fog">Distance</p>
            <p className="display text-[1.6rem] font-bold tnum">31.4 km</p>
          </div>
          <div>
            <p className="text-[11px] text-fog">Points saved</p>
            <p className="display text-[1.6rem] font-bold tnum">4,212</p>
          </div>
        </div>
        <p className="mt-4 flex items-center gap-2 text-xs text-mist">
          <span className="h-2 w-2 rounded-full bg-go" /> Strong GPS, ±6 m
        </p>
        <p className="mt-1.5 flex items-center gap-2 text-xs text-mist">
          <Icon name="check" size={13} bare className="text-go" /> All uploaded
        </p>
        <div className="mt-auto grid grid-cols-2 gap-2">
          <span className="grid h-11 place-items-center rounded-full border border-kerb bg-lane text-sm font-semibold text-stone">Pause</span>
          <span className="grid h-11 place-items-center rounded-full bg-milestone text-sm font-bold text-ink">Finish</span>
        </div>
      </div>
    </div>
  );
}

/** A frame from the reel: the route in everyone's colours, and an award. */
function ReelStage({ demo, replay }: { demo: RideListItem | null; replay: Replay | null }) {
  const sketch = demo?.summary?.sketch;
  const award = replay?.awards.find((a) => a.icon === 'lead') ?? replay?.awards[0];
  const winner = award && replay?.riders.find((r) => r.id === award.riderId);
  return (
    <div className="relative flex h-[440px] w-[248px] rotate-[2deg] flex-col overflow-hidden rounded-[22px] border border-white/10 bg-[#0d1317] shadow-[var(--shadow-deep)]">
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />
      <p className="relative px-5 pt-5 text-xs text-mist">{demo?.name}</p>
      <p className="display relative px-5 text-[1.9rem] font-extrabold text-stone">{demo?.endLabel ?? 'Kasauli'}</p>
      <div className="relative flex-1">
        {sketch && demo?.summary && <RouteSketch sketch={sketch} colors={demo.summary.colors} pad={22} strand={1.2} className="absolute inset-0" />}
      </div>
      {award && winner && (
        <div className="relative m-3 flex items-center gap-3 rounded-[14px] bg-stone/95 px-3.5 py-3 text-ink">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-milestone">
            <Icon name={AWARD_ICON[award.icon]} size={20} strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="display text-[1.35rem] leading-none font-extrabold">{award.title}</p>
            <p className="mt-1 truncate text-xs font-semibold">
              <span style={{ color: winner.color, filter: 'brightness(0.62) saturate(1.4)' }}>{winner.name}</span>
              <span className="text-ink/60">, {award.value}</span>
            </p>
          </div>
        </div>
      )}
      <div className="relative flex items-center justify-between px-4 pb-3 text-[10px] text-fog">
        <span className="flex items-center gap-1.5">
          <Mark size={14} /> convoy
        </span>
        <span>9:16 reel</span>
      </div>
    </div>
  );
}

const PRINCIPLES: { title: string; body: string; art: React.ReactNode }[] = [
  {
    title: 'No speed rankings',
    body: 'Convoy never ranks riders by speed. The awards go to the pathfinder, the sweep, the photographer and whoever waited longest at the meetup.',
    art: (
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['crown', 'Pathfinder'],
            ['helmet', 'Sweep'],
            ['chai', 'Chai connoisseur'],
          ] as [IconName, string][]
        ).map(([icon, t]) => (
          <span key={t} className="flex items-center gap-2 rounded-full border border-white/10 bg-lane py-1.5 pr-3.5 pl-2 text-sm font-semibold text-stone">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-milestone text-ink">
              <Icon name={icon} size={14} strokeWidth={1.9} />
            </span>
            {t}
          </span>
        ))}
      </div>
    ),
  },
  {
    title: 'Homes stay private',
    body: 'The first and last 500 metres of every track are trimmed before anyone sees them, so nobody’s front gate ends up in a replay.',
    art: (
      <svg viewBox="0 0 320 56" className="h-14 w-full max-w-[320px]" fill="none" strokeLinecap="round">
        <path d="M8 40c20 0 26-22 52-22" stroke="#3A4752" strokeWidth={4} strokeDasharray="1 9" />
        <path d="M60 18c40 0 54 26 100 26s56-30 100-30" stroke="#3EC5FF" strokeWidth={4} />
        <path d="M260 14c26 0 36 20 52 20" stroke="#3A4752" strokeWidth={4} strokeDasharray="1 9" />
        <circle cx={8} cy={40} r={5} fill="#11171C" stroke="#3A4752" strokeWidth={2} />
        <circle cx={312} cy={34} r={5} fill="#11171C" stroke="#3A4752" strokeWidth={2} />
        <text x={34} y={54} fill="#8695A1" fontSize={10} textAnchor="middle" fontFamily="Instrument Sans Variable, sans-serif">500 m hidden</text>
        <text x={286} y={54} fill="#8695A1" fontSize={10} textAnchor="middle" fontFamily="Instrument Sans Variable, sans-serif">500 m hidden</text>
      </svg>
    ),
  },
  {
    title: 'You choose to appear',
    body: 'Every rider decides whether their dot shows in the group replay, and can change it later.',
    art: (
      <div className="flex w-full max-w-[320px] items-center gap-3 rounded-full border border-white/10 bg-lane py-2 pr-2 pl-2">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#B6E35A] text-xs font-bold text-[#0d1216]">RO</span>
        <span className="flex-1 text-sm font-semibold text-stone">Show me in the replay</span>
        <span className="relative h-6 w-11 shrink-0 rounded-full bg-stone">
          <span className="absolute top-0.5 right-0.5 h-5 w-5 rounded-full bg-tarmac" />
        </span>
      </div>
    ),
  },
  {
    title: 'Your data stays put',
    body: 'Tracks and photos are stored on the computer running Convoy. Reels are rendered in your own browser, not on a server.',
    art: (
      <div className="flex items-center gap-3 text-sm text-mist">
        <span className="flex items-center gap-2 rounded-md border border-white/10 bg-lane px-3 py-2 font-semibold text-stone">
          <Icon name="layers" size={16} /> data/convoy.db
        </span>
        <span className="h-px w-8 bg-gravel" />
        <span>this computer</span>
      </div>
    ),
  },
];

function Principles() {
  return (
    <section className="mx-auto max-w-6xl px-6 pt-32 pb-28 sm:px-10" aria-labelledby="principles">
      <div className="max-w-xl">
        <h2 id="principles" className="display text-[clamp(2.4rem,5vw,3.2rem)] font-extrabold">
          Built for riding together, not racing
        </h2>
        <p className="mt-4 text-lg text-mist">A replay is a record of the people you rode with. These rules are part of how it’s made.</p>
      </div>
      <dl className="mt-12 grid border-t border-kerb sm:grid-cols-2">
        {PRINCIPLES.map((p, i) => (
          <div key={p.title} className={cx('flex flex-col gap-5 border-b border-kerb py-9 sm:px-8', i % 2 === 0 ? 'sm:border-r sm:pl-0' : 'sm:pr-0')}>
            <div className="flex min-h-14 items-center" aria-hidden="true">
              {p.art}
            </div>
            <div>
              <dt className="text-lg font-semibold text-stone">{p.title}</dt>
              <dd className="mt-1.5 max-w-[46ch] text-mist">{p.body}</dd>
            </div>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-kerb">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-sm text-fog sm:px-10">
        <span className="flex items-center gap-2.5">
          <Mark size={20} />
          <span>Convoy runs on this computer. Ride safe out there.</span>
        </span>
        <span className="flex flex-wrap gap-x-5 gap-y-1">
          <a className="hover:text-stone" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            Map data © OpenStreetMap
          </a>
          <a className="hover:text-stone" href="https://streamlinehq.com" target="_blank" rel="noreferrer">
            Icons by Streamline
          </a>
        </span>
      </div>
    </footer>
  );
}
