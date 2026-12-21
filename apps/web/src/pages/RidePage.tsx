import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { fmtClock, fmtDate, fmtDuration, fmtKm, fmtMeters } from '@convoy/core';
import { api, ApiError, type PhotoDTO, type RideDetail, type RiderDTO } from '../lib/api';
import { forgetRide, membership, riderTokenFor, tokenFor } from '../lib/session';
import { notify } from '../lib/notify';
import { photoForm, preparePhoto } from '../lib/photos';
import { Logo } from '../components/Logo';
import { Avatar, Button, ButtonLink, cx, Field, IconButton, Segmented, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { ColorSwatches } from '../components/ColorSwatches';
import { Confirm, Modal } from '../components/Dialog';
import { Contours } from '../components/Contours';
import { ElevationStrip, RoadToBe, RouteSketch } from '../components/RouteSketch';
import { QrStub, RidePass } from '../components/RidePass';
import { NotFound } from '../App';

export default function RidePage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const [d, setD] = useState<RideDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const m = membership(id);
  const token = tokenFor(id);

  const load = useCallback(
    (signal?: AbortSignal) =>
      api
        .getRide(id, token, signal)
        .then((x) => {
          setD(x);
          document.title = `${x.ride.name} | Convoy`;
        })
        .catch((e) => {
          if ((e as Error).name !== 'AbortError') setError(e as ApiError);
        }),
    [id, token],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    // Tracks arrive while people ride; look again now and then.
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 20_000);
    return () => {
      ac.abort();
      clearInterval(t);
    };
  }, [load]);

  if (error) return error.status === 404 ? <NotFound title="No ride at this address" /> : <NotFound title="The ride didn’t load" body={error.message} />;
  if (!d) return <LobbySkeleton />;

  const admin = d.you.admin;
  const meId = m?.riderId ?? d.you.riderId;
  const fresh = params.get('new') === '1';
  const joined = params.get('joined') === '1';
  const tracksIn = d.riders.filter((r) => r.points > 0).length;
  const r = d.ride;

  const banner = (fresh || joined) && (
    <div className="animate-rise mb-2 flex items-start justify-between gap-4 rounded-lg border border-go/30 bg-[#0f1f1c]/80 px-5 py-4 backdrop-blur-sm">
      <p className="flex items-start gap-3 text-stone">
        <Icon name="check" size={20} bare className="mt-0.5 shrink-0 text-go" />
        {fresh ? 'Your ride is set up. Send the pass to the group, then everyone records on ride day.' : 'You’re in. On ride day, open this page on your phone and tap Record.'}
      </p>
      <IconButton icon="close" bare size="sm" label="Dismiss" tipSide="left" onClick={() => setParams({}, { replace: true })} />
    </div>
  );

  return (
    <div className="min-h-dvh">
      <LobbyHero d={d} meId={meId} tracksIn={tracksIn} banner={banner} />
      <main className="mx-auto max-w-6xl px-6 pb-28 sm:px-10">
        <RidersSection d={d} meId={meId} admin={admin} reload={load} />
        <div className="mt-20 grid gap-16 lg:grid-cols-[minmax(0,1fr)_380px]">
          <PhotosSection d={d} meId={meId} admin={admin} reload={load} />
          <aside className="flex flex-col gap-12">
            {!r.isDemo && d.replay?.summary.sketch && <InviteCard d={d} />}
            {admin && <SettingsCard d={d} reload={load} />}
            {!admin && m && !r.isDemo && <LeaveCard rideId={id} />}
            {r.isDemo && <DemoNote />}
          </aside>
        </div>
      </main>
    </div>
  );
}

function LobbySkeleton() {
  return (
    <div role="status" aria-label="Loading the ride">
      <div className="border-b border-white/[0.05] bg-shoulder">
        <div className="mx-auto max-w-6xl px-6 pt-28 pb-12 sm:px-10">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-4 h-16 w-2/3" />
          <Skeleton className="mt-4 h-6 w-1/3" />
          <Skeleton className="mt-14 h-16" />
        </div>
      </div>
      <div className="mx-auto mt-16 grid max-w-6xl gap-3 px-6 sm:px-10">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
    </div>
  );
}

// ---------- hero ----------

function LobbyHero({ d, meId, tracksIn, banner }: { d: RideDetail; meId: string | null; tracksIn: number; banner: React.ReactNode }) {
  const r = d.ride;
  const s = d.replay?.summary;
  const sketch = s?.sketch ?? null;
  const date = r.date ? fmtDate(Date.parse(`${r.date}T12:00:00`), null) : null;
  const canWatch = !!d.replay || tracksIn > 0;
  const stats = s
    ? [
        { k: 'Distance', v: fmtKm(s.distance) },
        { k: 'Out for', v: fmtDuration(s.duration) },
        { k: 'Climbed', v: fmtMeters(s.elevationGain) },
        { k: 'Riders', v: tracksIn < d.riders.length ? `${tracksIn} of ${d.riders.length}` : String(d.riders.length) },
        { k: 'Photos', v: String(d.photos.length) },
      ]
    : null;

  return (
    <header className="relative overflow-hidden border-b border-white/[0.05] bg-shoulder">
      <Contours seed={r.id} className="absolute inset-0 h-full w-full text-stone/[0.055]" relief={1.15} />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_90%_at_18%_40%,var(--color-shoulder)_20%,transparent_75%)]" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-tarmac/70 to-transparent" />

      <div className="relative mx-auto max-w-6xl px-6 sm:px-10">
        <div className="flex h-20 items-center justify-between gap-4">
          <Logo />
          {r.isDemo ? (
            <span className="rounded-full border border-white/10 bg-tarmac/50 px-3 py-1 text-sm text-mist">Demo ride, read-only</span>
          ) : d.you.admin ? (
            <span className="rounded-full border border-white/10 bg-tarmac/50 px-3 py-1 text-sm text-mist">You’re organizing</span>
          ) : null}
        </div>
        {banner}

        <div className="grid items-center gap-8 pt-6 pb-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:pt-8">
          <div className="min-w-0">
            {date && <p className="text-mist">{date}</p>}
            <h1 className="display mt-2 text-[clamp(2.9rem,7.2vw,5.4rem)] font-extrabold text-stone">{r.name}</h1>
            {(r.startLabel || r.endLabel) && (
              <p className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xl font-semibold text-stone">
                {r.startLabel && <span>{r.startLabel}</span>}
                {r.startLabel && r.endLabel && (
                  <span className="relative h-[3px] w-14 rounded-full bg-[linear-gradient(90deg,var(--color-gravel)_55%,transparent_55%)] bg-[length:10px_3px]" aria-label="to" role="img" />
                )}
                {r.endLabel && <span>{r.endLabel}</span>}
              </p>
            )}
            <div className="mt-9 flex flex-wrap gap-3">
              {canWatch && (
                <ButtonLink to={`/r/${r.id}/replay`} size="lg" variant="primary" icon="play">
                  Watch the replay
                </ButtonLink>
              )}
              {meId && !r.isDemo && (
                <ButtonLink to={`/r/${r.id}/record`} size="lg" variant={canWatch ? 'secondary' : 'primary'}>
                  <span className="h-3 w-3 rounded-full bg-signal shadow-[0_0_0_3px_rgb(255_106_85/0.25)]" aria-hidden="true" />
                  Record my ride
                </ButtonLink>
              )}
            </div>
          </div>

          <div className={cx('relative', (sketch || r.isDemo) && 'h-[260px] sm:h-[320px] lg:h-[380px]')}>
            {!sketch && !r.isDemo ? (
              <div className="lg:pl-4">
                <InviteCard d={d} heading={false} />
              </div>
            ) : sketch ? (
              <RouteSketch
                sketch={sketch}
                colors={s!.colors}
                draw
                strand={1.75}
                pad={28}
                className="h-full w-full"
                label={`Route of ${r.name}${r.startLabel && r.endLabel ? `, ${r.startLabel} to ${r.endLabel}` : ''}`}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-5 text-center">
                <RoadToBe className="w-full max-w-[400px]" />
                <p className="max-w-xs text-mist">
                  {tracksIn === 0 ? 'The route draws itself here when the first track comes in.' : 'Building the route from the tracks that are in.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {stats && sketch && (
          <div className="pb-10">
            <dl className="flex flex-wrap gap-x-12 gap-y-4">
              {stats.map((i) => (
                <div key={i.k}>
                  <dt className="text-sm text-fog">{i.k}</dt>
                  <dd className="display mt-1 text-[2rem] leading-none font-bold text-stone tnum">{i.v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-7">
              <ElevationStrip sketch={sketch} className="h-16 w-full" />
              <div className="mt-2 flex justify-between text-xs text-fog">
                <span>{r.startLabel ?? 'Start'}</span>
                <span className="tnum">Highest point {fmtMeters(sketch.maxEle)}</span>
                <span>{r.endLabel ?? 'Finish'}</span>
              </div>
            </div>
            {!d.replay!.fresh && <p className="mt-4 text-sm text-fog">New tracks came in. The replay updates in a moment.</p>}
          </div>
        )}
      </div>
    </header>
  );
}

function DemoNote() {
  return (
    <section className="rounded-lg border border-white/[0.06] bg-shoulder p-6">
      <h2 className="text-lg font-semibold text-stone">This is the demo ride</h2>
      <p className="mt-2 text-sm text-mist">Six riders, generated on this computer. Download any rider’s GPX to try an upload, or start a ride of your own.</p>
      <ButtonLink to="/new" variant="secondary" size="sm" icon="plus" className="mt-5">
        Start a ride
      </ButtonLink>
    </section>
  );
}

// ---------- riders ----------

function trackLine(r: RiderDTO, tz: string | null) {
  if (!r.points) return 'No track yet';
  const span = r.firstT && r.lastT ? `${fmtClock(r.firstT, tz)} to ${fmtClock(r.lastT, tz)}` : null;
  if (r.source === 'file') return span ? `File, ${span}` : 'From a file';
  return span ?? 'Recorded';
}

/** Minutes east of UTC for a zone at a moment. */
function zoneOffset(t: number, tz: string | null): number {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz ?? undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(t)
        .map((x) => [x.type, Number(x.value)]),
    );
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000) / 60_000);
  } catch {
    return -new Date(t).getTimezoneOffset();
  }
}

/** Clock ticks on whole quarter, half or full hours in the ride's zone. */
function clockTicks(t0: number, t1: number, tz: string | null) {
  const span = (t1 - t0) / 60_000;
  const step = [15, 30, 60, 120, 180, 360].find((m) => span / m <= 7) ?? 720;
  const off = zoneOffset(t0, tz);
  const first = Math.ceil((t0 / 60_000 + off) / step) * step - off;
  const out: number[] = [];
  for (let m = first; m * 60_000 <= t1; m += step) out.push(m * 60_000);
  return out;
}

function RidersSection({ d, meId, admin, reload }: { d: RideDetail; meId: string | null; admin: boolean; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<RiderDTO | null>(null);
  const [clearing, setClearing] = useState<RiderDTO | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<RiderDTO | null>(null);
  const id = d.ride.id;
  const tz = d.ride.timezone;
  const demo = d.ride.isDemo;
  const tokenAs = (riderId: string) => (riderId === meId ? (riderTokenFor(id) ?? tokenFor(id)) : tokenFor(id));

  const pickFile = (r: RiderDTO) => {
    target.current = r;
    fileRef.current?.click();
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    const r = target.current;
    if (!f || !r) return;
    setBusy(r.id);
    try {
      const res = await api.uploadTrack(id, r.id, tokenAs(r.id)!, f);
      notify(`Added ${res.points.toLocaleString('en-IN')} points to ${r.name}’s track`, 'success');
      await reload();
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const timed = d.riders.filter((r) => r.points > 0 && r.firstT && r.lastT);
  const t0 = timed.length ? Math.min(...timed.map((r) => r.firstT!)) : 0;
  const t1 = timed.length ? Math.max(...timed.map((r) => r.lastT!)) : 0;
  const span = Math.max(1, t1 - t0);
  const ticks = timed.length ? clockTicks(t0, t1, tz) : [];
  const pct = (t: number) => `${((t - t0) / span) * 100}%`;

  return (
    <section aria-labelledby="riders-h" className="mt-16">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h2 id="riders-h" className="display text-[2.4rem] font-extrabold">
          Riders <span className="text-fog tnum">{d.riders.length}</span>
        </h2>
        <p className="pb-1.5 text-sm text-fog">{timed.length ? 'When each phone was recording' : 'Tracks show here as they come in'}</p>
      </div>
      <input ref={fileRef} type="file" accept=".gpx,.tcx,application/gpx+xml,application/xml,text/xml" className="sr-only" tabIndex={-1} onChange={onFile} aria-hidden="true" />

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto]">
        {ticks.length > 0 && (
          <div className="col-span-3 hidden grid-cols-subgrid sm:grid" aria-hidden="true">
            <span />
            <div className="relative h-6">
              {ticks.map((t) => (
                <span key={t} className="absolute -translate-x-1/2 text-xs text-fog tnum" style={{ left: pct(t) }}>
                  {fmtClock(t, tz)}
                </span>
              ))}
            </div>
          </div>
        )}
        <ul className="col-span-2 grid grid-cols-subgrid border-t border-kerb sm:col-span-3">
          {d.riders.map((r) => {
            const mine = r.id === meId;
            const can = !demo && (mine || admin);
            if (editing === r.id)
              return (
                <li key={r.id} className="col-span-full border-b border-kerb py-4">
                  <EditRider
                    rideId={id}
                    rider={r}
                    token={tokenAs(r.id)!}
                    taken={d.riders.filter((x) => x.id !== r.id).map((x) => x.color)}
                    onDone={async () => {
                      setEditing(null);
                      await reload();
                    }}
                  />
                </li>
              );
            const has = r.points > 0 && r.firstT && r.lastT;
            return (
              <li key={r.id} className="group col-span-full grid grid-cols-subgrid items-center gap-y-2 border-b border-kerb py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={r.name} color={r.color} size={36} initials={r.name.slice(0, 2).toUpperCase()} />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-semibold text-stone">
                      <span className="truncate">{r.name}</span>
                      {mine && <span className="shrink-0 rounded-full bg-lane px-2 py-px text-xs font-semibold text-mist">You</span>}
                      {r.isOrganizer && (
                        <Icon name="flag" size={14} className="shrink-0 text-fog" aria-label="Organizer" role="img" aria-hidden={false} />
                      )}
                      {!r.visible && <Icon name="eye" size={14} className="shrink-0 text-fog" aria-label="Hidden from the replay" role="img" aria-hidden={false} />}
                    </p>
                    <p className="truncate text-xs text-fog">{trackLine(r, tz)}</p>
                  </div>
                </div>

                <div className="relative col-span-2 h-7 sm:col-span-1 sm:row-auto max-sm:order-last">
                  {ticks.map((t) => (
                    <span key={t} className="absolute inset-y-0 hidden w-px bg-white/[0.045] sm:block" style={{ left: pct(t) }} aria-hidden="true" />
                  ))}
                  {has && timed.length ? (
                    <span
                      className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full"
                      style={{ left: pct(r.firstT!), width: `max(6px, ${((r.lastT! - r.firstT!) / span) * 100}%)`, background: r.color, boxShadow: `0 0 14px ${r.color}40` }}
                      title={`${r.name}: ${fmtClock(r.firstT!, tz)} to ${fmtClock(r.lastT!, tz)}, ${r.points.toLocaleString('en-IN')} points`}
                    />
                  ) : (
                    <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[linear-gradient(90deg,var(--color-gravel)_50%,transparent_50%)] bg-[length:8px_1px]" aria-hidden="true" />
                  )}
                </div>

                <div className="flex items-center justify-end gap-0.5">
                  {can && (
                    <>
                      <IconButton icon="upload" size="sm" label={r.points ? `Replace ${r.name}’s track with a GPX file` : `Upload a GPX file for ${r.name}`} onClick={() => pickFile(r)} busy={busy === r.id} />
                      <IconButton icon="pencil" size="sm" label={`Edit ${r.name}`} onClick={() => setEditing(r.id)} />
                      {r.points > 0 && <IconButton icon="trash" size="sm" label={`Clear ${r.name}’s track`} onClick={() => setClearing(r)} />}
                      {admin && !r.isOrganizer && <IconButton icon="close" bare size="sm" label={`Remove ${r.name}`} onClick={() => setRemoving(r)} />}
                    </>
                  )}
                  {demo && r.points > 0 && (
                    <a href={`/api/rides/${id}/riders/${r.id}/gpx`} className="flex items-center gap-1.5 rounded-sm px-2 py-1 text-sm text-fog hover:text-stone">
                      <Icon name="download" size={16} /> GPX
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {admin && !demo && <BulkImport rideId={id} reload={reload} />}

      <Confirm
        open={!!removing}
        title={`Remove ${removing?.name} from the ride?`}
        body={`Their track and photos are deleted and they drop out of the replay. They can join again with the invite.`}
        action={`Remove ${removing?.name}`}
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          try {
            await api.removeRider(id, removing!.id, tokenFor(id)!);
            notify(`Removed ${removing!.name}`, 'success');
            await reload();
          } catch (e) {
            notify((e as Error).message, 'error');
          }
        }}
      />
      <Confirm
        open={!!clearing}
        title={`Clear ${clearing?.name}’s track?`}
        body="Every point recorded or uploaded for this rider is deleted. The rider stays in the ride."
        action="Clear track"
        onClose={() => setClearing(null)}
        onConfirm={async () => {
          try {
            await api.clearTrack(id, clearing!.id, tokenAs(clearing!.id)!);
            notify(`Cleared ${clearing!.name}’s track`, 'success');
            await reload();
          } catch (e) {
            notify((e as Error).message, 'error');
          }
        }}
      />
    </section>
  );
}

function EditRider({ rideId, rider, token, taken, onDone }: { rideId: string; rider: RiderDTO; token: string; taken: string[]; onDone: () => void }) {
  const [name, setName] = useState(rider.name);
  const [color, setColor] = useState(rider.color);
  const [visible, setVisible] = useState(rider.visible);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-5 rounded-md bg-shoulder p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return setErr('Add a name.');
        setBusy(true);
        try {
          await api.updateRider(rideId, rider.id, token, { name: name.trim(), color, visible });
          notify('Saved', 'success');
          onDone();
        } catch (x) {
          setErr((x as Error).message);
          setBusy(false);
        }
      }}
      onKeyDown={(e) => e.key === 'Escape' && onDone()}
    >
      <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} error={err} maxLength={32} autoFocus />
      <ColorSwatches value={color} onChange={setColor} taken={taken} label="Colour" />
      <Switch checked={visible} onChange={setVisible} label="Show in the group replay" hint="When off, this rider’s dot and track are left out." />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          Save rider
        </Button>
      </div>
    </form>
  );
}

function BulkImport({ rideId, reload }: { rideId: string; reload: () => Promise<void> }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ file: string; rider?: RiderDTO; error?: string }[] | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const send = async (files: File[]) => {
    const ok = files.filter((f) => /\.(gpx|tcx)$/i.test(f.name));
    if (!ok.length) return notify('Choose GPX or TCX files.', 'error');
    setBusy(true);
    try {
      const res = await api.importTracks(rideId, tokenFor(rideId)!, ok);
      setResults(res.results);
      await reload();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void send([...e.dataTransfer.files]);
  };
  return (
    <div className="mt-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cx('flex flex-wrap items-center gap-4 rounded-lg border border-dashed px-5 py-4 transition-colors', over ? 'border-milestone bg-milestone/5' : 'border-gravel')}
      >
        <Icon name="file" size={24} className="text-fog" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-stone">Add riders from files</p>
          <p className="text-sm text-mist">Drop the group’s GPX or TCX files here, one per rider. Each file becomes a rider named after the file.</p>
        </div>
        <Button size="sm" icon="upload" busy={busy} onClick={() => ref.current?.click()}>
          Choose files
        </Button>
        <input ref={ref} type="file" multiple accept=".gpx,.tcx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { void send([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
      {results && (
        <ul className="mt-3 flex flex-col gap-1 text-sm" aria-live="polite">
          {results.map((r) => (
            <li key={r.file} className={cx('flex items-center gap-2', r.error ? 'text-signal' : 'text-mist')}>
              <Icon name={r.error ? 'warning' : 'check'} size={15} bare className="shrink-0" />
              {r.error ? r.error : `${r.file}: added ${r.rider?.name}, ${r.rider?.points.toLocaleString('en-IN')} points`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- photos ----------

function PhotosSection({ d, meId, admin, reload }: { d: RideDetail; meId: string | null; admin: boolean; reload: () => Promise<void> }) {
  const id = d.ride.id;
  const [queue, setQueue] = useState<{ name: string; state: 'wait' | 'busy' | 'done' | 'error'; error?: string }[]>([]);
  const [view, setView] = useState<PhotoDTO | null>(null);
  const [del, setDel] = useState<PhotoDTO | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const riders = new Map(d.riders.map((r) => [r.id, r]));
  const canAdd = !!meId && !d.ride.isDemo;
  const token = riderTokenFor(id) ?? tokenFor(id);

  const add = async (files: File[]) => {
    if (!files.length || !token) return;
    const q = files.map((f) => ({ name: f.name, state: 'wait' as const }));
    setQueue(q);
    let ok = 0;
    let unplaced = 0;
    for (let i = 0; i < files.length; i++) {
      setQueue((s) => s.map((x, j) => (j === i ? { ...x, state: 'busy' } : x)));
      try {
        const p = await preparePhoto(files[i]);
        await api.uploadPhoto(id, token, photoForm(p));
        ok++;
        if (!p.located) unplaced++;
        setQueue((s) => s.map((x, j) => (j === i ? { ...x, state: 'done' } : x)));
      } catch (e) {
        setQueue((s) => s.map((x, j) => (j === i ? { ...x, state: 'error', error: (e as Error).message } : x)));
      }
    }
    if (ok) {
      notify(ok === 1 ? 'Photo added to the ride' : `${ok} photos added to the ride`, 'success');
      if (unplaced)
        notify(
          `${unplaced === 1 ? 'One photo has' : `${unplaced} photos have`} no time or place saved inside, so the map uses the file’s date. Photos straight from the phone camera work best.`,
        );
      await reload();
    }
    setTimeout(() => setQueue((s) => s.filter((x) => x.state === 'error')), 2500);
  };

  return (
    <section aria-labelledby="photos-h">
      <div className="flex items-end justify-between gap-4">
        <h2 id="photos-h" className="display text-[2.4rem] font-extrabold">
          Photos <span className="text-fog tnum">{d.photos.length}</span>
        </h2>
        {canAdd && (
          <Button size="sm" icon="camera" onClick={() => ref.current?.click()}>
            Add photos
          </Button>
        )}
        <input ref={ref} type="file" multiple accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
      {queue.length > 0 && (
        <ul className="mt-4 flex flex-col gap-1 text-sm" aria-live="polite">
          {queue.map((q, i) => (
            <li key={i} className={cx('flex items-center gap-2', q.state === 'error' ? 'text-signal' : 'text-mist')}>
              {q.state === 'busy' ? <Spinner className="h-3.5 w-3.5" /> : <Icon name={q.state === 'error' ? 'warning' : q.state === 'done' ? 'check' : 'clock'} size={15} bare />}
              {q.error ?? q.name}
            </li>
          ))}
        </ul>
      )}
      {d.photos.length === 0 ? (
        <div className="mt-5 flex items-start gap-4 rounded-lg border border-kerb px-5 py-5">
          <Icon name="image" size={24} className="mt-0.5 shrink-0 text-fog" />
          <div>
            <p className="text-stone">No photos yet.</p>
            <p className="mt-1 text-sm text-mist">
              Photos land on the map where they were taken, using the time and location saved in the photo. They’re resized on your phone before upload.
            </p>
            {canAdd && (
              <Button size="sm" variant="secondary" icon="camera" className="mt-4" onClick={() => ref.current?.click()}>
                Add photos
              </Button>
            )}
          </div>
        </div>
      ) : (
        <ul className="mt-6 grid auto-rows-[9.5rem] grid-flow-dense grid-cols-2 gap-2.5 sm:auto-rows-[11rem] sm:grid-cols-4">
          {d.photos.map((p, i) => {
            const r = riders.get(p.riderId);
            const mine = p.riderId === meId;
            const big = i === 0;
            return (
              <li key={p.id} className={cx('group relative overflow-hidden rounded-md bg-lane', tileSpan(i, d.photos.length))}>
                <button type="button" onClick={() => setView(p)} className="block h-full w-full cursor-zoom-in" aria-label={`Open photo${p.caption ? `: ${p.caption}` : ''}`}>
                  <img src={big ? p.url : p.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-3 pt-10 pb-2.5 text-left">
                    {r && <span className="mb-1 h-2 w-2 shrink-0 rounded-full ring-2 ring-black/30" style={{ background: r.color }} />}
                    <span className={cx('min-w-0 flex-1 truncate font-semibold text-stone', big ? 'text-base' : 'text-sm')}>{p.caption ?? r?.name ?? 'Photo'}</span>
                    {p.takenAt && <span className="shrink-0 text-xs text-mist tnum">{fmtClock(p.takenAt, d.ride.timezone)}</span>}
                  </span>
                </button>
                {!d.ride.isDemo && (mine || admin) && (
                  <IconButton
                    icon="trash"
                    size="sm"
                    tone="float"
                    label="Delete photo"
                    onClick={() => setDel(p)}
                    className="absolute top-2 right-2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Modal open={!!view} onClose={() => setView(null)} label="Photo" className="m-auto max-w-none bg-transparent p-0 backdrop:bg-[#080b0e]/90">
        {view && (
          <figure className="flex flex-col items-center gap-3">
            <img src={view.url} alt={view.caption ?? 'Ride photo'} className="max-h-[82dvh] max-w-[92vw] rounded-md object-contain" />
            <figcaption className="flex items-center gap-4 text-stone">
              {view.caption}
              <Button size="sm" variant="ghost" onClick={() => setView(null)} autoFocus>
                Close
              </Button>
            </figcaption>
          </figure>
        )}
      </Modal>
      <Confirm
        open={!!del}
        title="Delete this photo?"
        body="It comes off the map and out of the replay for everyone."
        action="Delete photo"
        onClose={() => setDel(null)}
        onConfirm={async () => {
          try {
            await api.deletePhoto(id, del!.id, (del!.riderId === meId ? riderTokenFor(id) : null) ?? tokenFor(id)!);
            notify('Photo deleted', 'success');
            await reload();
          } catch (e) {
            notify((e as Error).message, 'error');
          }
        }}
      />
    </section>
  );
}

/**
 * The first photo is large; some of the rest go wide so every row ends flush,
 * on four columns and on two.
 */
function tileSpan(i: number, n: number) {
  if (n === 1) return 'col-span-2 row-span-2 sm:col-span-4';
  if (n === 2) return 'col-span-2 row-span-2';
  if (i === 0) return 'col-span-2 row-span-2';
  const wide = (4 - ((n - 1) % 4)) % 4;
  return i - 1 < wide ? 'col-span-2' : '';
}

// ---------- invite ----------

function InviteCard({ d, heading = true }: { d: RideDetail; heading?: boolean }) {
  const r = d.ride;
  const url = `${location.origin}/join/${r.inviteCode}`;
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  const organizer = d.riders.find((x) => x.isOrganizer)?.name ?? null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify('Invite link copied', 'success');
    } catch {
      notify('Couldn’t reach the clipboard. Select the link and copy it.', 'error');
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: `Join ${r.name} on Convoy`, url });
    } catch {
      /* dismissed */
    }
  };
  return (
    <section aria-labelledby="invite-h">
      <h2 id="invite-h" className={heading ? 'text-lg font-semibold text-stone' : 'sr-only'}>
        Invite the group
      </h2>
      {heading && <p className="mt-1 text-sm text-mist">Anyone with the link, or the QR code, can join and add their track.</p>}
      <RidePass
        className={heading ? 'mt-5' : undefined}
        ride={r}
        riders={d.riders}
        organizer={organizer}
        sketch={d.replay?.summary.sketch}
        headingLevel={3}
        stub={<QrStub url={url} code={r.inviteCode} />}
      />
      <div className="mt-6 flex items-center gap-1 rounded-md border border-kerb bg-shoulder py-1.5 pr-1.5 pl-3.5">
        <span className="min-w-0 flex-1 truncate text-sm text-stone select-all">{url.replace(/^https?:\/\//, '')}</span>
        <IconButton icon="copy" size="sm" label="Copy invite link" onClick={copy} />
        {'share' in navigator && <IconButton icon="share" size="sm" label="Share invite" onClick={share} />}
      </div>
      {local && (
        <p className="mt-4 flex items-start gap-2 text-sm text-fog">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          Other phones can’t open localhost. Run npm run dev:https and share the network address it prints.
        </p>
      )}
    </section>
  );
}

// ---------- settings (organizer) ----------

function SettingsCard({ d, reload }: { d: RideDetail; reload: () => Promise<void> }) {
  const r = d.ride;
  const nav = useNavigate();
  const [name, setName] = useState(r.name);
  const [from, setFrom] = useState(r.startLabel ?? '');
  const [to, setTo] = useState(r.endLabel ?? '');
  const [trim, setTrim] = useState(r.options.privacyTrimMeters ?? 500);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const token = tokenFor(r.id)!;
  const dirty = name !== r.name || from !== (r.startLabel ?? '') || to !== (r.endLabel ?? '') || trim !== (r.options.privacyTrimMeters ?? 500);

  const save = async () => {
    setBusy(true);
    try {
      await api.updateRide(r.id, token, { name: name.trim() || r.name, startLabel: from.trim(), endLabel: to.trim(), privacyTrimMeters: trim });
      notify('Ride settings saved', 'success');
      await reload();
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="settings-h" className="flex flex-col gap-5">
      <h2 id="settings-h" className="text-lg font-semibold text-stone">
        Ride settings
      </h2>
      <Field label="Ride name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" value={from} onChange={(e) => setFrom(e.target.value)} maxLength={40} />
        <Field label="To" value={to} onChange={(e) => setTo(e.target.value)} maxLength={40} />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold text-mist" id="trim-l">
          Hide the ends of every track
        </span>
        <Segmented
          label="Privacy trim at both ends of each track"
          value={trim}
          onChange={setTrim}
          options={[
            { value: 0, label: 'Off' },
            { value: 250, label: '250 m' },
            { value: 500, label: '500 m' },
            { value: 1000, label: '1 km' },
          ]}
        />
        <p className="text-sm text-fog">Keeps riders’ homes out of the replay. 500 m suits most neighbourhoods.</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Button variant="danger" size="sm" icon="trash" onClick={() => setDeleting(true)}>
          Delete ride
        </Button>
        <Button variant={dirty ? 'primary' : 'secondary'} size="sm" disabled={!dirty} busy={busy} onClick={save}>
          Save settings
        </Button>
      </div>
      <Confirm
        open={deleting}
        title={`Delete ${r.name}?`}
        body="Every track, photo and the replay are deleted for everyone. This can’t be undone."
        action="Delete ride"
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          try {
            await api.deleteRide(r.id, token);
            forgetRide(r.id);
            notify(`Deleted ${r.name}`, 'success');
            nav('/');
          } catch (e) {
            notify((e as Error).message, 'error');
          }
        }}
      />
    </section>
  );
}

function LeaveCard({ rideId }: { rideId: string }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <section className="text-sm text-fog">
      <button type="button" className="underline decoration-gravel underline-offset-4 hover:text-stone" onClick={() => setOpen(true)}>
        Remove this ride from this browser
      </button>
      <Confirm
        open={open}
        title="Remove this ride from this browser?"
        body="Your track stays with the ride. You’ll need the invite link to get back in, as a new rider."
        action="Remove from browser"
        onClose={() => setOpen(false)}
        onConfirm={() => {
          forgetRide(rideId);
          nav('/');
        }}
      />
    </section>
  );
}
