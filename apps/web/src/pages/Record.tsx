import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { fmtKm } from '@convoy/core';
import { api, type RideDetail } from '../lib/api';
import { membership } from '../lib/session';
import { notify } from '../lib/notify';
import { Recorder } from '../lib/recorder';
import { Button, ButtonLink, cx, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';
import { Mark } from '../components/Logo';
import { NotFound } from '../App';

function clock(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}

export default function Record() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const m = membership(id);
  const [detail, setDetail] = useState<RideDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rec = useMemo(() => (m ? new Recorder(id, m.riderId, m.riderToken) : null), [id, m?.riderId, m?.riderToken]);
  const stats = useSyncExternalStore(
    (fn) => (rec ? rec.subscribe(fn) : () => {}),
    () => rec?.stats ?? null,
  );
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    const ac = new AbortController();
    const load = () =>
      api
        .getRide(id, m?.riderToken, ac.signal)
        .then((d) => {
          setDetail(d);
          document.title = `Record ${d.ride.name} | Convoy`;
        })
        .catch((e) => (e as Error).name !== 'AbortError' && setErr((e as Error).message));
    void load();
    // Who else is recording changes as the group sets off; look again now and then.
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 30_000);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [id, m?.riderToken]);

  useEffect(() => {
    if (!rec) return;
    void rec.load();
    return () => rec.destroy();
  }, [rec]);

  // Leaving mid-ride loses nothing, but say so.
  useEffect(() => {
    if (stats?.state !== 'recording') return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, [stats?.state]);

  if (!m) {
    return (
      <NotFound
        title="Join the ride to record"
        body="Recording belongs to a rider. Open the invite link from the organizer on this phone, then come back here."
      />
    );
  }
  if (err) return <NotFound title="The ride didn’t load" body={err} />;

  const me = detail?.riders.find((r) => r.id === m.riderId);
  const s = stats;
  const recording = s?.state === 'recording' || s?.state === 'starting';
  const acc = s?.lastFix?.acc;
  const gps = !s?.lastFix ? null : acc == null ? 'GPS fix' : acc <= 12 ? `Strong GPS, ±${Math.round(acc)} m` : acc <= 35 ? `Fair GPS, ±${Math.round(acc)} m` : `Weak GPS, ±${Math.round(acc)} m`;

  const finish = async () => {
    if (!rec) return;
    setFinishing(true);
    const ok = await rec.finish();
    setFinishing(false);
    if (ok) {
      notify('Track uploaded. The replay will include it.', 'success');
      nav(`/r/${id}`);
    } else notify('Some points are still on this phone. They’ll upload when you’re back online.', 'error');
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-16 items-center gap-3 border-b border-kerb px-5">
        <Link to={`/r/${id}`} className="flex min-w-0 items-center gap-3 rounded-sm" aria-label="Back to the ride">
          <Icon name="arrowLeft" size={20} bare className="shrink-0 text-mist" />
          <Mark size={22} />
          <span className="truncate font-semibold text-stone">{detail?.ride.name ?? ' '}</span>
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 pt-10 pb-10">
        {!detail || !s ? (
          <div className="flex flex-col gap-4" role="status" aria-label="Loading">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              {me && <span className="h-3.5 w-3.5 rounded-full" style={{ background: me.color }} />}
              <p className="text-mist">
                {recording ? 'Recording' : s.state === 'paused' ? 'Paused' : 'Ready to record'} as <span className="font-semibold text-stone">{me?.name ?? 'you'}</span>
              </p>
              {recording && <span className="ml-auto h-2.5 w-2.5 animate-[pulse-ring_1.6s_ease-out_infinite] rounded-full bg-signal" aria-hidden="true" />}
            </div>

            <div className="mt-8" aria-live="off">
              <div className="display text-[5.6rem] leading-none font-extrabold text-stone tnum">{clock(s.elapsed)}</div>
              <dl className="mt-6 grid grid-cols-2 gap-6">
                <div>
                  <dt className="text-sm text-fog">Distance on this phone</dt>
                  <dd className="display mt-1 text-[2.2rem] font-bold tnum">{fmtKm(s.distance, 1)}</dd>
                </div>
                <div>
                  <dt className="text-sm text-fog">Points saved</dt>
                  <dd className="display mt-1 text-[2.2rem] font-bold tnum">{s.kept.toLocaleString('en-IN')}</dd>
                  <dd className="text-sm text-mist tnum">{s.pending ? `${s.pending.toLocaleString('en-IN')} waiting to upload` : s.uploaded ? 'All uploaded' : ' '}</dd>
                </div>
              </dl>
            </div>

            <TheGroup detail={detail} meId={m.riderId} />

            <div className="mt-6 flex flex-col gap-2 text-sm">
              {gps && (
                <p className="flex items-center gap-2 text-mist">
                  <span className={cx('h-2 w-2 rounded-full', acc != null && acc > 35 ? 'bg-signal' : acc != null && acc > 12 ? 'bg-milestone' : 'bg-go')} />
                  {gps}
                </p>
              )}
              {recording && (
                <p className="flex items-center gap-2 text-mist">
                  <Icon name={s.wakeLock ? 'check' : 'info'} size={16} bare={s.wakeLock} className={cx('shrink-0', s.wakeLock ? 'text-go' : 'text-fog')} />
                  {s.wakeLock ? 'The screen stays on while recording' : 'Keep the screen on yourself; this browser can’t hold it awake'}
                </p>
              )}
              {s.error && (
                <p role="alert" className="flex items-start gap-2 text-signal">
                  <Icon name="warning" size={16} className="mt-0.5 shrink-0" />
                  {s.error}
                </p>
              )}
              {s.uploadError && <p className="text-mist">{s.uploadError}</p>}
            </div>

            <div className="mt-auto flex flex-col gap-3 pt-10">
              {detail.ride.isDemo ? (
                <>
                  <p className="text-mist">The demo ride is read-only.</p>
                  <ButtonLink to="/new" variant="primary" size="lg">
                    Start your own ride
                  </ButtonLink>
                </>
              ) : !recording ? (
                <>
                  <button
                    type="button"
                    onClick={() => rec?.start()}
                    className="flex h-16 items-center justify-center gap-3 rounded-full bg-milestone text-lg font-bold text-ink transition-transform active:scale-[0.98]"
                  >
                    <span className="h-4 w-4 rounded-full bg-signal ring-2 ring-ink/80" aria-hidden="true" />
                    {s.state === 'paused' ? 'Resume recording' : 'Record'}
                  </button>
                  {s.state === 'paused' && (
                    <Button size="lg" onClick={finish} busy={finishing}>
                      Finish and upload
                    </Button>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Button size="lg" onClick={() => rec?.pause()}>
                    Pause
                  </Button>
                  <Button size="lg" variant="primary" onClick={finish} busy={finishing}>
                    Finish
                  </Button>
                </div>
              )}
              <p className="mt-3 text-sm leading-relaxed text-fog">
                Phones stop web pages from reading GPS when the screen locks. Keep this tab in front with the screen on and the phone on charge, or record on a watch and upload the GPX later.
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

/** The rest of the group: who's recording right now, by when their last point came in. */
function TheGroup({ detail, meId }: { detail: RideDetail; meId: string }) {
  const others = detail.riders.filter((r) => r.id !== meId);
  if (!others.length) return null;
  const now = Date.now();
  const live = others.filter((r) => r.lastT && now - r.lastT < 3 * 60_000);
  const names = live.map((r) => r.name);
  const line = !live.length
    ? 'Nobody else is recording yet.'
    : names.length <= 2
      ? `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} recording.`
      : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more are recording.`;
  return (
    <section className="mt-9 rounded-lg border border-white/[0.06] bg-shoulder px-4 py-4" aria-label="The group">
      <div className="flex flex-wrap gap-2.5">
        {others.map((r) => {
          const on = live.includes(r);
          return (
            <span key={r.id} className="relative" title={`${r.name}${on ? ', recording' : ''}`}>
              <span
                className={cx('grid h-9 w-9 place-items-center rounded-full text-xs font-bold text-[#0d1216] transition-opacity', !on && 'opacity-35')}
                style={{ background: r.color }}
              >
                {r.name.slice(0, 2).toUpperCase()}
              </span>
              {on && <span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-shoulder bg-signal" />}
            </span>
          );
        })}
      </div>
      <p className="mt-3 text-sm text-mist">{line}</p>
    </section>
  );
}
