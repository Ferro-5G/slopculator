import { MARK } from '../ui/mark';

/**
 * Slopculator's mark as the phone app draws it: the bell curve in the text colour on its axis, the left tail shaded
 * with the accent. The view box is the mark's own square, so it fills the size it is given.
 */
export const BrandMark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="1.2 1.3 13.6 13.6" fill="none" aria-hidden="true" className="brand-mark shrink-0">
    <path d={MARK.tail} className="brand-mark-tail" />
    <path d={MARK.curve} stroke="currentColor" strokeWidth={MARK.curveWidth} strokeLinecap="round" strokeLinejoin="round" />
    <path d={MARK.axis} stroke="currentColor" strokeOpacity={MARK.axisAlpha} strokeWidth={MARK.axisWidth} strokeLinecap="round" />
  </svg>
);
