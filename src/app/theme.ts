import { type AppearanceChoice, appearancePatch, appearanceOf, GRAPH_RATE_NAMES, GRAPH_RATE_NOTE, graphFrameGap, type GraphRatePref, MOTION_NAMES, type MotionPref, type WebTheme, themeOfChoice, type ThemeValue } from '../ui/appearance';
import { CURVES } from '../ui/document';
import { syncers } from './controls';
import { h } from './dom';
import { motionNow, osReduceMotion } from './feedback';
import { syncSheetTitle, buildMenu } from './file';
import { fitKeyLabels, switchPadSide } from './keypad';
import { exampleGraph, graph } from './layout';
import { dark } from './platform';
import { doc, saveSoon, recompute } from './sheet';
import { settleMotions } from './motion';

export let curveColors: string[] = [];

/** The theme a person picked, in Modes or Find: on the page at once, and kept. */
export function setAppearance(change: Partial<AppearanceChoice>): void {
  Object.assign(doc.ui, appearancePatch(doc.ui, change));
  applyTheme();
  saveSoon();
  syncers.forEach((s) => s());
}
/** Kept for programmatic testing via the page API. */
export function setThemeValue(t: ThemeValue): void {
  setAppearance(appearanceOf({ theme: t }));
}

const motionSel = h('select', { class: 'motion', title: 'Reduced keeps quick fades without bounce or slide.', 'aria-label': 'Motion' },
  ...MOTION_NAMES.map(([v, label]) => h('option', { value: v }, label)),
);
const motionNote = h('div', { class: 'menu-note', hidden: true }, 'Reduce motion is on in system settings, so Full acts like Reduced.');
const rateSel = h('select', { class: 'motion', title: GRAPH_RATE_NOTE, 'aria-label': 'Graph frame rate' },
  ...GRAPH_RATE_NAMES.map(([v, label]) => h('option', { value: v }, label)),
) as HTMLSelectElement;

export function setGraphRate(r: GraphRatePref): void {
  doc.ui.graphRate = r;
  applyMotion();
  saveSoon();
}
export function setMotion(m: MotionPref): void {
  doc.ui.motion = m;
  applyMotion();
  saveSoon();
}
function applyMotion(): void {
  const motion = motionNow();
  document.documentElement.dataset.motion = motion;
  motionSel.value = doc.ui.motion ?? 'full';
  motionNote.hidden = !osReduceMotion.matches;
  graph.motionOff = motion !== 'full';
  if (motion !== 'full') settleMotions();
  graph.frameGap = graphFrameGap(doc.ui.graphRate);
  rateSel.value = doc.ui.graphRate ?? 'high';
}

const deviceSlot = h('div', { class: 'device-slot' });
export function syncAppearanceSlots(): void {
  const padLeft = !!doc.ui.padLeft;
  const setPadSide = (left: boolean) => { if (!!doc.ui.padLeft !== left) { switchPadSide(); buildMenu(); } };
  deviceSlot.replaceChildren(
    h('div', { class: 'menu-row' },
      h('span', {}, 'Number pad'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Number pad' },
        h('button', { type: 'button', 'aria-pressed': String(padLeft), onclick: () => setPadSide(true) }, 'Left'),
        h('button', { type: 'button', 'aria-pressed': String(!padLeft), onclick: () => setPadSide(false) }, 'Right'),
      )),
  );
}

export const appearBody = h('div', { class: 'appear-body' },
  h('label', { class: 'menu-row' }, h('span', {}, 'Motion'), motionSel),
  motionNote,
  h('label', { class: 'menu-row' }, h('span', {}, 'Graph frame rate'), rateSel),
  deviceSlot,
);
export const themeIsLight = () => { const t = resolvedTheme(); return t === 'paper' || t === 'contrastLight'; };

function resolvedTheme(): WebTheme {
  return themeOfChoice(appearanceOf(doc.ui), dark.matches);
}
/**
 * The order is the point: the theme is set before anything reads its colors, the curve colors before what draws with
 * them, and the graph and the keys' fit last.
 */
export function applyTheme(): void {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.look = 'modern';
  applyMotion();
  syncSheetTitle();
  const cs = getComputedStyle(document.documentElement);
  curveColors = Array.from({ length: CURVES }, (_, i) => cs.getPropertyValue(`--curve-${i + 1}`).trim());
  // The browser's own bars take the page's color.
  const chromeBg = cs.getPropertyValue('--bg').trim();
  const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')];
  const meta = metas[0] ?? h('meta', { name: 'theme-color' });
  if (!meta.isConnected) document.head.append(meta);
  meta.removeAttribute('media');
  meta.content = chromeBg;
  for (const extra of metas.slice(1)) extra.remove();
  graph.refreshTheme();
  exampleGraph.refreshTheme();
  recompute();
  fitKeyLabels();
}

export function initTheme(): void {
  rateSel.addEventListener('change', () => setGraphRate(rateSel.value as GraphRatePref));
  motionSel.addEventListener('change', () => {
    setMotion(motionSel.value as MotionPref);
  });
  osReduceMotion.addEventListener('change', applyMotion);
}
