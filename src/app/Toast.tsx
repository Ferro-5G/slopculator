import { useEffect } from 'react';
import { GlassSurface } from '@moerat/liquid-glass/react';
import { X } from 'lucide-react';
import { TOAST_MS } from '../ui/feedback';
import { useGlassControls } from './glass/scene';
import { Button } from './ui';

export interface ToastState {
  /** Changes with every toast, so a repeat of the same words still starts its own countdown. */
  id: number;
  message: string;
  /** Offered as a button while there is something of this toast's to take back. */
  onUndo?: () => void;
  /** On a phone, show only the compact Undo pill (matching iOS AC clear toast). */
  actionOnly?: boolean;
}

/** Keep the region mounted so assistive technology hears the update, including repeated messages. */
export function ToastAnnouncement({ toast }: { toast: Pick<ToastState, 'id' | 'message'> | null }) {
  return <div role="status" className="sr-only">{toast && <span key={toast.id}>{toast.message}</span>}</div>;
}

/** One notification: under the top bar on desktop, or over the composer on a phone (matching iOS and Android). */
export function Toast({ toast, onDismiss, phone = false, inline = false }: { toast: ToastState; onDismiss: () => void; phone?: boolean; inline?: boolean }) {
  const { glass } = useGlassControls();
  const { id, onUndo } = toast;
  const lifetime = onUndo ? TOAST_MS.action : TOAST_MS.note;
  useEffect(() => {
    // A toast is the one thing here that ends on the clock: nothing else on the page happens to say it has been read.
    const timer = window.setTimeout(onDismiss, lifetime);
    return () => window.clearTimeout(timer);
  }, [id, lifetime, onDismiss]);

  const innerClass = inline
    ? 'flex items-center gap-2.5 text-[12.5px] font-medium'
    : phone
      ? 'glass-thick ph-toast'
      : 'glass-thick dropdown-glass flex max-w-full items-center gap-2.5 rounded-full px-4 py-2 text-[12.5px] font-medium';

  const body = (
    <>
      {!(phone && toast.actionOnly && onUndo) && <span aria-hidden="true" className="min-w-0 truncate">{toast.message}</span>}
      {onUndo && (phone ? (
        <button
          type="button"
          aria-label={toast.actionOnly ? `Undo: ${toast.message}` : undefined}
          className="ph-toast-undo ph-toast-btn"
          onClick={() => { onDismiss(); onUndo(); }}
        >
          Undo
        </button>
      ) : (
        <Button size="sm" onClick={() => { onDismiss(); onUndo(); }}>Undo</Button>
      ))}
      {!(phone && toast.actionOnly && onUndo) && (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onDismiss}
          className={phone
            ? 'ph-toast-close ph-toast-btn'
            : 'inline-flex size-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)] cursor-pointer'}
        >
          <X className="size-3.5" />
        </button>
      )}
    </>
  );

  return (
    <div
      data-toast=""
      className={inline ? 'w-full' : phone
        ? 'absolute bottom-full left-1/2 z-40 mb-2 w-max max-w-[calc(100vw-24px)] -translate-x-1/2'
        : 'fixed top-[58px] left-1/2 z-40 max-w-[calc(100vw-24px)] -translate-x-1/2'}
    >
      {glass && !inline ? (
        <GlassSurface data-lg-own="" enter floating material="regular" tint="var(--glass-thick-tint)" radius="capsule" className={innerClass}>
          {body}
        </GlassSurface>
      ) : (
        <div className={innerClass}>{body}</div>
      )}
    </div>
  );
}
