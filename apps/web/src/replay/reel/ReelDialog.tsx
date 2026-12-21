import { useEffect, useRef, useState } from 'react';
import type { Replay } from '@convoy/core';
import { Button, IconButton, Segmented, Switch } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { notify } from '../../lib/notify';
import { reelSupported, renderReel, type ReelOptions, type ReelProgress } from './render';

type Phase = { k: 'setup' } | { k: 'rendering'; p: ReelProgress } | { k: 'done'; url: string; size: number; ms: number } | { k: 'error'; message: string };

export default function ReelDialog({ replay, onClose }: { replay: Replay; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [opts, setOpts] = useState<ReelOptions>({ seconds: 30, camera: 'follow', photos: replay.photos.length > 0, awards: replay.awards.length > 0 });
  const [phase, setPhase] = useState<Phase>({ k: 'setup' });
  const supported = reelSupported();

  useEffect(() => {
    ref.current?.showModal();
    return () => abort.current?.abort();
  }, []);
  useEffect(() => () => void (phase.k === 'done' && URL.revokeObjectURL(phase.url)), [phase]);

  const start = async () => {
    const ac = new AbortController();
    abort.current = ac;
    const t0 = performance.now();
    setPhase({ k: 'rendering', p: { frame: 0, frames: 1, phase: 'preparing' } });
    let last = 0;
    try {
      const blob = await renderReel(replay, opts, {
        signal: ac.signal,
        preview: preview.current,
        onProgress: (p) => {
          const now = performance.now();
          if (now - last > 120 || p.phase !== 'rendering') {
            last = now;
            setPhase({ k: 'rendering', p });
          }
        },
      });
      setPhase({ k: 'done', url: URL.createObjectURL(blob), size: blob.size, ms: performance.now() - t0 });
    } catch (e) {
      if ((e as Error).name === 'AbortError') setPhase({ k: 'setup' });
      else setPhase({ k: 'error', message: (e as Error).message || 'The reel stopped rendering. Try again.' });
    } finally {
      abort.current = null;
    }
  };

  const close = () => {
    abort.current?.abort();
    ref.current?.close();
  };

  const fileName = `${replay.ride.name.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'convoy'}-reel.mp4`;
  const pct = phase.k === 'rendering' ? Math.round((phase.p.frame / phase.p.frames) * 100) : 0;

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        if (phase.k === 'rendering') {
          e.preventDefault();
          close();
        }
      }}
      className="m-auto w-[min(94vw,760px)] max-w-none rounded-lg border border-kerb bg-shoulder p-0 text-stone shadow-[var(--shadow-float)] backdrop:bg-[#080b0e]/80 backdrop:backdrop-blur-sm"
      aria-labelledby="reel-title"
    >
      <div className="grid gap-0 sm:grid-cols-[252px_1fr]">
        <div className="relative hidden h-[448px] w-[252px] overflow-hidden rounded-l-lg bg-tarmac sm:block">
          {phase.k === 'done' ? (
            <video src={phase.url} controls autoPlay loop muted playsInline className="h-full w-full object-cover" aria-label="Your reel" />
          ) : (
            <>
              <canvas ref={preview} width={270} height={480} className="h-full w-full" aria-hidden="true" />
              {phase.k !== 'rendering' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-fog">
                  <Icon name="video" size={34} strokeWidth={1.3} />
                  <span className="text-sm">1080 × 1920, ready for Reels, Shorts and Status</span>
                </div>
              )}
            </>
          )}
        </div>
        <div className="flex min-h-[448px] flex-col p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="reel-title" className="display text-[2rem] font-extrabold">
                Make a reel
              </h2>
              <p className="mt-1 text-sm text-mist">The whole ride, cut to the moments that matter. Made on this device; nothing is uploaded.</p>
            </div>
            <IconButton icon="close" bare label="Close" tipSide="bottom" onClick={close} />
          </div>

          {!supported ? (
            <p className="mt-6 rounded-md border border-kerb bg-tarmac p-4 text-sm text-mist">
              This browser can’t encode video yet. Open this replay in a recent Chrome, Edge or Safari to make a reel.
            </p>
          ) : phase.k === 'setup' || phase.k === 'error' ? (
            <>
              <div className="mt-6 flex flex-col gap-5">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-semibold text-stone">Length</span>
                  <Segmented
                    label="Reel length"
                    value={opts.seconds}
                    onChange={(seconds) => setOpts({ ...opts, seconds })}
                    options={[
                      { value: 20, label: '20 s' },
                      { value: 30, label: '30 s' },
                      { value: 45, label: '45 s' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-semibold text-stone">Camera</span>
                  <Segmented
                    label="Camera"
                    value={opts.camera}
                    onChange={(camera) => setOpts({ ...opts, camera })}
                    options={[
                      { value: 'follow', label: 'Follow' },
                      { value: 'cinematic', label: 'Ride along, 3D' },
                    ]}
                  />
                </div>
                <Switch
                  label="Pop in photos"
                  hint={replay.photos.length ? `${replay.photos.length} photos, at the moment they were taken` : 'No photos on this ride yet'}
                  checked={opts.photos && replay.photos.length > 0}
                  onChange={(photos) => setOpts({ ...opts, photos })}
                />
                <Switch label="End with the awards" hint="Pathfinder, Sweep, Chai connoisseur and the rest" checked={opts.awards} onChange={(awards) => setOpts({ ...opts, awards })} />
              </div>
              {phase.k === 'error' && (
                <p role="alert" className="mt-5 flex items-start gap-2 text-sm break-words text-signal">
                  <Icon name="warning" size={16} className="mt-0.5 shrink-0" />
                  {phase.message}
                </p>
              )}
              <div className="mt-auto flex items-center justify-between gap-3 pt-6">
                <span className="text-xs text-fog">Keep this tab open while it renders, about a minute.</span>
                <Button variant="primary" icon="video" onClick={start}>
                  Render reel
                </Button>
              </div>
            </>
          ) : phase.k === 'rendering' ? (
            <div className="mt-auto flex flex-col gap-4 pt-6" role="status" aria-live="polite">
              <div className="flex items-baseline justify-between">
                <span className="display text-5xl font-extrabold tnum">{pct}%</span>
                <span className="text-sm text-fog tnum">
                  {phase.p.phase === 'preparing' ? 'Loading map and photos' : phase.p.phase === 'finishing' ? 'Finishing the file' : `Frame ${phase.p.frame} of ${phase.p.frames}`}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-lane">
                <div className="h-full rounded-full bg-milestone transition-[width] duration-150" style={{ width: `${pct}%` }} />
              </div>
              <div className="flex justify-end">
                <Button variant="ghost" onClick={() => abort.current?.abort()}>
                  Stop rendering
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-auto flex flex-col gap-4 pt-6">
              <video src={phase.url} controls muted playsInline className="aspect-[9/16] max-h-[50dvh] rounded-md bg-tarmac sm:hidden" aria-label="Your reel" />
              <p className="text-sm text-mist">
                Your reel is ready: {(phase.size / 1_048_576).toFixed(1)} MB, rendered in {Math.round(phase.ms / 1000)} s.
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="ghost" onClick={() => setPhase({ k: 'setup' })}>
                  Change settings
                </Button>
                <a
                  href={phase.url}
                  download={fileName}
                  onClick={() => notify('Reel downloaded', 'success')}
                  className="inline-flex h-11 items-center gap-2 rounded-md bg-milestone px-4 font-semibold text-ink hover:bg-milestone-hi"
                >
                  <Icon name="download" size={18} />
                  Download MP4
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
