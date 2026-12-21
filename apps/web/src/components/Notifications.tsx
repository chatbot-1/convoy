import { useNotes } from '../lib/notify';
import { Icon } from './Icon';
import { cx } from './ui';

export function Notifications() {
  const { notes, dismiss } = useNotes();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-5 z-[100] flex flex-col items-center gap-2 px-4">
      {notes.map((n) => (
        <div
          key={n.id}
          role={n.kind === 'error' ? 'alert' : 'status'}
          className={cx(
            'animate-rise pointer-events-auto flex max-w-md items-start gap-3 rounded-md border bg-shoulder py-2.5 pr-2 pl-3.5 text-sm shadow-[var(--shadow-float)]',
            n.kind === 'error' ? 'border-signal/50' : 'border-kerb',
          )}
        >
          <Icon
            name={n.kind === 'error' ? 'warning' : n.kind === 'success' ? 'check' : 'info'}
            size={18}
            className={cx('mt-px shrink-0', n.kind === 'error' ? 'text-signal' : n.kind === 'success' ? 'text-go' : 'text-mist')}
          />
          <span className="text-stone">{n.text}</span>
          <button onClick={() => dismiss(n.id)} className="ml-1 rounded-xs p-0.5 text-fog hover:text-stone" aria-label="Dismiss">
            <Icon name="close" size={16} bare />
          </button>
        </div>
      ))}
    </div>
  );
}
