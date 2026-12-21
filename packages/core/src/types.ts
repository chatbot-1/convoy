/** A GPS fix as recorded on a phone or read from a GPX/TCX file. `t` is epoch ms. */
export interface RawPoint {
  t: number;
  lat: number;
  lon: number;
  ele?: number | null;
  /** Horizontal accuracy in metres, when the device reports it. */
  acc?: number | null;
}

export interface RiderInput {
  id: string;
  name: string;
  color: string;
  /** Riders choose whether they appear in the group replay. */
  visible: boolean;
  points: RawPoint[];
}

export interface PhotoInput {
  id: string;
  riderId: string;
  /** Capture time (epoch ms) from EXIF, if known. */
  takenAt: number | null;
  lat?: number | null;
  lon?: number | null;
  url: string;
  thumbUrl: string;
  caption?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface ProcessOptions {
  /** Trim this many metres from both ends of every track so homes stay private. */
  privacyTrimMeters: number;
  /** A stop is when a rider stays within `stopRadiusMeters` for this long. */
  stopMinSeconds: number;
  stopRadiusMeters: number;
  /** Riders further apart than this along the road count as a split group. */
  splitDistanceMeters: number;
  /** Fixes worse than this are dropped. */
  maxAccuracyMeters: number;
  /** Implied speeds above this are treated as GPS jumps. */
  maxSpeedKmh: number;
  /** Time step for group analysis, in seconds. */
  frameSeconds: number;
}

export const DEFAULT_OPTIONS: ProcessOptions = {
  privacyTrimMeters: 500,
  stopMinSeconds: 120,
  stopRadiusMeters: 45,
  splitDistanceMeters: 2000,
  maxAccuracyMeters: 50,
  maxSpeedKmh: 200,
  frameSeconds: 5,
};

export interface RideInput {
  id: string;
  name: string;
  /** IANA zone the ride happened in, for wall-clock times. */
  timezone?: string | null;
  startLabel?: string | null;
  endLabel?: string | null;
  riders: RiderInput[];
  photos?: PhotoInput[];
  /** Custom names for events, keyed by event id (e.g. "stop-42" → "Chai at Dharampur"). */
  labels?: Record<string, string>;
  options?: Partial<ProcessOptions>;
}

/** A cleaned fix in ride-relative seconds with local metric coordinates. */
export interface CleanPoint {
  t: number;
  lat: number;
  lon: number;
  ele: number;
  x: number;
  y: number;
  /** Cumulative distance along the track, metres. */
  d: number;
  /** Speed, m/s. */
  v: number;
  /** True for points synthesised to bridge a GPS gap. */
  interp?: boolean;
}

/** Columnar track, compact for transport and fast to sample. Times are seconds from ride start. */
export interface ReplayTrack {
  t: number[];
  lon: number[];
  lat: number[];
  ele: number[];
  d: number[];
  /** Time ranges where the phone lost signal and the path was reconstructed. */
  gaps: [number, number][];
}

export interface RiderStats {
  distance: number;
  movingTime: number;
  stoppedTime: number;
  elevationGain: number;
  maxEle: number;
  timeLeading: number;
  timeSweeping: number;
  photos: number;
  startT: number;
  endT: number;
  avgMovingSpeed: number;
  pointsIn: number;
  pointsDropped: number;
}

export interface ReplayRider {
  id: string;
  name: string;
  color: string;
  initials: string;
  track: ReplayTrack;
  stats: RiderStats;
}

export type EventType =
  | 'start'
  | 'assembled'
  | 'stop'
  | 'split'
  | 'regroup'
  | 'lead'
  | 'climb'
  | 'gap'
  | 'photo'
  | 'finish';

export interface ReplayEvent {
  id: string;
  type: EventType;
  t: number;
  t1?: number;
  lon: number;
  lat: number;
  title: string;
  detail?: string;
  riderIds?: string[];
  /** Extra numbers the UI may show (duration, gap metres, gain). */
  value?: number;
  photoId?: string;
}

export interface Award {
  id: string;
  title: string;
  riderId: string;
  value: string;
  blurb: string;
  icon: 'lead' | 'sweep' | 'chai' | 'photo' | 'climb' | 'distance' | 'early';
}

export interface ReplayPhoto {
  id: string;
  riderId: string;
  t: number;
  lon: number;
  lat: number;
  url: string;
  thumbUrl: string;
  caption: string | null;
  width: number | null;
  height: number | null;
}

/** Group state sampled every `frameSeconds`. Arrays are parallel. */
export interface GroupFrames {
  step: number;
  t: number[];
  /** Metres between the first and last rider along the road; -1 before the group forms. */
  spread: number[];
  clusters: number[];
  /** Index into `riders`, or -1. */
  leader: number[];
  sweep: number[];
  moving: number[];
  /** Median elevation of riders present. */
  ele: number[];
  /** Metres left to the destination for the median rider; -1 when unknown. */
  remaining: number[];
}

export interface ReplayRide {
  id: string;
  name: string;
  timezone: string | null;
  startLabel: string | null;
  endLabel: string | null;
  /** Epoch ms of t = 0. */
  startTime: number;
  duration: number;
  distance: number;
  movingTime: number;
  elevationGain: number;
  maxEle: number;
  minEle: number;
  assembledAt: number;
}

export interface Replay {
  version: 1;
  ride: ReplayRide;
  riders: ReplayRider[];
  reference: { lon: number[]; lat: number[]; ele: number[]; d: number[] };
  group: GroupFrames;
  events: ReplayEvent[];
  awards: Award[];
  photos: ReplayPhoto[];
  bbox: [number, number, number, number];
  options: ProcessOptions;
  generatedAt: number;
}
