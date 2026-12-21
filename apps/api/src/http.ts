import type { Request } from 'express';
import { getRide, getRiderByTokenHash, hashToken, type RideRow } from './db.ts';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what = 'That ride') => new HttpError(404, `${what} doesn't exist, or the link is incomplete.`);

export function tokenFrom(req: Request): string | null {
  const h = req.get('authorization');
  if (h?.startsWith('Bearer ')) return h.slice(7).trim() || null;
  const qt = req.query.token;
  return typeof qt === 'string' && qt ? qt : null;
}

export interface Access {
  ride: RideRow;
  admin: boolean;
  /** The rider this token belongs to, if any. */
  riderId: string | null;
}

/** Resolve who is calling: the organizer (admin token), a rider (rider token) or a viewer. */
export function access(req: Request, rideId: string): Access {
  const ride = getRide(rideId);
  if (!ride) throw notFound();
  const token = tokenFrom(req);
  if (!token) return { ride, admin: false, riderId: null };
  const hash = hashToken(token);
  if (hash === ride.admin_hash) return { ride, admin: true, riderId: null };
  const rider = getRiderByTokenHash(rideId, hash);
  if (rider) return { ride, admin: false, riderId: rider.id };
  return { ride, admin: false, riderId: null };
}

export function requireWrite(a: Access, riderId?: string): void {
  if (a.ride.is_demo) throw new HttpError(403, 'The demo ride is read-only. Start your own ride to try this.');
  if (a.admin) return;
  if (riderId ? a.riderId === riderId : a.riderId) return;
  throw new HttpError(403, riderId ? 'Only this rider or the organizer can change this.' : 'Join the ride first.');
}

export function requireAdmin(a: Access): void {
  if (a.ride.is_demo) throw new HttpError(403, 'The demo ride is read-only. Start your own ride to try this.');
  if (!a.admin) throw new HttpError(403, 'Only the organizer can do this.');
}

// ---------- tiny validators ----------

export function text(v: unknown, field: string, { max = 80, required = false } = {}): string | null {
  if (v == null || v === '') {
    if (required) throw new HttpError(400, `Add a ${field}.`);
    return null;
  }
  if (typeof v !== 'string') throw new HttpError(400, `The ${field} must be text.`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (required && !s) throw new HttpError(400, `Add a ${field}.`);
  if (s.length > max) throw new HttpError(400, `Keep the ${field} under ${max} characters.`);
  return s || null;
}

export function color(v: unknown): string {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) throw new HttpError(400, 'Pick a colour from the list.');
  return v.toUpperCase();
}

export function isoDate(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, 'Use a date like 2026-12-20.');
  return v;
}

export function timezone(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return v;
  } catch {
    return null;
  }
}
