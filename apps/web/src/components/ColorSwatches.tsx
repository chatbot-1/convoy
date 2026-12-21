import type { KeyboardEvent } from 'react';
import { RIDER_COLORS } from '@convoy/core';
import { cx } from './ui';

const NAMES: Record<string, string> = Object.fromEntries(RIDER_COLORS.map((c) => [c.hex, c.name]));

export function ColorSwatches({ value, onChange, taken = [], label = 'Your colour' }: { value: string; onChange: (c: string) => void; taken?: string[]; label?: string }) {
  const colors: string[] = RIDER_COLORS.map((c) => c.hex);
  const onKey = (e: KeyboardEvent) => {
    const i = colors.indexOf(value);
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = colors[(i + d + colors.length) % colors.length];
    onChange(next);
    (e.currentTarget.querySelector(`[data-c="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-semibold text-mist">{label}</legend>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2" onKeyDown={onKey}>
        {colors.map((c, i) => {
          const on = c.toLowerCase() === value.toLowerCase();
          const anyOn = colors.some((x) => x.toLowerCase() === value.toLowerCase());
          const used = taken.some((t) => t.toLowerCase() === c.toLowerCase()) && !on;
          return (
            <button
              key={c}
              type="button"
              role="radio"
              data-c={c}
              aria-checked={on}
              aria-label={`${NAMES[c] ?? c}${used ? ', taken by another rider' : ''}`}
              title={`${NAMES[c] ?? c}${used ? ' (taken)' : ''}`}
              tabIndex={on || (!anyOn && i === 0) ? 0 : -1}
              onClick={() => onChange(c)}
              className={cx(
                'relative h-9 w-9 rounded-full transition-transform duration-150 hover:scale-110',
                on && 'ring-2 ring-stone ring-offset-2 ring-offset-shoulder',
                used && 'opacity-30',
              )}
              style={{ background: c }}
            >
              {used && <span aria-hidden="true" className="absolute inset-x-1 top-1/2 h-0.5 -rotate-45 bg-tarmac" />}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
