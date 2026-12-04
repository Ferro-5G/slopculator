import { stepSliderAnimation, type SliderDirection, type SliderRange } from '../ui/slider';
import type { Row } from './docmodel';
import { h, icon } from './dom';
import { dragEnds, putLine, setLineText, undos } from './edits';
import { motionNow } from './feedback';
import { doc, recompute, results, rowIndex } from './sheet';

type SliderRow = Extract<Row, { kind: 'expr' }>;
const speeds = [0.5, 1, 2] as const;
interface Playback {
  row: SliderRow;
  name: string;
  range: SliderRange;
  before: string;
  text: string;
  position: number;
  value: number;
  dir: SliderDirection;
  speed: number;
  time: number | null;
}
const playing = new Map<string, Playback>();
export const hasSliderPlayback = (): boolean => playing.size > 0;
export const playbackRange = (id: string): SliderRange | undefined => playing.get(id)?.range;

export function pauseSlider(id: string): void {
  const state = playing.get(id);
  if (!state) return;
  playing.delete(id);
  if (state.before !== state.text && state.row === doc.rows[rowIndex(id)] && state.row.text === state.text) {
    undos.push({
      label: `Animated ${state.name}`,
      undo: () => setLineText(id, state.before),
      redo: () => setLineText(id, state.text),
    });
  }
  syncControls(id);
  recompute();
}

export function pauseSliders(): void {
  for (const id of playing.keys()) pauseSlider(id);
}

/** Shares the sheet's frame so all changed values are evaluated together. */
export function advanceSliders(now: number): boolean {
  let changed = false;
  const motionScale = motionNow() === 'full' ? 1 : 0.5;
  for (const [id, state] of playing) {
    if (state.row !== doc.rows[rowIndex(id)] || state.row.text !== state.text || document.hidden) {
      pauseSlider(id);
      continue;
    }
    const elapsed = state.time === null ? 0 : (now - state.time) / 1000;
    state.time = now;
    const next = stepSliderAnimation(state.position, state.range, state.dir, elapsed, speeds[state.speed] * motionScale);
    state.position = next.position;
    state.dir = next.dir;
    if (elapsed > 0 && next.value !== state.value) {
      state.value = next.value;
      state.text = `${state.name} = ${next.value}`;
      putLine(state.row, state.text);
      changed = true;
    }
    if (next.done) pauseSlider(id);
  }
  return changed;
}

export function sliderPlayback(id: string, name: string, track: HTMLInputElement): HTMLElement {
  const play = h('button', { class: 'slider-play', type: 'button' });
  const speed = h('button', { class: 'slider-speed', type: 'button', hidden: true });
  const slot = h('span', { class: 'slider-speed-slot' }, speed);
  const controls = h('div', { class: 'slider-playback', 'data-row': id, 'data-name': name }, play, slot);
  track.addEventListener('pointerdown', ({ pointerId }) => {
    if (!playing.has(id)) return;
    // Keep the thumb under the pointer when phone Cascade hides the speed button.
    slot.classList.add('held');
    const listeners = new AbortController();
    const release = (event: Event) => {
      if (event instanceof PointerEvent && event.pointerId !== pointerId) return;
      listeners.abort();
      slot.classList.remove('held');
      recompute();
    };
    const signal = listeners.signal;
    window.addEventListener('pointerup', release, { capture: true, signal });
    window.addEventListener('pointercancel', release, { capture: true, signal });
    window.addEventListener('blur', release, { signal });
    pauseSlider(id);
  });
  play.addEventListener('click', () => {
    if (playing.has(id)) {
      pauseSlider(id);
      return;
    }
    const index = rowIndex(id);
    const row = doc.rows[index];
    const result = results[index];
    if (row?.kind !== 'expr' || result?.id !== id || result.slider?.name !== name || document.hidden) return;
    const range = { min: Number(track.min), max: Number(track.max), step: Number(track.step) };
    const value = result.slider.value;
    dragEnds();
    playing.set(id, { row, name, range, before: row.text, text: row.text, position: value, value, dir: 1, speed: 1, time: null });
    syncControls(id);
    recompute();
  });
  speed.addEventListener('click', () => {
    const state = playing.get(id);
    if (!state) return;
    state.speed = (state.speed + 1) % speeds.length;
    syncControls(id);
  });
  paintControls(controls);
  return controls;
}

function syncControls(id: string): void {
  for (const controls of document.querySelectorAll<HTMLElement>(`.slider-playback[data-row="${CSS.escape(id)}"]`)) paintControls(controls);
}

function paintControls(controls: HTMLElement): void {
  const state = playing.get(controls.dataset.row!);
  const name = controls.dataset.name!;
  const [play, speed] = controls.querySelectorAll('button');
  const action = state ? 'Pause' : 'Play';
  play.setAttribute('aria-label', `${action} animation for ${name}`);
  play.classList.toggle('playing', !!state);
  play.replaceChildren(icon(state ? 'pause' : 'play'));
  if (!state && document.activeElement === speed) play.focus();
  speed.hidden = !state;
  if (state) {
    const label = `${speeds[state.speed]}×`;
    speed.textContent = label;
    speed.setAttribute('aria-label', `Animation speed for ${name}, ${label}`);
  }
}
