import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { nextColor } from '@convoy/core';
import { api, ApiError, type InvitePreview } from '../lib/api';
import { membership, riderPrefs, saveMembership, saveRiderPrefs } from '../lib/session';
import { Logo, Mark } from '../components/Logo';
import { Button, ButtonLink, Field, Skeleton, Switch } from '../components/ui';
import { ColorSwatches } from '../components/ColorSwatches';
import { Contours } from '../components/Contours';
import { Icon } from '../components/Icon';
import { RidePass, RiderStub, StubBody } from '../components/RidePass';
import { NotFound } from '../App';

export default function Join() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [inv, setInv] = useState<InvitePreview | null>(null);
  const [loadErr, setLoadErr] = useState<ApiError | null>(null);
  const prefs = riderPrefs();
  const [name, setName] = useState(prefs.name ?? '');
  const [color, setColor] = useState(prefs.color ?? '');
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api
      .invite(code)
      .then((p) => {
        setInv(p);
        document.title = `Join ${p.ride.name} | Convoy`;
        const taken = p.riders.map((r) => r.color.toLowerCase());
        setColor((c) => (c && !taken.includes(c.toLowerCase()) ? c : nextColor(p.riders.map((r) => r.color))));
      })
      .catch((e) => setLoadErr(e as ApiError));
  }, [code]);

  if (loadErr) return loadErr.status === 404 ? <NotFound title="This invite doesn’t open" body="Check the link with whoever sent it. Invites are short codes like kf7q2m." /> : <NotFound title="The invite didn’t load" body={loadErr.message} />;

  const already = inv ? membership(inv.ride.id) : undefined;
  const nameErr = touched && !name.trim() ? 'Add your name so the group knows whose dot is whose.' : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!inv || !name.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.join(code, { name: name.trim(), color, visible });
      saveMembership({ rideId: res.rideId, riderId: res.rider.id, riderToken: res.riderToken });
      saveRiderPrefs({ name: name.trim(), color: res.rider.color });
      nav(`/r/${res.rideId}?joined=1`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const organizer = inv?.riders.find((r) => r.isOrganizer)?.name ?? null;

  return (
    <div className="relative isolate min-h-dvh overflow-hidden">
      <Contours seed={inv?.ride.id ?? code} className="absolute inset-x-0 top-0 -z-10 h-[680px] w-full text-stone/[0.05]" relief={1.2} />
      <div className="absolute inset-x-0 top-0 -z-10 h-[680px] bg-[radial-gradient(ellipse_80%_70%_at_50%_0%,transparent_30%,var(--color-tarmac)_80%)]" />
      <div className="mx-auto flex h-20 max-w-2xl items-center px-6">
        <Logo />
      </div>
      <main className="mx-auto max-w-2xl px-6 pt-6 pb-24">
        {!inv ? (
          <div className="flex flex-col gap-4" role="status" aria-label="Loading the invite">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-[300px] rounded-[18px]" />
          </div>
        ) : (
          <>
            <p className="animate-rise text-lg text-mist">
              {organizer ? (
                <>
                  <span className="font-semibold text-stone">{organizer}</span> invited you on a ride
                </>
              ) : (
                'You’re invited on a ride'
              )}
            </p>
            <RidePass
              className="animate-rise mt-5 [animation-delay:80ms]"
              ride={inv.ride}
              riders={inv.riders}
              organizer={organizer}
              sketch={inv.sketch}
              headingLevel={1}
              stub={
                inv.ride.isDemo ? (
                  <StubBody art={<Mark size={64} />}>
                    <p className="text-sm font-semibold">Demo ride</p>
                    <p className="mt-0.5 text-sm text-ink/60">Closed to new riders</p>
                  </StubBody>
                ) : already ? (
                  <StubBody
                    art={
                      <span className="grid h-16 w-16 place-items-center rounded-full bg-ink text-stone">
                        <Icon name="check" size={30} bare />
                      </span>
                    }
                  >
                    <p className="text-sm font-semibold">You’re in</p>
                    <p className="mt-0.5 text-sm text-ink/60">Joined on this browser</p>
                  </StubBody>
                ) : (
                  <RiderStub name={name} color={color || '#EEEBE3'} />
                )
              }
            />

            {inv.ride.isDemo ? (
              <div className="mt-10">
                <p className="text-stone">This is the demo ride, so it’s closed to new riders. Watch how it went, or start a ride of your own.</p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <ButtonLink to="/new" variant="primary">
                    Start your own ride
                  </ButtonLink>
                  <ButtonLink to={`/r/${inv.ride.id}/replay`} variant="secondary" icon="play">
                    Watch the replay
                  </ButtonLink>
                </div>
              </div>
            ) : already ? (
              <div className="mt-10">
                <p className="text-stone">You already joined this ride on this browser.</p>
                <ButtonLink to={`/r/${inv.ride.id}`} variant="primary" className="mt-5">
                  Open the ride
                </ButtonLink>
              </div>
            ) : (
              <form onSubmit={submit} noValidate className="mt-12 flex flex-col gap-7">
                <h2 className="text-xl font-semibold text-stone">Join as</h2>
                <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} error={nameErr} autoComplete="given-name" maxLength={32} required autoFocus={!name} />
                <ColorSwatches value={color} onChange={setColor} taken={inv.riders.map((r) => r.color)} />
                <Switch checked={visible} onChange={setVisible} label="Show me in the group replay" hint="Turn this off to ride along without appearing. You can change it later." />
                {err && (
                  <p role="alert" className="text-signal">
                    {err}
                  </p>
                )}
                <div className="border-t border-kerb pt-7">
                  <Button type="submit" variant="primary" size="lg" busy={busy}>
                    Join the ride
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
