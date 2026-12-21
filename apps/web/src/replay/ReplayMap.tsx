import { useEffect, useRef } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import type { Replay } from '@convoy/core';
import { loadMapStyle } from '../lib/mapStyle';
import { ReplayEngine, type EngineOptions } from './engine';

/** A plain dark canvas, used when the basemap can't be fetched (offline). */
export const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#10161b' } }],
};

export async function styleOrFallback(): Promise<{ style: StyleSpecification; offline: boolean }> {
  try {
    return { style: await loadMapStyle(), offline: false };
  } catch {
    return { style: FALLBACK_STYLE, offline: true };
  }
}

interface Props {
  replay: Replay;
  options?: EngineOptions;
  interactive?: boolean;
  className?: string;
  onEngine: (engine: ReplayEngine | null) => void;
  onOffline?: () => void;
  label?: string;
}

/** Owns one MapLibre map and the replay engine drawn on it. */
export function ReplayMap({ replay, options, interactive = true, className, onEngine, onOffline, label = 'Map of the ride' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const optsRef = useRef(options);
  const cbRef = useRef({ onEngine, onOffline });
  cbRef.current = { onEngine, onOffline };

  useEffect(() => {
    let map: maplibregl.Map | null = null;
    let engine: ReplayEngine | null = null;
    let cancelled = false;
    (async () => {
      const { style, offline } = await styleOrFallback();
      if (cancelled || !ref.current) return;
      if (offline) cbRef.current.onOffline?.();
      const [w, s, e, n] = replay.bbox;
      map = new maplibregl.Map({
        container: ref.current,
        style,
        bounds: [
          [w, s],
          [e, n],
        ],
        fitBoundsOptions: { padding: 60 },
        interactive,
        attributionControl: { compact: true },
        maxPitch: 72,
        fadeDuration: 120,
        canvasContextAttributes: { antialias: true },
        cooperativeGestures: false,
      });
      map.keyboard.disable();
      // Start as soon as the style is in; tiles (terrain especially) stream in after.
      const boot = () => {
        if (cancelled || !map || engine) return;
        engine = new ReplayEngine(map, replay, optsRef.current);
        if (import.meta.env.DEV) ((window as unknown as { __kf?: ReplayEngine[] }).__kf ??= []).push(engine);
        cbRef.current.onEngine(engine);
      };
      if (map.isStyleLoaded()) boot();
      else map.once('style.load', boot);
    })();
    return () => {
      cancelled = true;
      engine?.destroy();
      cbRef.current.onEngine(null);
      map?.remove();
    };
  }, [replay, interactive]);

  // MapLibre forces position: relative on its container, so size it from a wrapper.
  return (
    <div className={className} role="region" aria-label={label}>
      <div ref={ref} className="h-full w-full" />
    </div>
  );
}
