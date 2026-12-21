import type { RawPoint } from '@convoy/core';

/**
 * Optional: snap tracks to the road network with a self-hosted OSRM
 * (`OSRM_URL=http://localhost:5000`). Off by default, so ride data never leaves
 * this machine unless you point it at your own server. Without it, the Kalman
 * smoother and route-based gap repair already keep lines on the road well.
 */
export async function mapMatch(points: RawPoint[]): Promise<RawPoint[]> {
  const base = process.env.OSRM_URL;
  if (!base || points.length < 2) return points;
  const out = points.map((p) => ({ ...p }));
  const CHUNK = 100;
  for (let i = 0; i < points.length; i += CHUNK - 1) {
    const chunk = points.slice(i, i + CHUNK);
    if (chunk.length < 2) break;
    const coords = chunk.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const ts = chunk.map((p) => Math.round(p.t / 1000)).join(';');
    const rad = chunk.map((p) => Math.min(50, Math.max(8, (p.acc ?? 10) * 2)).toFixed(0)).join(';');
    try {
      const res = await fetch(
        `${base.replace(/\/$/, '')}/match/v1/driving/${coords}?timestamps=${ts}&radiuses=${rad}&gaps=split&tidy=false&overview=false`,
        { signal: AbortSignal.timeout(10_000) },
      );
      if (!res.ok) continue;
      const json = (await res.json()) as { tracepoints?: ({ location: [number, number] } | null)[] };
      json.tracepoints?.forEach((tp, k) => {
        if (tp) {
          out[i + k].lon = tp.location[0];
          out[i + k].lat = tp.location[1];
        }
      });
    } catch {
      // Matching is a refinement. If OSRM is down, keep the cleaned GPS.
    }
  }
  return out;
}
