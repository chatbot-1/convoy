import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './ui';

/**
 * A modal built on <dialog>: the browser traps focus, Escape closes it, and
 * focus returns to whatever opened it.
 */
export function Modal({ open, onClose, children, label, className }: { open: boolean; onClose: () => void; children: ReactNode; label: string; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={
        className ??
        'm-auto w-[min(92vw,460px)] rounded-lg border border-kerb bg-shoulder p-0 text-stone shadow-[var(--shadow-float)] backdrop:bg-[#080b0e]/75 backdrop:backdrop-blur-[2px]'
      }
    >
      {open && children}
    </dialog>
  );
}

/** Destructive confirmation. The confirm button names the action and its target. */
export function Confirm({
  open,
  title,
  body,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  action: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={() => !busy && onClose()} label={title}>
      <div className="p-6">
        <h2 className="text-lg font-semibold text-stone">{title}</h2>
        <div className="mt-2 text-mist">{body}</div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy} autoFocus>
            Keep it
          </Button>
          <Button
            variant="danger"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            {action}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
