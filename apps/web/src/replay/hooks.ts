import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EngineState, ReplayEngine, Snapshot } from './engine';

const NOOP_STATE: EngineState = { playing: false, speed: 120, fastStops: true, mode: 'follow', focus: null, hidden: [], ended: false };

export function useEngineState(engine: ReplayEngine | null): EngineState {
  return useSyncExternalStore(
    (fn) => (engine ? engine.onState(fn) : () => {}),
    () => (engine ? engine.getState() : NOOP_STATE),
  );
}

/** The engine's snapshot, re-rendered at most `hz` times a second. */
export function useSnapshot(engine: ReplayEngine | null, hz = 10): Snapshot | null {
  const [snap, setSnap] = useState<Snapshot | null>(engine?.snapshot ?? null);
  const last = useRef(0);
  const pending = useRef<number | null>(null);
  useEffect(() => {
    if (!engine) return;
    const gap = 1000 / hz;
    const off = engine.onFrame((s) => {
      const now = performance.now();
      if (now - last.current >= gap) {
        last.current = now;
        setSnap(s);
      } else if (pending.current == null) {
        pending.current = window.setTimeout(() => {
          pending.current = null;
          last.current = performance.now();
          setSnap(engine.snapshot);
        }, gap);
      }
    });
    return () => {
      off();
      if (pending.current != null) clearTimeout(pending.current);
      pending.current = null;
    };
  }, [engine, hz]);
  return snap;
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = matchMedia(query);
      m.addEventListener('change', fn);
      return () => m.removeEventListener('change', fn);
    },
    () => matchMedia(query).matches,
  );
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');
