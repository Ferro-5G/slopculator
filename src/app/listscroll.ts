import { listEl } from './layout';

/** How far a revealed line is kept from the edge it came in by, so a little of the next one shows past it. */
const CLEAR = 12;

/** Scrolls the sheet just far enough to show a line whole, clear of the bars that float over the list on a phone. */
export function revealRow(el: HTMLElement): void {
  if (el.parentElement !== listEl) return;
  const cs = getComputedStyle(listEl);
  const list = listEl.getBoundingClientRect();
  const row = el.getBoundingClientRect();
  const top = list.top + (parseFloat(cs.scrollPaddingTop) || 0) + CLEAR;
  const bottom = list.bottom - (parseFloat(cs.scrollPaddingBottom) || 0) - CLEAR;
  if (row.top < top || row.height > bottom - top) listEl.scrollTop += row.top - top;
  else if (row.bottom > bottom) listEl.scrollTop += row.bottom - bottom;
}
