import { Link } from 'react-router';
import { cx } from './ui';

/** A milestone glyph: rounded stone, yellow cap. Our mark, not a stock icon. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M7 14a9 9 0 0 1 18 0v14H7z" fill="#EEEBE3" />
      <path d="M7 14a9 9 0 0 1 18 0v1.5H7z" fill="#F4C20D" />
      <rect x="11" y="20" width="10" height="2.6" rx="1.3" fill="#11171C" />
    </svg>
  );
}

export function Logo({ className, to = '/' }: { className?: string; to?: string }) {
  return (
    <Link to={to} className={cx('group inline-flex items-center gap-2 rounded-sm', className)} aria-label="Convoy home">
      <Mark />
      <span className="display text-[1.7rem] font-extrabold tracking-[0.005em] text-stone">convoy</span>
    </Link>
  );
}
