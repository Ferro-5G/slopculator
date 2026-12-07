import { useEffect } from 'react';
import { X } from 'lucide-react';
import { TOAST_MS } from '../ui/feedback';
import { Button } from './ui';

export interface ToastState {
  /** Changes with every toast, so a repeat of the same words still starts its own countdown. */
  id: number;
  message: string;
  /** Offered as a button while there is something of this toast's to take back. */
  onUndo?: () => void;
}

/** One notification under the top bar. It leaves by itself: a note quickly, one with Undo after time to reach it. */
export function Toast({ toast, onDismiss }: { toast: ToastState; onDismiss: () => void }) {
  const { id, onUndo } = toast;
  const lifetime = onUndo ? TOAST_MS.action : TOAST_MS.note;
  useEffect(() => {
    // A toast is the one thing here that ends on the clock: nothing else on the page happens to say it has been read.
    const timer = window.setTimeout(onDismiss, lifetime);
    return () => window.clearTimeout(timer);
  }, [id, lifetime, onDismiss]);

  return (
    <div role="status" aria-live="polite" className="fixed top-[58px] left-1/2 z-40 max-w-[calc(100vw-24px)] -translate-x-1/2">
      <div className="dropdown-glass flex max-w-full items-center gap-2.5 rounded-xl px-3.5 py-2 text-[12.5px] font-medium">
        <span className="min-w-0 truncate">{toast.message}</span>
        {onUndo && (
          <Button size="sm" onClick={() => { onUndo(); onDismiss(); }}>Undo</Button>
        )}
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onDismiss}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
