import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './ui';

export interface TabDef<K extends string> {
  key: K;
  label: ReactNode;
  count?: number;
}

/** Underlined tabs with arrow-key movement, per the WAI tabs pattern. */
export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
  idBase: id,
}: {
  idBase: string;
  tabs: TabDef<K>[];
  value: K;
  onChange: (k: K) => void;
  label: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.key === value);
    let j = -1;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = tabs.length - 1;
    if (j < 0) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(tabs[j].key);
    refs.current[j]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className={cx('flex gap-5 border-b border-kerb', className)}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            id={`${id}-${t.key}`}
            aria-selected={on}
            aria-controls={`${id}-${t.key}-panel`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={cx(
              'relative -mb-px flex h-11 items-center gap-1.5 border-b-2 text-[0.9375rem] font-semibold transition-colors',
              on ? 'border-stone text-stone' : 'border-transparent text-fog hover:text-mist',
            )}
          >
            {t.label}
            {t.count != null && <span className={cx('text-xs tnum', on ? 'text-mist' : 'text-fog/80')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function tabPanelProps(tabsId: string, key: string) {
  return { role: 'tabpanel', id: `${tabsId}-${key}-panel`, 'aria-labelledby': `${tabsId}-${key}` } as const;
}
