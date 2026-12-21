import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { RIDER_COLORS } from '@convoy/core';
import { api } from '../lib/api';
import { riderPrefs, saveMembership, saveRiderPrefs } from '../lib/session';
import { Logo } from '../components/Logo';
import { Button, Field } from '../components/ui';
import { ColorSwatches } from '../components/ColorSwatches';
import { Contours } from '../components/Contours';
import { PendingStub, RidePass } from '../components/RidePass';

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function suggestName(date: string) {
  const d = new Date(`${date}T12:00:00`);
  const day = d.toLocaleDateString('en-IN', { weekday: 'long' });
  const h = new Date().getHours();
  return h < 11 ? `${day} morning ride` : `${day} ride`;
}

export default function NewRide() {
  const nav = useNavigate();
  const prefs = riderPrefs();
  const [date, setDate] = useState(today());
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [you, setYou] = useState(prefs.name ?? '');
  const [color, setColor] = useState<string>(prefs.color ?? RIDER_COLORS[0].hex);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tzName =
    new Intl.DateTimeFormat('en-IN', { timeZoneName: 'long' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? tz.replace(/_/g, ' ');

  useEffect(() => {
    document.title = 'Start a ride | Convoy';
  }, []);

  const placeholderName = suggestName(date);
  const youError = touched.you && !you.trim() ? 'Add your name so the group knows whose dot is whose.' : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ you: true });
    if (!you.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.createRide({
        name: name.trim() || placeholderName,
        startLabel: from.trim() || undefined,
        endLabel: to.trim() || undefined,
        date,
        timezone: tz,
        organizer: { name: you.trim(), color },
      });
      saveMembership({ rideId: res.ride.id, riderId: res.rider.id, riderToken: res.riderToken, adminToken: res.adminToken });
      saveRiderPrefs({ name: you.trim(), color });
      nav(`/r/${res.ride.id}?new=1`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const pass = (
    <RidePass
      ride={{ id: 'new-ride', name: name.trim() || placeholderName, startLabel: from.trim() || null, endLabel: to.trim() || null, date }}
      riders={[{ id: 'you', name: you.trim() || 'You', color }]}
      organizer={you.trim() || 'You'}
      stub={<PendingStub />}
      headingLevel={3}
    />
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="px-6 sm:px-10 lg:pl-[max(2.5rem,calc((100vw-72rem)/2+2.5rem))]">
        <div className="flex h-20 items-center">
          <Logo />
        </div>
        <form onSubmit={submit} className="flex max-w-xl flex-col gap-9 pt-6 pb-24" noValidate>
          <div>
            <h1 className="display text-[clamp(2.8rem,6vw,3.8rem)] font-extrabold">Start a ride</h1>
            <p className="mt-3 max-w-md text-lg text-mist">Name it, say where you’re headed, and you get an invite for the group chat.</p>
          </div>

          <fieldset className="flex flex-col gap-5">
            <legend className="sr-only">The ride</legend>
            <Field label="Ride name" value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholderName} maxLength={80} hint="Leave it blank to use the suggestion." />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Starting from" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Chandigarh" maxLength={40} />
              <Field label="Riding to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Kasauli" maxLength={40} hint="Shown on the milestone." />
            </div>
            <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value || today())} hint={`Times show in ${tzName}.`} />
          </fieldset>

          <fieldset className="flex flex-col gap-5 border-t border-kerb pt-8">
            <legend className="float-left text-lg font-semibold text-stone">You, the organizer</legend>
            <Field
              label="Your name"
              value={you}
              onChange={(e) => setYou(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, you: true }))}
              error={youError}
              autoComplete="given-name"
              maxLength={32}
              required
            />
            <ColorSwatches value={color} onChange={setColor} />
          </fieldset>

          <div className="lg:hidden">
            <p className="mb-4 text-sm text-fog">Your ride pass</p>
            {pass}
          </div>

          {err && (
            <p role="alert" className="text-signal">
              {err}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" size="lg" busy={busy}>
              Create ride
            </Button>
          </div>
        </form>
      </div>

      <aside className="relative hidden overflow-hidden border-l border-white/[0.05] bg-shoulder lg:block" aria-label="Your ride pass and what happens next">
        <Contours seed="new-ride" className="absolute inset-0 h-full w-full text-stone/[0.06]" relief={1.2} />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,transparent,var(--color-shoulder)_78%)]" />
        <div className="sticky top-0 flex min-h-dvh flex-col justify-center px-12 py-16 xl:px-20">
          <div className="mx-auto w-full max-w-[560px]">
            {pass}
            <ol className="mt-14 grid gap-6 xl:grid-cols-3">
              {NEXT.map((n, i) => (
                <li key={n.title} className="flex gap-3 xl:flex-col">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-gravel text-sm font-semibold text-mist tnum">{i + 1}</span>
                  <div>
                    <p className="font-semibold text-stone">{n.title}</p>
                    <p className="mt-1 text-sm text-mist">{n.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </aside>
    </div>
  );
}

const NEXT = [
  { title: 'Share the pass', body: 'Drop the invite link in the group chat, or let people scan the QR at the meetup.' },
  { title: 'Ride and record', body: 'Everyone taps Record on their own phone. Watches and GPX files work too.' },
  { title: 'Watch it together', body: 'The replay builds itself as tracks come in.' },
];
