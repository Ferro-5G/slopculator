import { useRef, useState, type ReactNode } from 'react';
import { cn } from './ui';

export type SheetDetent = 'peek' | 'half' | 'full';

const DETENT_VH: Record<SheetDetent, number> = {
  peek: 13.5,
  half: 56,
  full: 91,
};

const ORDER: SheetDetent[] = ['peek', 'half', 'full'];

interface BottomSheetProps {
  detent: SheetDetent;
  onDetentChange: (next: SheetDetent) => void;
  header: ReactNode;
  composer: ReactNode;
  children: ReactNode;
}

/**
 * The phone's sheet: it rides over the graph and stops at three heights (peek, half, full), set by dragging or
 * flicking its top. The graph above it stays live and touchable at the two lower stops.
 */
export function BottomSheet({ detent, onDetentChange, header, composer, children }: BottomSheetProps) {
  const [dragVh, setDragVh] = useState<number | null>(null);
  const dragRef = useRef<{ startY: number; startVh: number; lastY: number; lastT: number; vy: number } | null>(null);

  const heightVh = dragVh ?? DETENT_VH[detent];
  const isDragging = dragVh !== null;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      startY: e.clientY,
      startVh: DETENT_VH[detent],
      lastY: e.clientY,
      lastT: now,
      vy: 0,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.vy = (d.lastY - e.clientY) / dt;
    d.lastY = e.clientY;
    d.lastT = now;

    const deltaVh = ((d.startY - e.clientY) / Math.max(window.innerHeight, 400)) * 100;
    setDragVh(Math.max(15, Math.min(94, d.startVh + deltaVh)));
  };

  const finishDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    const current = dragVh ?? d.startVh;
    // A flick counts only if the finger was still moving at release.
    const vy = performance.now() - d.lastT > 100 ? 0 : d.vy;
    dragRef.current = null;
    setDragVh(null);

    const idx = ORDER.indexOf(detent);
    if (vy > 0.45 && idx < ORDER.length - 1) {
      onDetentChange(ORDER[idx + 1]);
      return;
    }
    if (vy < -0.45 && idx > 0) {
      onDetentChange(ORDER[idx - 1]);
      return;
    }
    let best: SheetDetent = detent;
    let bestDist = Infinity;
    for (const key of ORDER) {
      const dist = Math.abs(current - DETENT_VH[key]);
      if (dist < bestDist) {
        bestDist = dist;
        best = key;
      }
    }
    onDetentChange(best);
  };

  const cycleDetent = () => {
    onDetentChange(detent === 'peek' ? 'half' : detent === 'half' ? 'full' : 'peek');
  };

  return (
    <section
      aria-label="Calculator sheet"
      style={{ height: `max(118px, ${heightVh}dvh)` }}
      className={cn(
        'fixed inset-x-2 bottom-[max(8px,env(safe-area-inset-bottom,0px))] z-20 flex flex-col',
        detent === 'full' && 'inset-x-1',
        !isDragging && 'transition-[height,left,right] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]',
      )}
    >
      <div
        className={cn(
          'surface-glass flex min-h-0 flex-1 flex-col overflow-hidden',
          detent === 'peek' && 'justify-between',
          detent === 'full' ? 'rounded-2xl' : 'rounded-[22px]',
        )}
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className="shrink-0 cursor-grab select-none touch-none px-3.5 pt-1.5 pb-2 active:cursor-grabbing"
        >
          <button
            type="button"
            aria-label={`Resize sheet (currently ${detent})`}
            onClick={cycleDetent}
            className="flex w-full justify-center py-1.5 cursor-pointer"
          >
            <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
          </button>
          <div className="flex items-center justify-between gap-2">{header}</div>
        </div>

        {detent !== 'peek' && (
          <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-3 pb-2.5 pt-0.5">
            {children}
          </div>
        )}

        <div className="shrink-0 border-t border-[var(--border)] bg-[color-mix(in_srgb,var(--surface)_92%,transparent)]">
          {composer}
        </div>
      </div>
    </section>
  );
}
