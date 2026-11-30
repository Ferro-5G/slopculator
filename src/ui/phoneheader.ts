// The portrait phone header's measurements, the same on iOS (CanvasHeader.ios.tsx), Android (CanvasHeader.tsx) and
// the phone web (canvas.css, which writes them as px). Words sit in capsules padded for their round ends (capsule.ts).
import { capsulePadding } from './capsule.ts';
import { FIND_WORD_MIN_W } from './breakpoints.ts';

export const PHONE_HEADER = {
  /** Between the buttons. */
  gap: 4,
  /** In from the screen's sides. */
  side: 10,
  /** The round buttons: the mark, Nodes, History, and Find once it's a magnifier. */
  round: 34,
  /** Modes, Find and File: 14 pt words in a capsule this tall. */
  wordH: 33,
  /** The padding each word should look like it has, before its round ends are added back. */
  wordPad: 9,
  /** Deg | Rad: its width, its height, and the padding round its two halves. */
  angleW: 80,
  angleH: 31,
  anglePad: 2,
} as const;

/** At this width and under, the header tightens: 8 in from the sides, the words' padding 8 plus their round ends. */
export const TIGHT_HEADER_MAX_W = 375;

/** How a portrait phone header of this width lays out its words. Narrower than any iPhone (under 375), the words take
 * a plain 6 pt and give up the round-end correction so History stays on screen. */
export function phoneHeaderLayout(width: number): { findIcon: boolean; side: number; wordPad: number } {
  const tight = width <= TIGHT_HEADER_MAX_W;
  return {
    findIcon: width < FIND_WORD_MIN_W,
    side: tight ? 8 : PHONE_HEADER.side,
    wordPad: width < 375 ? 6 : capsulePadding(PHONE_HEADER.wordH, tight ? 8 : PHONE_HEADER.wordPad),
  };
}
