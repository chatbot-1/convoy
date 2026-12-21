import { XMLParser } from 'fast-xml-parser';
import type { RawPoint } from './types.ts';

export interface ParsedTrack {
  name: string | null;
  points: RawPoint[];
  format: 'gpx' | 'tcx';
}

export class TrackParseError extends Error {}

const ARRAYS = new Set(['trk', 'trkseg', 'trkpt', 'Activity', 'Lap', 'Track', 'Trackpoint']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => ARRAYS.has(name),
});

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(typeof v === 'object' ? (v as { '#text'?: unknown })['#text'] : v);
  return Number.isFinite(n) ? n : null;
};

const text = (v: unknown): string | null => {
  if (v == null) return null;
  if (typeof v === 'object') return text((v as { '#text'?: unknown })['#text']);
  const s = String(v).trim();
  return s || null;
};

/** Parse a GPX or TCX export (Strava, Garmin, most bike computers and phone apps). */
export function parseTrackFile(xml: string): ParsedTrack {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new TrackParseError('This file is not valid GPX or TCX.');
  }

  const points: RawPoint[] = [];
  let name: string | null = null;
  let format: ParsedTrack['format'];
  let sawUntimed = false;

  if (doc.gpx) {
    format = 'gpx';
    const gpx = doc.gpx as Record<string, any>;
    name = text(gpx.metadata?.name);
    for (const trk of gpx.trk ?? []) {
      name ??= text(trk.name);
      for (const seg of trk.trkseg ?? []) {
        for (const pt of seg.trkpt ?? []) {
          const lat = num(pt['@_lat']);
          const lon = num(pt['@_lon']);
          const time = text(pt.time);
          if (lat == null || lon == null) continue;
          if (!time) {
            sawUntimed = true;
            continue;
          }
          const t = Date.parse(time);
          if (!Number.isFinite(t)) continue;
          const acc = num(pt.hdop);
          points.push({ t, lat, lon, ele: num(pt.ele), acc: acc != null ? acc * 5 : null });
        }
      }
    }
  } else if (doc.TrainingCenterDatabase) {
    format = 'tcx';
    const acts = (doc.TrainingCenterDatabase as any).Activities?.Activity ?? [];
    for (const act of acts) {
      name ??= text(act.Notes) ?? text(act.Id);
      for (const lap of act.Lap ?? []) {
        for (const track of lap.Track ?? []) {
          for (const tp of track.Trackpoint ?? []) {
            const lat = num(tp.Position?.LatitudeDegrees);
            const lon = num(tp.Position?.LongitudeDegrees);
            const time = text(tp.Time);
            if (lat == null || lon == null || !time) continue;
            const t = Date.parse(time);
            if (!Number.isFinite(t)) continue;
            points.push({ t, lat, lon, ele: num(tp.AltitudeMeters), acc: null });
          }
        }
      }
    }
  } else {
    throw new TrackParseError('This file is not GPX or TCX. Export the ride as GPX from Strava, Garmin or your GPS app.');
  }

  if (!points.length) {
    throw new TrackParseError(
      sawUntimed
        ? 'This file has a route but no timestamps. Export the recorded activity, not the planned route.'
        : 'This file has no GPS points.',
    );
  }
  points.sort((a, b) => a.t - b.t);
  return { name, points, format };
}

/** Serialise points back to GPX 1.1, for riders who want their own track out. */
export function toGpx(name: string, points: RawPoint[]): string {
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&${{ '<': 'lt', '>': 'gt', '&': 'amp', '"': 'quot' }[c]};`);
  const pts = points
    .map(
      (p) =>
        `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${
          p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : ''
        }<time>${new Date(p.t).toISOString()}</time></trkpt>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Convoy" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
