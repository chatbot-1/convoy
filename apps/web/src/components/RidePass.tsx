import type { RideSketch } from '@convoy/core';
import { fmtDate } from '@convoy/core';
import QRCode from 'qrcode';
import { useEffect, useState, type ReactNode } from 'react';
import { Contours } from './Contours';
import { Mark } from './Logo';
import { ElevationStrip } from './RouteSketch';
import { cx } from './ui';

export interface PassRide {
  id: string;
  name: string;
  startLabel: string | null;
  endLabel: string | null;
  date: string | null;
}

/**
 * The invite, as a ride pass: where from, where to, the climb in between, who's
 * coming. The stub on the right (below, on phones) is the part you hand over:
 * a QR code to scan at the meetup, or the rider you're joining as.
 */
export function RidePass({
  ride,
  riders = [],
  organizer,
  sketch,
  stub,
  className,
  headingLevel = 2,
}: {
  ride: PassRide;
  riders?: { id: string; name: string; color: string }[];
  organizer?: string | null;
  sketch?: RideSketch | null;
  stub: ReactNode;
  className?: string;
  headingLevel?: 1 | 2 | 3;
}) {
  const H = `h${headingLevel}` as const;
  const date = ride.date ? fmtDate(Date.parse(`${ride.date}T12:00:00`), null) : null;
  return (
    <div className={cx('@container/pass', className)} style={{ filter: 'drop-shadow(0 14px 22px rgb(0 0 0 / 0.3)) drop-shadow(0 1px 2px rgb(0 0 0 / 0.3))' }}>
    <article
      className={cx(
        'pass relative grid overflow-hidden rounded-[18px] [--stub:156px] @min-[500px]/pass:grid-cols-[minmax(0,1fr)_var(--stub)] @min-[500px]/pass:[--stub:184px]',
        'grid-rows-[auto_var(--stub)] @min-[500px]/pass:grid-rows-none',
      )}
    >
      <div
        className="relative min-w-0 overflow-hidden p-6 @min-[500px]/pass:p-7"
        style={{ background: 'linear-gradient(180deg, rgb(255 255 255 / 0.04), transparent 55%), var(--color-lane)' }}
      >
        <Contours seed={ride.id} className="absolute -right-10 -bottom-16 h-[140%] w-[80%] text-stone/[0.07]" cols={48} rows={36} />
        <div className="relative">
          <H className="display text-[clamp(1.7rem,7.5cqi,2.5rem)] font-extrabold text-stone">{ride.name || 'Untitled ride'}</H>

          <div className="mt-6 grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-x-4">
            <Place label="From" name={ride.startLabel} />
            <div className="relative mb-2.5 h-10 min-w-12" aria-hidden="true">
              {sketch ? (
                <ElevationStrip sketch={sketch} marks={false} className="absolute inset-0" />
              ) : (
                <div className="absolute inset-x-0 bottom-0 h-[3px] bg-[linear-gradient(90deg,var(--color-gravel)_55%,transparent_55%)] bg-[length:14px_3px]" />
              )}
            </div>
            <Place label="To" name={ride.endLabel} align="right" />
          </div>

          <dl className="mt-6 flex flex-wrap gap-x-8 gap-y-3 border-t border-white/[0.07] pt-5 text-sm">
            <div>
              <dt className="text-fog">Date</dt>
              <dd className="mt-0.5 font-semibold text-stone">{date ?? 'Not set'}</dd>
            </div>
            {organizer && (
              <div>
                <dt className="text-fog">Organizer</dt>
                <dd className="mt-0.5 font-semibold text-stone">{organizer}</dd>
              </div>
            )}
            <div>
              <dt className="text-fog">Riders</dt>
              <dd className="mt-1 flex items-center gap-2">
                <span className="flex -space-x-1.5">
                  {riders.slice(0, 8).map((r) => (
                    <span key={r.id} title={r.name} className="h-4 w-4 rounded-full ring-2 ring-lane" style={{ background: r.color }} />
                  ))}
                </span>
                <span className="font-semibold text-stone tnum">{riders.length || 'None yet'}</span>
              </dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="relative bg-stone text-ink">
        <div className="pass__tear absolute inset-x-5 top-0 h-px @min-[500px]/pass:inset-x-auto @min-[500px]/pass:inset-y-5 @min-[500px]/pass:left-0 @min-[500px]/pass:h-auto @min-[500px]/pass:w-px" aria-hidden="true" />
        {stub}
      </div>
    </article>
    </div>
  );
}

function Place({ label, name, align = 'left' }: { label: string; name: string | null; align?: 'left' | 'right' }) {
  return (
    <div className={cx('min-w-0', align === 'right' && 'text-right')}>
      <p className="text-sm text-fog">{label}</p>
      <p className={cx('display mt-1 truncate text-[clamp(1.35rem,5.6cqi,2rem)] font-bold', name ? 'text-stone' : 'text-gravel')}>{name || 'Anywhere'}</p>
    </div>
  );
}

/** Stub layout: stacked on the right of wide passes, side by side under narrow ones. */
export function StubBody({ art, children }: { art: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full items-center gap-5 px-6 @min-[500px]/pass:flex-col @min-[500px]/pass:justify-center @min-[500px]/pass:gap-4 @min-[500px]/pass:px-5 @min-[500px]/pass:text-center">
      <div className="shrink-0">{art}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The QR code riders scan at the meetup, with the invite code under it. */
export function QrStub({ url, code }: { url: string; code: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#11171C', light: '#00000000' } })
      .then(setSvg)
      .catch(() => {});
  }, [url]);
  return (
    <StubBody
      art={
        <div
          className="h-[104px] w-[104px] [&_svg]:h-full [&_svg]:w-full"
          role="img"
          aria-label="QR code for the invite link"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      }
    >
      <p className="text-sm font-semibold">Scan to join</p>
      <p className="display mt-0.5 text-xl font-bold tracking-[0.08em] tnum text-ink/70">{code.toUpperCase()}</p>
    </StubBody>
  );
}

/** Before the ride exists: where its QR code will go. */
export function PendingStub() {
  return (
    <StubBody
      art={
        <div className="grid h-[104px] w-[104px] place-items-center rounded-md border-2 border-dashed border-ink/20">
          <Mark size={34} />
        </div>
      }
    >
      <p className="text-sm font-semibold">QR code to join</p>
      <p className="mt-0.5 text-sm text-ink/60">Appears once the ride is created.</p>
    </StubBody>
  );
}

/** On the join page: the rider you're about to become. */
export function RiderStub({ name, color }: { name: string; color: string }) {
  const initials = (name.trim() || '?').slice(0, 2).toUpperCase();
  return (
    <StubBody
      art={
        <span
          className="grid h-[76px] w-[76px] place-items-center rounded-full text-[1.6rem] font-bold text-[#0d1216] transition-colors duration-300"
          style={{ background: color, boxShadow: `0 0 0 4px #EEEBE3, 0 0 0 7px ${color}55` }}
          aria-hidden="true"
        >
          {initials}
        </span>
      }
    >
      <p className="text-sm text-ink/60">Riding as</p>
      <p className="display mt-0.5 truncate text-[1.6rem] font-bold">{name.trim() || 'You'}</p>
    </StubBody>
  );
}
