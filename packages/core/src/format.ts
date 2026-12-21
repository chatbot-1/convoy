/** Shared, locale-light formatting used by the pipeline (event copy) and the web app. */

export function fmtDuration(seconds: number, opts: { compact?: boolean } = {}): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return opts.compact ? `${h}h${String(m).padStart(2, '0')}` : `${h}h ${m}m`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

export function fmtKm(meters: number, digits?: number): string {
  const km = meters / 1000;
  const d = digits ?? (km < 10 ? 1 : 0);
  return `${km.toFixed(d)} km`;
}

export function fmtDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : fmtKm(meters);
}

export function fmtMeters(meters: number): string {
  return `${Math.round(meters).toLocaleString('en-IN')} m`;
}

/** "Tanvi", "Tanvi and Vikram", "Tanvi, Vikram and Dev". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Wall-clock time of a ride moment in the ride's own time zone. */
export function fmtClock(epochMs: number, timeZone?: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: timeZone ?? undefined,
    })
      .format(epochMs)
      .replace(/\s?(am|pm)$/i, (m) => m.trim().toLowerCase())
      .replace(/^0/, '');
  } catch {
    return new Date(epochMs).toISOString().slice(11, 16);
  }
}

export function fmtDate(epochMs: number, timeZone?: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: timeZone ?? undefined,
    }).format(epochMs);
  } catch {
    return new Date(epochMs).toDateString();
  }
}
