import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { numberAt, SCRUB_SLOP, TOUCH_SLOP, scrubAt, scrubBy, scrubLine, scrubPlace, scrubSpeed, scrubTo, startScrub, type ScrubMove } from '../ui/scrub';

interface NumberDrag {
  /** The line as it is now, trimmed, as MathView places its numbers. */
  line: string;
  enabled: boolean;
  /** Whether a finger can land beside a number to take hold of it. Only where the whole line leaves sideways moves to us. */
  reach: boolean;
  onStart: () => void;
  onChange: (line: string) => void;
  /** The number is let go: what it did so far is one step to undo. */
  onEnd: () => void;
  /** Escape in the middle of a drag, or the browser taking the finger to scroll: either takes the whole drag back. */
  onCancel: () => void;
}

/** How near a finger has to land to a number to take hold of it, in px: digits are narrower than a fingertip. */
const REACH = 22;

interface Press { pointer: number; at: number; read: string; x: number; y: number }

/**
 * Changing the numbers of a line by dragging them, or from the keyboard: with the line focused, Left and Right pick a
 * number and Up and Down change it. `bind` goes on the line, whose numbers MathView has marked with data-at.
 */
export function useNumberDrag({ line, enabled, reach, onStart, onChange, onEnd, onCancel }: NumberDrag) {
  /** Where the picked number is in the line, and whether the keyboard picked it. */
  const [picked, setPicked] = useState<{ at: number; keys: boolean } | null>(null);
  const press = useRef<Press | null>(null);
  const move = useRef<ScrubMove | null>(null);
  const captured = useRef(false);
  /** The line as this drag found it and each way it has left it. React can be a few moves behind, so `line` may be any of them. */
  const written = useRef(new Set<string>());
  /** Letting go of a drag is also a click on the line, which would open it. */
  const swallow = useRef(false);

  const apply = (next: ScrubMove) => {
    const text = scrubLine(next), was = move.current && scrubLine(move.current);
    move.current = next;
    if (text === was) return;
    written.current.add(text);
    setPicked({ at: scrubPlace(next), keys: !captured.current });
    onChange(text);
  };
  const begin = (next: ScrubMove) => {
    move.current = next;
    written.current = new Set([line]);
    onStart();
  };
  const letGo = () => {
    press.current = null;
    captured.current = false;
    if (move.current) onEnd();
    move.current = null;
    setPicked(null);
  };
  const takeBack = () => {
    if (captured.current) {
      // Let go first, so that the step it takes back is still the open one.
      move.current = null;
      onCancel();
    }
    letGo();
  };
  const numbers = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-at]')];
  const numberUnder = (e: PointerEvent<HTMLElement>): HTMLElement | null => {
    const target = e.target as Element;
    const hit = target.closest<HTMLElement>('[data-at]');
    if (hit || !reach || e.pointerType === 'mouse' || target.closest('button')) return hit;
    const away = (n: HTMLElement) => {
      const { left, right, top, bottom } = n.getBoundingClientRect();
      return Math.hypot(Math.max(left - e.clientX, 0, e.clientX - right), Math.max(top - e.clientY, 0, e.clientY - bottom));
    };
    const [nearest] = numbers(e.currentTarget).sort((a, b) => away(a) - away(b));
    return nearest && away(nearest) <= REACH ? nearest : null;
  };

  const bind = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      swallow.current = false;
      letGo();
      if (!enabled || !e.isPrimary || e.button !== 0) return;
      const number = numberUnder(e);
      if (!number) return;
      press.current = { pointer: e.pointerId, at: Number(number.dataset.at), read: number.textContent, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held || held.pointer !== e.pointerId) return;
      // Let go outside the line, before the drag had the pointer: no release came here.
      if (!(e.buttons & 1)) return letGo();
      if (!captured.current) {
        const across = Math.abs(e.clientX - held.x);
        // A finger going mostly up or down is scrolling the page. A mouse scrolls with its wheel, so any way across will do.
        if (e.pointerType === 'mouse' ? across < SCRUB_SLOP : across < TOUCH_SLOP || across < Math.abs(e.clientY - held.y)) return;
        const scrub = scrubAt(line, held.at, held.read);
        if (!scrub) return letGo();
        captured.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setPicked({ at: held.at, keys: false });
        begin(startScrub(scrub, held.x));
      }
      // Something else has rewritten the line, such as another tab: its change stands, and the drag is over.
      if (!written.current.has(line)) {
        swallow.current = true;
        return letGo();
      }
      apply(scrubTo(move.current!, e.clientX, scrubSpeed(e)));
    },
    onPointerUp: () => {
      if (captured.current) swallow.current = true;
      letGo();
    },
    // The browser took the finger for scrolling, which should never change a line.
    onPointerCancel: takeBack,
    onBlur: () => { if (!captured.current && picked) letGo(); },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && (picked || captured.current)) {
        e.preventDefault();
        e.stopPropagation();
        if (captured.current) swallow.current = true;
        takeBack();
        return;
      }
      // Enter would open the line in the composer as it is halfway through the drag.
      if (captured.current && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      if (!enabled || captured.current || e.target !== e.currentTarget || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const all = numbers(e.currentTarget);
        if (!all.length || e.altKey) return;
        e.preventDefault();
        const now = picked ? all.findIndex((n) => Number(n.dataset.at) === picked.at) : -1;
        const next = e.key === 'ArrowRight' ? Math.min(now + 1, all.length - 1) : now < 0 ? all.length - 1 : Math.max(now - 1, 0);
        if (next === now) return;
        letGo();
        setPicked({ at: Number(all[next].dataset.at), keys: true });
        return;
      }
      const steps = { ArrowUp: 1, ArrowDown: -1, PageUp: 1, PageDown: -1 }[e.key];
      if (!steps || !picked) return;
      e.preventDefault();
      // A run of presses goes on from where it was, unless something else has changed the line since.
      if (!move.current || scrubLine(move.current) !== line) {
        const read = numberAt(line, picked.at);
        const scrub = read === null ? null : scrubAt(line, picked.at, read);
        if (!scrub) return letGo();
        begin(startScrub(scrub));
      }
      apply(scrubBy(move.current!, steps, e.key.startsWith('Page') ? 100 : scrubSpeed(e)));
    },
  };

  return {
    bind,
    /** The picked number, as the line has it now: Undo can change it while it's picked. */
    picked: picked && { ...picked, text: numberAt(line, picked.at) },
    /** A finger held still opens the line's menu, and one that has begun to drag doesn't. Whichever comes first has it. */
    menuMayOpen: () => {
      if (captured.current) return false;
      press.current = null;
      return true;
    },
    /** Whether the click that follows a press was the end of a drag. */
    wasDrag: () => {
      const was = swallow.current;
      swallow.current = false;
      return was;
    },
  };
}
