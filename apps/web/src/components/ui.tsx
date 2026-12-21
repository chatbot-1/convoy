import {
  forwardRef,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Link, type LinkProps } from 'react-router';
import { Icon, type IconName } from './Icon';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap select-none transition-[background-color,color,border-color,transform] duration-150 active:translate-y-px disabled:opacity-45 disabled:active:translate-y-0';
const variants: Record<Variant, string> = {
  primary: 'bg-milestone text-ink hover:bg-milestone-hi shadow-[0_1px_0_rgb(255_255_255/0.35)_inset]',
  secondary: 'bg-lane text-stone border border-kerb hover:border-gravel hover:bg-[#222d36]',
  ghost: 'text-mist hover:text-stone hover:bg-lane',
  danger: 'text-signal border border-kerb hover:border-signal/60 hover:bg-signal/10',
};
const sizes: Record<Size, string> = {
  sm: 'h-9 px-3 text-sm rounded-sm',
  md: 'h-11 px-4 text-[0.9375rem] rounded-md',
  lg: 'h-12 px-6 text-base rounded-md',
};

export function buttonClass(variant: Variant = 'secondary', size: Size = 'md', extra?: string) {
  return cx(base, variants[variant], sizes[size], extra);
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: IconName;
  busy?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button(
  { variant = 'secondary', size = 'md', icon, busy, children, className, disabled, ...rest },
  ref,
) {
  return (
    <button ref={ref} className={buttonClass(variant, size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 18} /> : null}
      {children}
    </button>
  );
});

export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className,
  ...rest
}: LinkProps & { variant?: Variant; size?: Size; icon?: IconName }) {
  return (
    <Link className={buttonClass(variant, size, className)} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children}
    </Link>
  );
}

/** Square icon button. The label is required: it becomes the tooltip and the accessible name. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    icon: IconName;
    label: string;
    shortcut?: string;
    size?: 'sm' | 'md' | 'lg';
    pressed?: boolean;
    tone?: 'plain' | 'float';
    tipSide?: 'top' | 'bottom' | 'left';
    bare?: boolean;
    busy?: boolean;
  }
>(function IconButton({ icon, label, shortcut, size = 'md', pressed, tone = 'plain', tipSide = 'top', bare, busy, className, disabled, ...rest }, ref) {
  const dim = size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-12 w-12' : 'h-10 w-10';
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      className={cx(
        'group/ib relative inline-grid place-items-center rounded-sm transition-colors duration-150',
        dim,
        tone === 'float'
          ? 'bg-shoulder/90 border border-kerb text-mist hover:text-stone hover:border-gravel backdrop-blur-sm shadow-[var(--shadow-float)]'
          : 'text-mist hover:text-stone hover:bg-lane',
        pressed && 'text-stone bg-lane border-gravel',
        className,
      )}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <Spinner /> : <Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' ? 22 : 19} bare={bare} />}
      <Tip side={tipSide}>
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </Tip>
    </button>
  );
});

export function Tip({ children, side = 'top' }: { children: ReactNode; side?: 'top' | 'bottom' | 'left' }) {
  const pos =
    side === 'top'
      ? 'bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2'
      : side === 'bottom'
        ? 'top-[calc(100%+8px)] left-1/2 -translate-x-1/2'
        : 'right-[calc(100%+8px)] top-1/2 -translate-y-1/2';
  return (
    <span
      role="tooltip"
      className={cx(
        'pointer-events-none absolute z-50 flex items-center gap-2 whitespace-nowrap rounded-xs bg-stone px-2 py-1 text-xs font-semibold text-tarmac opacity-0 transition-opacity duration-150',
        'group-hover/ib:opacity-100 group-hover/ib:delay-300 group-focus-visible/ib:opacity-100',
        pos,
      )}
    >
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[3px] border border-tarmac/25 px-1 font-sans text-[10px] leading-4 font-semibold text-tarmac/70">{children}</kbd>;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent', className)}
    />
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, className, id, ...rest }, ref) {
  const autoId = useId();
  const fid = id ?? autoId;
  const hintId = hint ? `${fid}-hint` : undefined;
  const errId = error ? `${fid}-err` : undefined;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={fid} className="text-sm font-semibold text-mist">
        {label}
      </label>
      <input
        ref={ref}
        id={fid}
        aria-invalid={!!error || undefined}
        aria-describedby={cx(hintId, errId) || undefined}
        className={cx(
          'h-11 rounded-md border bg-tarmac px-3 text-[0.9375rem] text-stone placeholder:text-fog/70 transition-colors',
          'focus:border-milestone focus:outline-none',
          error ? 'border-signal' : 'border-kerb hover:border-gravel',
          '[color-scheme:dark]',
        )}
        {...rest}
      />
      {error ? (
        <p id={errId} className="text-sm text-signal">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-fog">
          {hint}
        </p>
      ) : null}
    </div>
  );
});

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  size = 'md',
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-sm border border-kerb bg-tarmac/60 p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cx(
              'rounded-[4px] font-semibold tnum transition-colors',
              size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-sm',
              on ? 'bg-stone text-tarmac' : 'text-fog hover:text-stone',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-stone">{label}</span>
        {hint && <span className="text-sm text-fog">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative mt-0.5 h-6 w-10 shrink-0 rounded-full border transition-colors',
          checked ? 'border-stone bg-stone' : 'border-gravel bg-lane',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 h-[18px] w-[18px] rounded-full transition-[left,background-color] duration-150',
            checked ? 'left-[18px] bg-tarmac' : 'left-0.5 bg-mist',
          )}
        />
      </button>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-sm bg-lane', className)} />;
}

export function RiderDot({ color, size = 10, className }: { color: string; size?: number; className?: string }) {
  return <span aria-hidden="true" className={cx('inline-block shrink-0 rounded-full', className)} style={{ width: size, height: size, background: color }} />;
}

export function Avatar({ name, initials, color, size = 28 }: { name: string; initials?: string; color: string; size?: number }) {
  const ini = initials ?? name.slice(0, 2).toUpperCase();
  return (
    <span
      title={name}
      className="inline-grid shrink-0 place-items-center rounded-full border-2 border-tarmac font-bold text-[#0d1216]"
      style={{ width: size, height: size, background: color, fontSize: Math.round(size * 0.36) }}
    >
      {ini}
    </span>
  );
}

/** The NH milestone: yellow cap with the destination, white stone with the distance. */
export function Milestone({ place, value, unit = 'km', width = 104, className }: { place: string; value: string; unit?: string; width?: number; className?: string }) {
  return (
    <div className={cx('milestone', className)} style={{ ['--w' as string]: `${width}px` }} role="img" aria-label={`${place}, ${value} ${unit}`}>
      <div className="milestone__cap">{place}</div>
      <div className="milestone__value">{value}</div>
      <div className="milestone__unit">{unit}</div>
    </div>
  );
}
