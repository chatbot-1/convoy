import type { RawPoint, Replay, RideSketch } from '@convoy/core';

export interface RideDTO {
  id: string;
  name: string;
  startLabel: string | null;
  endLabel: string | null;
  date: string | null;
  timezone: string | null;
  inviteCode: string;
  isDemo: boolean;
  labels: Record<string, string>;
  options: { privacyTrimMeters?: number };
  dataVersion: number;
  createdAt: number;
}

export interface RiderDTO {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  isOrganizer: boolean;
  source: 'recorded' | 'file' | null;
  points: number;
  firstT: number | null;
  lastT: number | null;
  joinedAt: number;
}

export interface PhotoDTO {
  id: string;
  riderId: string;
  takenAt: number | null;
  lat: number | null;
  lon: number | null;
  url: string;
  thumbUrl: string;
  caption: string | null;
  width: number | null;
  height: number | null;
}

export interface ReplaySummary {
  distance: number;
  duration: number;
  elevationGain: number;
  startTime: number;
  riders: number;
  photos: number;
  events: number;
  colors: string[];
  sketch: RideSketch | null;
}

export interface RideDetail {
  ride: RideDTO;
  riders: RiderDTO[];
  photos: PhotoDTO[];
  you: { admin: boolean; riderId: string | null };
  replay: { builtAt: number; fresh: boolean; summary: ReplaySummary } | null;
}

export interface RideListItem extends RideDTO {
  riders: { id: string; name: string; color: string; points: number }[];
  summary: ReplaySummary | null;
  replayFresh: boolean;
}

export interface InvitePreview {
  ride: { id: string; name: string; startLabel: string | null; endLabel: string | null; date: string | null; isDemo: boolean };
  riders: { id: string; name: string; color: string; isOrganizer: boolean }[];
  sketch: RideSketch | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Opts {
  method?: string;
  body?: unknown;
  form?: FormData;
  token?: string | null;
  signal?: AbortSignal;
}

async function request<T>(path: string, { method = 'GET', body, form, token, signal }: Opts = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, "Can't reach the Convoy server. Check it's running, then try again.");
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, data?.error ?? `The server answered ${res.status}. Try again.`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  listRides: (ids: string[]) => request<RideListItem[]>(`/rides?ids=${encodeURIComponent(ids.join(','))}`),
  getRide: (id: string, token?: string | null, signal?: AbortSignal) => request<RideDetail>(`/rides/${id}`, { token, signal }),
  createRide: (body: {
    name: string;
    startLabel?: string;
    endLabel?: string;
    date?: string;
    timezone?: string;
    organizer: { name: string; color: string };
  }) => request<{ ride: RideDTO; rider: RiderDTO; adminToken: string; riderToken: string }>('/rides', { method: 'POST', body }),
  updateRide: (id: string, token: string, body: Partial<{ name: string; startLabel: string; endLabel: string; date: string; labels: Record<string, string | null>; privacyTrimMeters: number }>) =>
    request<{ ride: RideDTO }>(`/rides/${id}`, { method: 'PATCH', body, token }),
  deleteRide: (id: string, token: string) => request<void>(`/rides/${id}`, { method: 'DELETE', token }),
  invite: (code: string) => request<InvitePreview>(`/invites/${encodeURIComponent(code)}`),
  join: (code: string, body: { name: string; color: string; visible: boolean }) =>
    request<{ rideId: string; rider: RiderDTO; riderToken: string }>(`/invites/${encodeURIComponent(code)}/join`, { method: 'POST', body }),
  updateRider: (rideId: string, riderId: string, token: string, body: Partial<{ name: string; color: string; visible: boolean }>) =>
    request<{ rider: RiderDTO }>(`/rides/${rideId}/riders/${riderId}`, { method: 'PATCH', body, token }),
  removeRider: (rideId: string, riderId: string, token: string) => request<void>(`/rides/${rideId}/riders/${riderId}`, { method: 'DELETE', token }),
  uploadPoints: (rideId: string, riderId: string, token: string, points: RawPoint[]) =>
    request<{ inserted: number; total: number }>(`/rides/${rideId}/riders/${riderId}/points`, { method: 'POST', body: { points }, token }),
  clearTrack: (rideId: string, riderId: string, token: string) => request<void>(`/rides/${rideId}/riders/${riderId}/points`, { method: 'DELETE', token }),
  uploadTrack: (rideId: string, riderId: string, token: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ points: number; name: string | null }>(`/rides/${rideId}/riders/${riderId}/track`, { method: 'POST', form, token });
  },
  importTracks: (rideId: string, token: string, files: File[]) => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    return request<{ results: { file: string; rider?: RiderDTO; error?: string }[] }>(`/rides/${rideId}/import`, { method: 'POST', form, token });
  },
  uploadPhoto: (rideId: string, token: string, form: FormData) =>
    request<{ photo: PhotoDTO }>(`/rides/${rideId}/photos`, { method: 'POST', form, token }),
  updatePhoto: (rideId: string, photoId: string, token: string, caption: string) =>
    request<{ photo: PhotoDTO }>(`/rides/${rideId}/photos/${photoId}`, { method: 'PATCH', body: { caption }, token }),
  deletePhoto: (rideId: string, photoId: string, token: string) => request<void>(`/rides/${rideId}/photos/${photoId}`, { method: 'DELETE', token }),
  replay: (id: string, signal?: AbortSignal) => request<Replay>(`/rides/${id}/replay`, { signal }),
};
