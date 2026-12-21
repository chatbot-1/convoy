/**
 * No accounts yet: joining a ride gives this browser a rider token, creating
 * one gives an organizer token too. They live in localStorage, keyed by ride.
 */
export interface Membership {
  rideId: string;
  riderId: string;
  riderToken: string;
  adminToken?: string;
  savedAt: number;
}

const KEY = 'convoy.memberships.v1';
const PREF = 'convoy.rider.v1';

// Keys from before the rename (the app was called Kaafila). Move them once.
for (const [from, to] of [['kaafila.memberships.v1', KEY], ['kaafila.rider.v1', PREF]]) {
  try {
    const old = localStorage.getItem(from);
    if (old != null && localStorage.getItem(to) == null) localStorage.setItem(to, old);
    localStorage.removeItem(from);
  } catch {
    /* storage blocked */
  }
}

function readAll(): Record<string, Membership> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function memberships(): Membership[] {
  return Object.values(readAll()).sort((a, b) => b.savedAt - a.savedAt);
}

export function membership(rideId: string): Membership | undefined {
  return readAll()[rideId];
}

export function saveMembership(m: Omit<Membership, 'savedAt'>): void {
  const all = readAll();
  all[m.rideId] = { ...all[m.rideId], ...m, savedAt: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function forgetRide(rideId: string): void {
  const all = readAll();
  delete all[rideId];
  localStorage.setItem(KEY, JSON.stringify(all));
}

/** The strongest token this browser holds for a ride. */
export function tokenFor(rideId: string): string | null {
  const m = membership(rideId);
  return m?.adminToken ?? m?.riderToken ?? null;
}

/** Name and colour last used, to prefill the next join. */
export function riderPrefs(): { name?: string; color?: string } {
  try {
    return JSON.parse(localStorage.getItem(PREF) ?? '{}');
  } catch {
    return {};
  }
}
export function saveRiderPrefs(p: { name: string; color: string }) {
  localStorage.setItem(PREF, JSON.stringify(p));
}

/** The rider's own token, for things done as a rider (recording, photos). */
export function riderTokenFor(rideId: string): string | null {
  return membership(rideId)?.riderToken ?? null;
}
