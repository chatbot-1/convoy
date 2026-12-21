import { describe, expect, it } from 'vitest';
import { parseTrackFile, toGpx, TrackParseError } from '../src/gpx.ts';

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="StravaGPX" xmlns="http://www.topografix.com/GPX/1/1">
 <metadata><name>Morning Ride</name></metadata>
 <trk><name>Morning Ride</name><trkseg>
  <trkpt lat="30.7333" lon="76.7794"><ele>350.2</ele><time>2026-12-20T00:10:00Z</time></trkpt>
  <trkpt lon="76.7795" lat="30.7334"><ele>351.0</ele><time>2026-12-20T00:10:01Z</time></trkpt>
 </trkseg></trk>
</gpx>`;

const TCX = `<?xml version="1.0"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
 <Activities><Activity Sport="Other"><Id>2026-12-20T00:10:00Z</Id><Lap><Track>
  <Trackpoint><Time>2026-12-20T00:10:00Z</Time><Position><LatitudeDegrees>30.7</LatitudeDegrees><LongitudeDegrees>76.8</LongitudeDegrees></Position><AltitudeMeters>400</AltitudeMeters></Trackpoint>
 </Track></Lap></Activity></Activities>
</TrainingCenterDatabase>`;

describe('parseTrackFile', () => {
  it('reads Strava GPX regardless of attribute order', () => {
    const t = parseTrackFile(GPX);
    expect(t.format).toBe('gpx');
    expect(t.name).toBe('Morning Ride');
    expect(t.points).toHaveLength(2);
    expect(t.points[1]).toMatchObject({ lat: 30.7334, lon: 76.7795, ele: 351 });
  });

  it('reads Garmin TCX', () => {
    const t = parseTrackFile(TCX);
    expect(t.format).toBe('tcx');
    expect(t.points[0].ele).toBe(400);
  });

  it('explains a planned route with no timestamps', () => {
    const route = GPX.replace(/<time>.*?<\/time>/g, '');
    expect(() => parseTrackFile(route)).toThrow(/no timestamps/);
  });

  it('rejects other files', () => {
    expect(() => parseTrackFile('<kml></kml>')).toThrow(TrackParseError);
  });

  it('round-trips through toGpx', () => {
    const t = parseTrackFile(GPX);
    const again = parseTrackFile(toGpx('Back & forth', t.points));
    expect(again.points).toHaveLength(2);
    expect(again.name).toBe('Back & forth');
  });
});
