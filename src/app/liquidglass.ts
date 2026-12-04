// Mobile-web Liquid Glass controller driven by bilalgursen/liquid-glass's zero-dependency WebGL2 engine.
// Active on narrow (phone) Modern viewports when High Contrast is off; falls back to CSS automatically
// without WebGL2, on wide desktop viewports, and in High Contrast themes.
import { drawAround, drawDom } from './glass/dom-snapshot';
import {
  BUD,
  DESIGN_HEIGHT,
  PULL,
  SPRINGS,
  clamp,
  cohesionSoftness,
  getGlassEngine,
  lerp,
  mixRgb,
  rgbCss,
  smooth,
  stepSpring,
  surfaceColorOf,
  type GlassView,
  type Rgb,
  type Spring,
} from './glass/engine';
import { motionNow } from './feedback';
import { leftPane, listEl, modeBar, toast } from './layout';
import { narrow } from './platform';

export type GlassMaterial = 'clear' | 'tinted';
export type GlassDroplet = 'none' | 'apart' | 'merged';

export type GlassOptics = {
  tintColor?: string;
  borderColor?: string;
  borderAlpha?: number;
  borderWidth?: number;
  outlineColor?: string;
  outlineAlpha?: number;
  outlineWidth?: number;
  frostMix?: number;
  frostEdge?: number;
  saturation?: number;
  clearBlur?: number;
  clearBlurEdge?: number;
  refraction?: number;
  bendMode?: 'edge' | 'radial';
  bendDepth?: number;
  bendCurve?: number;
  dispersion?: number;
  magnify?: number;
  light?: number;
  rim?: number;
  rimWidth?: number;
  bevel?: number;
  fresnel?: number;
  inner?: number;
  reflection?: number;
  caustic?: number;
  mirror?: number;
  cursorLight?: boolean;
  shadow?: number;
  shadowSoftness?: number;
  shadowOffset?: number;
  shadowFlush?: boolean;
};

export type GlassLayerOptions = {
  material?: GlassMaterial;
  droplet?: GlassDroplet;
  tint?: number;
  blur?: number;
  backdrop?: string;
  swell?: boolean;
  pull?: boolean;
  restHeight?: number;
  optics?: GlassOptics;
  /** Resolve dynamic theme optics on each refresh/render. */
  preset?: 'pill' | 'starter' | 'toast' | 'search';
};

export interface GlassHandle {
  setDroplet: (mode: GlassDroplet) => void;
  repaint: () => void;
  measure: () => void;
  destroy: () => void;
}

const PRESS_SCALE = 1.08;
const HOVER_SCALE = 1.04;
const HOVER_GROW = 0.08;
const MAX_GROW_PX = 6;
const DROPLET_GAP = 0.25;

// Shared dark Liquid Glass optics; tintColor is resolved dynamically from the active theme's
// --surface-glass-tint / --surface-glass-search tokens so OLED, Ink, and Paper stay 100% consistent.
const DARK_PILL_OPTICS: GlassOptics = {
  borderColor: '#ffffff',
  borderAlpha: 0.22,
  borderWidth: 0.85,
  refraction: 1.12,
  dispersion: 0.04,
  rim: 0.62,
  fresnel: 0.56,
  inner: 0.14,
  reflection: 0.32,
  saturation: 1.38,
  shadow: 0.65,
  shadowFlush: true,
};

// Look G: Clear Liquid Glass for the Light theme (#f3f5f9).
const CLEAR_LIGHT_OPTICS: GlassOptics = {
  tintColor: '#ffffff',
  borderColor: '#ffffff',
  borderAlpha: 0.65,
  borderWidth: 1,
  refraction: 1.15,
  dispersion: 0.14,
  rim: 1.0,
  saturation: 1.45,
  shadow: 0.7,
  shadowFlush: true,
};

// One shared Find material for both the search pill/droplets and the results sheet:
// enough frost to keep rows effortless to read over curves, with subtle rim refraction so both pieces match.
const DARK_SEARCH_OPTICS: GlassOptics = {
  borderColor: '#ffffff',
  borderAlpha: 0.28,
  borderWidth: 1,
  outlineColor: '#000000',
  outlineAlpha: 0.19,
  outlineWidth: 0.85,
  inner: 0.28,
  reflection: 0.3,
  caustic: 0.16,
  rim: 0.98,
  mirror: 0.22,
  saturation: 1.2,
  frostEdge: 0.6,
  shadow: 1.35,
  shadowSoftness: 3.2,
  shadowOffset: 1.5,
  shadowFlush: true,
};

const SEARCH_LIGHT_OPTICS: GlassOptics = {
  tintColor: '#ffffff',
  borderColor: '#ffffff',
  borderAlpha: 0.74,
  borderWidth: 1,
  outlineColor: '#000000',
  outlineAlpha: 0.08,
  outlineWidth: 0.85,
  inner: 0.22,
  reflection: 0.22,
  caustic: 0.16,
  rim: 0.85,
  mirror: 0.22,
  saturation: 1.15,
  frostEdge: 0.6,
  shadow: 1.2,
  shadowSoftness: 3.0,
  shadowOffset: 1.4,
  shadowFlush: true,
};

function themeSurfaceToken(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function isLightTheme(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'paper' || t === 'contrastLight';
}

function isHighContrast(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'contrast' || t === 'contrastDark' || t === 'contrastLight';
}

export function phoneGlassActive(): boolean {
  return narrow.matches && !isHighContrast() && getGlassEngine() !== null;
}

function resolvePreset(preset: GlassLayerOptions['preset'], fallbackTint: number, fallbackBlur: number, fallbackOptics?: GlassOptics): { tint: number; blur: number; optics: GlassOptics } {
  const light = isLightTheme();
  const darkPill: GlassOptics = { ...DARK_PILL_OPTICS, tintColor: themeSurfaceToken('--surface-glass-tint', '#29292c') };
  const darkSearch: GlassOptics = { ...DARK_SEARCH_OPTICS, tintColor: themeSurfaceToken('--surface-glass-search', '#141416') };
  if (preset === 'pill') {
    return light
      ? { tint: 0.34, blur: 1.6, optics: CLEAR_LIGHT_OPTICS }
      : { tint: 0.17, blur: 1.8, optics: darkPill };
  }
  if (preset === 'starter') {
    return light
      ? { tint: 0.38, blur: 2.0, optics: CLEAR_LIGHT_OPTICS }
      : { tint: 0.18, blur: 1.8, optics: darkPill };
  }
  if (preset === 'toast') {
    return light
      ? { tint: 0.42, blur: 2.0, optics: CLEAR_LIGHT_OPTICS }
      : { tint: 0.24, blur: 2.4, optics: darkPill };
  }
  if (preset === 'search') {
    return light
      ? { tint: 0.8, blur: 10, optics: SEARCH_LIGHT_OPTICS }
      : { tint: 0.8, blur: 10, optics: darkSearch };
  }
  return { tint: fallbackTint, blur: fallbackBlur, optics: fallbackOptics ?? (light ? CLEAR_LIGHT_OPTICS : darkPill) };
}

export function attachGlassLayer(host: HTMLElement, opts: GlassLayerOptions = {}): GlassHandle {
  const engine = getGlassEngine();
  if (!engine) {
    return { setDroplet: () => {}, repaint: () => {}, measure: () => {}, destroy: () => {} };
  }

  host.dataset.glassHost = '';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.glassCanvas = '';
  Object.assign(canvas.style, {
    position: 'absolute',
    zIndex: '-1',
    maxWidth: 'none',
    pointerEvents: 'none',
    width: '0px',
    height: '0px',
  });
  host.prepend(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return { setDroplet: () => {}, repaint: () => {}, measure: () => {}, destroy: () => {} };
  }

  const material = opts.material ?? 'clear';
  const clear = material === 'clear';
  const swellOpt = opts.swell ?? true;
  const pullOpt = opts.pull ?? true;
  const backdrop = opts.backdrop;
  let dropletMode: GlassDroplet = opts.droplet ?? 'none';

  let w = 0;
  let h = 0;
  let hasDroplet = false;
  let corner: number | null = null;
  let surface: Rgb = [0, 0, 0];
  let color: [Rgb, Rgb] = [[0, 0, 0], [0, 0, 0]];
  let border: [Rgb, Rgb] | null = null;
  let borderAlpha = 1;
  let outline: { color: Rgb; alpha: number } | null = null;
  let colorT = 1;
  let unpaintable = false;
  let pressed = false;
  let hovered = false;
  let ready = false;
  let destroyed = false;

  const page = {
    canvas: document.createElement('canvas'),
    ctx: null as CanvasRenderingContext2D | null,
    key: '',
    at: 0,
    stale: true,
    fill: '',
    near: undefined as Element[] | undefined,
  };

  const press: Spring = { x: 0, v: 0 };
  const growX: Spring = { x: 0, v: 0 };
  const growY: Spring = { x: 0, v: 0 };
  const scale: Spring = { x: 1, v: 0 };
  const drop: Spring = { x: dropletMode === 'apart' ? 1 : 0, v: 0 };
  let buds: { x: number; y: number; r: number; el: HTMLElement }[] = [];
  const rode: string[] = [];
  const ride = (i: number, dx: number, size: number, out: number) => {
    const key = `${dx.toFixed(1)}|${size.toFixed(3)}|${out.toFixed(3)}`;
    if (rode[i] === key) return;
    rode[i] = key;
    const st = buds[i].el.style;
    st.setProperty('--glass-drop-x', `${dx.toFixed(1)}px`);
    st.setProperty('--glass-drop-size', size.toFixed(3));
    st.setProperty('--glass-drop-out', out.toFixed(3));
  };
  let budPull = 0;
  let budClock = dropletMode === 'apart' ? 5 : 0;
  const budSprings: Spring[] = [];
  let closing = dropletMode === 'apart' ? 0 : 1;
  let unstretched = '';
  let unstretchedAt = '';

  const motionAllowed = () => motionNow() === 'full';
  const maxScale = () => 1 + (2 * MAX_GROW_PX) / Math.max(w, 1);

  const view: GlassView = {
    canvas,
    ctx,
    dirty: true,
    visible: false,
    button: swellOpt,
    pull: pullOpt && swellOpt,
    grow: 1,
    step: (dt, reducedMotion) => {
      const still = reducedMotion || !motionAllowed();
      view.pull = pullOpt && swellOpt && !still;
      view.button = swellOpt && !still;
      if (still) {
        press.x = growX.x = growY.x = press.v = growX.v = growY.v = 0;
        drop.x = hasDroplet && dropletMode === 'apart' ? 1 : 0;
        drop.v = 0;
        for (let i = 0; i < buds.length; i++) {
          const b = (budSprings[i] ??= { x: drop.x, v: 0 });
          b.x = drop.x;
          b.v = 0;
        }
        closing = drop.x ? 0 : 1;
        scale.x = 1;
        view.grow = 1;
        if (colorT !== 1) view.dirty = true;
        colorT = 1;
        return false;
      }
      const hov = hovered ? 1 : 0;
      const down = pressed || (swellOpt && view.held === true);
      const target = down ? Math.min(PRESS_SCALE, maxScale()) : hov ? Math.min(HOVER_SCALE, maxScale()) : 1;
      const a = stepSpring(press, down ? 1 : 0, SPRINGS.press, dt);
      const b = stepSpring(growX, hov, SPRINGS.hoverX, dt);
      const c = stepSpring(growY, hov, SPRINGS.hoverY, dt);
      const d = stepSpring(scale, target, SPRINGS.press, dt);
      const apart = dropletMode === 'apart' && view.visible && !pressed;
      const row = buds.length > 0;
      let e = hasDroplet
        ? stepSpring(drop, apart ? 1 : 0, row ? (apart ? SPRINGS.budBody : SPRINGS.budIn) : apart ? SPRINGS.dropletOut : SPRINGS.dropletIn, dt)
        : false;
      budClock = row && apart ? budClock + dt : 0;
      for (let i = 0; i < buds.length; i++) {
        const out = apart && budClock >= BUD.wait + (i ? BUD.lead + (i - 1) * BUD.stagger : 0);
        if (stepSpring((budSprings[i] ??= { x: 0, v: 0 }), out ? 1 : 0, out ? SPRINGS.budOut : SPRINGS.budIn, dt) || (apart && !out)) e = true;
      }
      closing = clamp(closing + (apart ? -1 : 1) * dt * 12);
      view.grow = scale.x;
      const fading = 1 - colorT > 0.004;
      colorT = fading ? colorT + (1 - colorT) * Math.min(1, dt * 14) : 1;
      return a || b || c || d || e || fading;
    },
    lens: (refresh) => {
      const cfg = resolvePreset(opts.preset, opts.tint ?? 0.54, opts.blur ?? 3.5, opts.optics);
      const o = cfg.optics;
      if (refresh) {
        w = host.offsetWidth;
        h = host.offsetHeight;
        const rounding = getComputedStyle(host).borderTopLeftRadius;
        const px = rounding.endsWith('%') ? (Math.min(w, h) * parseFloat(rounding)) / 100 : parseFloat(rounding) || 0;
        corner = px >= Math.min(w, h) / 2 - 0.5 ? null : px;
        const had = hasDroplet;
        const marked = dropletMode === 'none' ? [] : ([...host.children].filter((el) => el.hasAttribute('data-glass-drop')) as HTMLElement[]);
        hasDroplet = marked.length > 0;
        buds =
          marked.length > 1
            ? marked
                .map((el) => ({ x: el.offsetLeft + host.clientLeft + el.offsetWidth / 2 - w / 2, y: el.offsetTop + host.clientTop + el.offsetHeight / 2 - h / 2, r: el.offsetWidth / 2, el }))
                .sort((a, b) => a.x - b.x)
                .slice(0, 4)
            : [];
        rode.length = 0;
        budPull = buds.length ? Math.max(0, w / 2 - (buds[0].x - buds[0].r - Math.max(0, buds[1].x - buds[1].r - buds[0].x - buds[0].r))) : 0;
        if (hasDroplet !== had) engine.wake();
        const s = engine.resolveColor(surfaceColorOf(host.parentElement));
        surface = [s[0], s[1], s[2]];
        if (clear) {
          const custom = o.tintColor || getComputedStyle(host).getPropertyValue('--glass-tint').trim();
          const luminance = 0.2126 * surface[0] + 0.7152 * surface[1] + 0.0722 * surface[2];
          const t = custom ? engine.resolveColor(custom) : null;
          const tc: Rgb = t ? [t[0], t[1], t[2]] : luminance > 0.5 ? [1, 1, 1] : [0, 0, 0];
          const tone = 0.2126 * tc[0] + 0.7152 * tc[1] + 0.0722 * tc[2] > 0.5 ? 'light' : 'dark';
          if (host.dataset.glassTone !== tone) host.dataset.glassTone = tone;
          color = [tc, tc];
          const bc = o.borderColor && (o.borderAlpha ?? 0) > 0 ? engine.resolveColor(o.borderColor) : null;
          border = bc ? [[bc[0], bc[1], bc[2]], [bc[0], bc[1], bc[2]]] : null;
          borderAlpha = bc ? clamp((o.borderAlpha ?? 0) * bc[3]) : 1;
          const oc = (o.outlineAlpha ?? 0) > 0 ? engine.resolveColor(o.outlineColor || '#000000') : null;
          outline = oc ? { color: [oc[0], oc[1], oc[2]], alpha: clamp((o.outlineAlpha ?? 0) * oc[3]) } : null;
          colorT = 1;
        } else {
          const hadReady = 'glassReady' in host.dataset;
          if (hadReady) delete host.dataset.glassReady;
          const st = getComputedStyle(host);
          const fill = engine.resolveColor(st.backgroundColor);
          const bw = st.borderTopStyle === 'solid' ? parseFloat(st.borderTopWidth) || 0 : 0;
          const bc = engine.resolveColor(st.borderTopColor);
          if (hadReady) host.dataset.glassReady = '';
          const next = mixRgb(surface, [fill[0], fill[1], fill[2]], fill[3]);
          const nextBorder: Rgb | null = bw > 0 && bc[3] > 0.02 ? mixRgb(next, [bc[0], bc[1], bc[2]], bc[3]) : null;
          unpaintable = fill[3] < 0.02 && !nextBorder;
          color = [next, next];
          border = nextBorder ? [nextBorder, nextBorder] : null;
          colorT = 1;
        }
      }
      if (w < 2 || h < 2 || unpaintable) return null;
      const p = clamp(press.x, -0.12, 1.15);
      const s = Math.max(0.5, scale.x);
      const k = lerp(1, Math.min(PRESS_SCALE, maxScale()), p) / s;
      const grow = (h * HOVER_GROW) / s;
      const row = buds.length > 0;
      const t = hasDroplet ? clamp(drop.x, 0, row ? 1.2 : 1.06) : 0;
      const pull = row ? budPull * t : h * (1 + DROPLET_GAP) * t;
      const sh = Math.max(1, opts.restHeight ?? h);
      const hy = (h / 2) * k + grow * growY.x;
      const dropX = (w / 2 - h / 2) * k + grow * lerp(growX.x - growY.x, growX.x * 0.5, smooth(0, 0.15, t));
      const swing = row ? Math.ceil((buds[buds.length - 1].x - (w / 2 - budPull)) * BUD.overshoot) + 2 : 0;
      const reach = Math.max((w / 2) * k + grow * growX.x, !row && t > 0.001 ? dropX + hy : 0);
      const px = view.pulled?.sx ?? 1;
      const py = view.pulled?.sy ?? 1;
      const most = px === 1 && py === 1 ? 0 : Math.max(w, h) <= PULL.smallUntil ? PULL.smallStretchMax : PULL.stretchMax;
      const melt = swellOpt ? Math.ceil(cohesionSoftness(h) / 4) + 3 : 0;
      const cast = (o.shadow ?? 1) > 0;
      const softly = (swellOpt ? 34 : 34 * 0.6) * Math.max(0.05, o.shadowSoftness ?? 1) * 1.5;
      const below = ((swellOpt ? 22 : 22 * 0.5) * Math.max(0, o.shadowOffset ?? 1) * 1.6 + softly) / DESIGN_HEIGHT;
      const beside = cast && (o.shadowSoftness ?? 1) > 1 ? Math.ceil((sh * softly) / DESIGN_HEIGHT) + 8 : 0;
      const padX = Math.max(8, Math.ceil(reach * (1 + most) - w / 2 + 2), melt, swing, beside);
      const padTop = Math.max(10, Math.ceil(hy * (1 + most) - h / 2 + 2), melt, Math.ceil(beside / 3));
      const padBottom = !cast ? padTop : Math.round(sh * Math.max(0.8, below + 0.08) + 4) + (beside ? 8 : 0);
      const origin = `${padX + w / 2}px ${padTop + h / 2}px`;
      const undo = px === 1 && py === 1 ? '' : `${(1 / px).toFixed(6)} ${(1 / py).toFixed(6)}`;
      if (undo !== unstretched || (undo && origin !== unstretchedAt)) {
        canvas.style.transformOrigin = unstretchedAt = origin;
        canvas.style.scale = unstretched = undo;
      }
      const rect = host.getBoundingClientRect();
      const pc = clamp(press.x);
      const unit = sh / DESIGN_HEIGHT;
      const bevel = lerp(DESIGN_HEIGHT * 0.42, 62, pc);
      const radius = corner === null ? 999 : corner * (hy / (h / 2));
      const strength = Math.max(clamp(o.light ?? 1, 0, 3), 1e-4);
      const bridge = h * 0.34 * py * smooth(0, 0.15, t) * (1 - smooth(0.8, 1, t));
      const dip = Math.hypot(hy * py, (pull * k * px) / 2) - hy * py;
      const droplets = !row
        ? undefined
        : buds.flatMap((b, i) => {
            const d = Math.min(budSprings[i]?.x ?? 0, 1 + BUD.overshoot);
            const size = lerp(BUD.seed, 1, smooth(0, Math.min(1, BUD.grown + i * BUD.grownStep), d));
            const x = lerp(lerp(buds[0].x, b.x, clamp(BUD.from)), b.x, d);
            ride(i, x - b.x, size, clamp(d));
            if (d <= 0.001) return [];
            const soft = sh * BUD.softness * smooth(0, 0.15, d) * (1 - smooth(0.8, 1, d));
            return [{ x, y: b.y, r: b.r * size, k: soft * (1 - 0.6 * closing) }];
          });
      return {
        left: -padX - host.clientLeft,
        top: -padTop - host.clientTop,
        width: w + 2 * padX,
        height: h + padTop + padBottom,
        unit,
        cx: padX + w / 2,
        cy: padTop + h / 2,
        hx: ((w / 2 - pull / 2) * k + grow * growX.x) * px,
        hy: hy * py,
        radius,
        bodyX: (-pull / 2) * k * px,
        droplets,
        droplet: !row && t > 0.001 ? { x: dropX * px, r: hy * py, k: lerp(bridge, Math.min(bridge, 4 * dip), closing) } : undefined,
        bevel: (corner === null ? bevel : Math.min(bevel, (radius / unit) * 1.2)) * Math.max(0.05, o.bevel ?? 1),
        band: corner === null || hasDroplet ? undefined : bevel * 0.35 * Math.max(0.05, o.bendDepth ?? 1),
        shadow: (0.12 * lerp(0.55, 1, pc) * Math.max(0, o.shadow ?? 1)) / strength,
        shadowSoftness: 34 * lerp(0.6, 1, pc) * Math.max(0.05, o.shadowSoftness ?? 1),
        shadowOffset: 22 * lerp(0.5, 1, pc) * Math.max(0, o.shadowOffset ?? 1),
        shadowFlush: o.shadowFlush,
        strength,
        tune: {
          rim: o.rim,
          rimWidth: o.rimWidth,
          fresnel: o.fresnel,
          inner: o.inner,
          reflection: o.reflection,
          caustic: o.caustic,
          mirror: o.mirror,
          bendCurve: o.bendCurve,
          bendDepth: o.bendDepth,
          saturation: o.saturation,
          frostEdge: o.frostEdge,
        },
        color: mixRgb(color[0], color[1], colorT),
        border: border ? mixRgb(border[0], border[1], colorT) : undefined,
        borderAlpha: clear ? borderAlpha : undefined,
        borderWidth: clear ? o.borderWidth : undefined,
        outline: clear && outline ? { ...outline, width: Math.max(0, o.outlineWidth ?? 1) } : undefined,
        surface,
        edgeClear: 0.2,
        cursorLight: o.cursorLight ?? true,
        pointerLight: true,
        reflection: !clear
          ? undefined
          : {
              height: sh,
              paint: (around, r2) => {
                const rr = host.getBoundingClientRect();
                const box = { left: rr.left + (rr.width - w) / 2 - padX, top: rr.top + (rr.height - h) / 2 - padTop, width: w + 2 * padX, height: h + padTop + padBottom };
                drawAround(around, (backdrop ? host.closest(backdrop) : null) ?? document.body, box, r2, {
                  skip: (el) => el === host || el.hasAttribute('data-glass-skip'),
                  onStale: dirty,
                });
              },
            },
        refraction: clear
          ? {
              paint: (back) => {
                back.translate(padX, padTop);
                const fill = rgbCss(surface);
                const recoloured = fill !== page.fill;
                page.fill = fill;
                back.fillStyle = fill;
                back.fillRect(-padX, -padTop, w + 2 * padX, h + padTop + padBottom);
                const root = (backdrop ? host.closest(backdrop) : null) ?? document.body;
                const rr = host.getBoundingClientRect();
                const lx = rr.left + (rr.width - w) / 2;
                const ly = rr.top + (rr.height - h) / 2;
                const targetCanvas = back.canvas;
                const key = `${targetCanvas.width}:${targetCanvas.height}:${Math.round(lx * 2)}:${Math.round(ly * 2)}:${Math.round(listEl.scrollTop)}`;
                const now = performance.now();
                if (!page.ctx) page.ctx = page.canvas.getContext('2d');
                const region = { left: lx - padX, top: ly - padTop, right: lx + w + padX, bottom: ly + h + padBottom };
                if (page.near !== view.near) {
                  page.near = view.near;
                  page.stale = true;
                }
                // Only re-snapshot the DOM when something behind the pill actually moved, scrolled, or marked stale
                // (never on a timer during unrelated keypad taps or slider drags).
                const again = !!page.ctx && (page.stale || key !== page.key);
                if (page.ctx && again) {
                  page.stale = false;
                  page.key = key;
                  page.at = now;
                  if (page.canvas.width !== targetCanvas.width || page.canvas.height !== targetCanvas.height) {
                    page.canvas.width = targetCanvas.width;
                    page.canvas.height = targetCanvas.height;
                  }
                  const pc2 = page.ctx;
                  pc2.setTransform(1, 0, 0, 1, 0, 0);
                  pc2.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
                  pc2.setTransform(back.getTransform());
                  drawDom(pc2, root, {
                    origin: { left: lx, top: ly },
                    region,
                    skip: (el) => el === host || el.hasAttribute('data-glass-skip') || !!view.near?.includes(el),
                    onStale: () => {
                      page.stale = true;
                      view.dirty = true;
                      engine.wake();
                    },
                  });
                }
                back.save();
                back.setTransform(1, 0, 0, 1, 0, 0);
                back.drawImage(page.canvas, 0, 0);
                back.restore();
                return again || recoloured;
              },
              refract: lerp(44, 37, pc) * Math.max(0, o.refraction ?? 1),
              magnify: Math.max(0, o.magnify ?? 0),
              dispersion: Math.max(0, o.dispersion ?? 0.12),
              blurCenter: Math.max(0, o.clearBlur ?? 0.35),
              blurEdge: Math.max(0, o.clearBlurEdge ?? 2.2),
              frost: clamp(cfg.tint),
              blur: cfg.blur,
              blurMix: o.frostMix,
              radial: o.bendMode === 'radial' ? 0.065 * Math.max(0, o.refraction ?? 1) : undefined,
            }
          : undefined,
        screenX: rect.left + rect.width / 2,
        screenY: rect.top + rect.height / 2,
        scale: rect.width / Math.max(w * px, 1e-3),
      };
    },
    drawn: () => {
      if (ready || destroyed) return;
      ready = true;
      host.dataset.glassReady = '';
    },
    lost: () => {
      ready = false;
      delete host.dataset.glassReady;
      view.grow = 1;
    },
  };

  const dirty = () => {
    if (destroyed) return;
    if (!canvas.isConnected && host.isConnected) host.prepend(canvas);
    page.stale = true;
    view.dirty = true;
    engine.wake();
  };
  const isDisabled = () => host.matches(":disabled, [aria-disabled='true']");
  const onDown = () => { if (!swellOpt || !motionAllowed() || isDisabled()) return; pressed = true; engine.wake(); };
  const onUp = () => { pressed = false; engine.wake(); };
  const onEnter = (e: PointerEvent) => { if (!swellOpt || !motionAllowed() || e.pointerType !== 'mouse' || isDisabled()) return; hovered = true; dirty(); };
  const onLeave = () => { pressed = false; hovered = false; dirty(); };

  host.addEventListener('pointerdown', onDown);
  host.addEventListener('pointerup', onUp);
  host.addEventListener('pointercancel', onUp);
  host.addEventListener('pointerenter', onEnter);
  host.addEventListener('pointerleave', onLeave);

  const io = new IntersectionObserver(([entry]) => {
    view.visible = entry.isIntersecting;
    dirty();
  });
  io.observe(host);
  const ro = new ResizeObserver(dirty);
  ro.observe(host);
  const mo = new MutationObserver(dirty);
  mo.observe(host, { attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'aria-pressed', 'aria-expanded'] });

  engine.add(view);

  return {
    setDroplet: (mode) => {
      if (dropletMode === mode) return;
      dropletMode = mode;
      dirty();
    },
    repaint: () => {
      if (destroyed) return;
      page.stale = true;
      view.repaint = true;
      engine.wake();
    },
    measure: dirty,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      engine.remove(view);
      io.disconnect();
      ro.disconnect();
      mo.disconnect();
      host.removeEventListener('pointerdown', onDown);
      host.removeEventListener('pointerup', onUp);
      host.removeEventListener('pointercancel', onUp);
      host.removeEventListener('pointerenter', onEnter);
      host.removeEventListener('pointerleave', onLeave);
      delete host.dataset.glassReady;
      delete host.dataset.glassTone;
      delete host.dataset.glassHost;
      for (const b of buds) for (const name of ['--glass-drop-x', '--glass-drop-size', '--glass-drop-out']) b.el.style.removeProperty(name);
      canvas.remove();
    },
  };
}

// Native-feeling GPU Liquid Glass sliding thumb for the Deg | Rad segmented control on phone web.
// Tracks the finger 1:1 with pointer capture and rubber-band edges during drag, then settles on the
// GPU compositor via a crisp spring curve while keeping the real DOM labels razor-sharp.
interface LensHandle {
  sync: (slide: boolean) => void;
  destroy: () => void;
}

const RUBBER_BAND = 0.18;

function attachSegLens(root: HTMLElement): LensHandle {
  const thumb = document.createElement('span');
  thumb.className = 'seg-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  root.prepend(thumb);
  root.dataset.segLive = '';

  type Slot = { el: HTMLButtonElement; x: number; w: number };
  let slots: Slot[] = [];
  let posX = 0;
  let curW = 0;
  let dragging = false;
  let moved = false;
  let suppressClickUntil = 0;
  let pointerId: number | null = null;
  let grabOffset = 0;
  let downClientX = 0;
  let hoverEl: HTMLButtonElement | null = null;
  let destroyed = false;

  const measureSlots = (): Slot[] => {
    const rr = root.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(root).paddingLeft) || 2;
    return [...root.querySelectorAll<HTMLButtonElement>('button')].map((el) => {
      const br = el.getBoundingClientRect();
      return { el, x: br.left - rr.left - pad, w: br.width };
    });
  };

  const activeSlot = (): Slot | null => {
    slots = measureSlots();
    if (!slots.length) return null;
    return slots.find((s) => s.el.getAttribute('aria-pressed') === 'true') ?? slots[0];
  };

  const setHover = (el: HTMLButtonElement | null) => {
    if (hoverEl === el) return;
    if (hoverEl) delete hoverEl.dataset.segHover;
    hoverEl = el;
    if (hoverEl) hoverEl.dataset.segHover = '';
  };

  const applyThumb = (x: number, w: number, sx: number, sy: number, animate: boolean) => {
    thumb.dataset.segAnim = animate && motionNow() === 'full' ? '1' : '0';
    thumb.style.width = `${w.toFixed(2)}px`;
    thumb.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
  };

  const sync = (slide: boolean) => {
    if (destroyed || dragging) return;
    const s = activeSlot();
    if (!s || s.w < 2) return;
    const shouldAnimate = slide && curW >= 2 && Math.abs(s.x - posX) > 0.5;
    posX = s.x;
    curW = s.w;
    applyThumb(posX, curW, 1, 1, shouldAnimate);
  };

  const nearestByCenter = (center: number): Slot | null => {
    let best: Slot | null = null;
    let bestD = Infinity;
    for (const s of slots) {
      const d = Math.abs(s.x + s.w / 2 - center);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || destroyed) return;
    if (!(e.target instanceof Element) || !e.target.closest('button')) return;
    const cur = activeSlot();
    if (!cur || cur.w < 2) return;
    const rr = root.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(root).paddingLeft) || 2;
    const lx = e.clientX - rr.left - pad;
    dragging = true;
    moved = false;
    suppressClickUntil = 0;
    pointerId = e.pointerId;
    downClientX = e.clientX;
    // Lock offset 1:1 when grabbing the active pill; center gently under the finger if pressing the other half.
    grabOffset = lx >= posX && lx <= posX + curW ? lx - posX : curW / 2;
    root.dataset.segDragging = '';
    try { root.setPointerCapture(e.pointerId); } catch { /* ignore synthetic events */ }
    setHover(cur.el);
    applyThumb(posX, curW, 1.04, 1.08, true);
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    if (!moved && Math.abs(e.clientX - downClientX) < 3) return;
    moved = true;
    const rr = root.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(root).paddingLeft) || 2;
    const lx = e.clientX - rr.left - pad;
    const minX = slots[0]?.x ?? 0;
    const maxX = slots[slots.length - 1]?.x ?? 0;
    let rawX = lx - grabOffset;
    if (rawX < minX) rawX = minX + (rawX - minX) * RUBBER_BAND;
    else if (rawX > maxX) rawX = maxX + (rawX - maxX) * RUBBER_BAND;
    const stretch = clamp(Math.abs(rawX - posX) * 0.012, 0, 0.05);
    posX = rawX;
    const near = nearestByCenter(posX + curW / 2);
    if (near) {
      curW = near.w;
      setHover(near.el);
    }
    applyThumb(posX, curW, 1.04 + stretch, 1.08 - stretch * 0.35, false);
  };

  const finishDrag = (commit: boolean) => {
    if (!dragging) return;
    dragging = false;
    if (pointerId !== null) {
      try { if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId); } catch { /* ignore */ }
      pointerId = null;
    }
    const near = moved ? nearestByCenter(posX + curW / 2) : null;
    setHover(null);
    delete root.dataset.segDragging;
    if (commit && moved && near) {
      posX = near.x;
      curW = near.w;
      applyThumb(posX, curW, 1, 1, true);
      if (near.el.getAttribute('aria-pressed') !== 'true') near.el.click();
      suppressClickUntil = performance.now() + 250;
      return;
    }
    const cur = activeSlot();
    if (cur) {
      posX = cur.x;
      curW = cur.w;
      applyThumb(posX, curW, 1, 1, true);
    }
  };

  const onUp = (e: PointerEvent) => {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    finishDrag(e.type === 'pointerup');
  };

  const onClickCapture = (e: MouseEvent) => {
    if (performance.now() > suppressClickUntil) return;
    suppressClickUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  };

  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onUp);
  root.addEventListener('click', onClickCapture, true);
  const ro = new ResizeObserver(() => { if (!dragging) sync(false); });
  ro.observe(root);
  const mo = new MutationObserver(() => sync(true));
  mo.observe(root, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });

  sync(false);

  return {
    sync,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      ro.disconnect();
      mo.disconnect();
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onUp);
      root.removeEventListener('click', onClickCapture, true);
      setHover(null);
      delete root.dataset.segLive;
      delete root.dataset.segDragging;
      thumb.remove();
    },
  };
}

// Persistent phone-web handles, created when entering phone Modern mode and torn down on desktop / High Contrast.
const attached = new Map<HTMLElement, GlassHandle>();
let segLens: LensHandle | null = null;
let emptyContainer: HTMLElement | null = null;
let scrollHooked = false;
let initialized = false;

function mountElement(el: HTMLElement | null, opts: GlassLayerOptions): void {
  if (!el || attached.has(el)) return;
  attached.set(el, attachGlassLayer(el, opts));
}

const headerNativePills = new Set<HTMLElement>();

function teardownAll(): void {
  for (const handle of attached.values()) handle.destroy();
  attached.clear();
  for (const el of headerNativePills) delete el.dataset.glassReady;
  headerNativePills.clear();
  segLens?.destroy();
  segLens = null;
}

function mountHeaderPills(): void {
  // Header pills sit directly over the scrolling canvas, so native GPU CSS backdrop-filter runs at
  // 120 fps with zero DOM-snapshot lag while WebGL2 handles interactive Deg | Rad and Find droplets.
  const pillSelectors = [
    '.brand .mark',
    '.cv-nodes-pill',
    '.desk-modes .seg',
    '.modes .pill.more',
    '.head-pill .head-find',
    '.head-pill .menu-btn',
    '.head-pill .head-history',
    '.cv-tools .cv-nodes-back',
    '.cv-tools .cv-add-node',
    '.cv-tools .cv-fit',
  ];
  for (const sel of pillSelectors) {
    const el = modeBar.querySelector<HTMLElement>(sel);
    if (el) {
      el.dataset.glassReady = '';
      headerNativePills.add(el);
    }
  }
  const segEl = modeBar.querySelector<HTMLElement>('.desk-modes .seg');
  if (segEl && !segLens) segLens = attachSegLens(segEl);
}

function mountEmptyPills(): void {
  if (!emptyContainer) return;
  mountElement(emptyContainer.querySelector<HTMLElement>('.cv-empty-badge'), {
    material: 'clear',
    preset: 'starter',
    backdrop: '.left',
    swell: false,
    pull: false,
  });
  for (const chip of emptyContainer.querySelectorAll<HTMLElement>('.cv-empty-chip')) {
    mountElement(chip, {
      material: 'clear',
      preset: 'starter',
      backdrop: '.left',
      swell: true,
      pull: true,
    });
  }
}

export function registerEmptyGlass(el: HTMLElement): void {
  emptyContainer = el;
  if (phoneGlassActive()) mountEmptyPills();
}

export function refreshToastGlass(): void {
  if (!phoneGlassActive()) return;
  mountElement(toast, {
    material: 'clear',
    preset: 'toast',
    backdrop: '#app',
    swell: false,
    pull: false,
  });
  attached.get(toast)?.measure();
}

let lastRepaintAt = 0;
const REPAINT_COOLDOWN_MS = 160;

/**
 * Throttle backdrop repaints to a 160 ms cooldown (with a forced flush on scrollend) so scroll flicks,
 * Enter launches, and slider drags never trigger 10× synchronous DOM-snapshot + WebGL2-to-2D GPU readbacks
 * on every frame. engine.wake() already coalesces into one animation frame.
 */
export function repaintGlassBackdrop(force = false): void {
  if (!attached.size) return;
  const now = performance.now();
  if (!force && now - lastRepaintAt < REPAINT_COOLDOWN_MS) return;
  lastRepaintAt = now;
  for (const handle of attached.values()) handle.repaint();
}

export function syncLiquidGlass(): void {
  if (!initialized) return;
  if (!phoneGlassActive()) {
    teardownAll();
    document.documentElement.removeAttribute('data-phone-glass');
    return;
  }
  document.documentElement.dataset.phoneGlass = '';
  mountHeaderPills();
  mountEmptyPills();
  mountElement(toast, {
    material: 'clear',
    preset: 'toast',
    backdrop: '#app',
    swell: false,
    pull: false,
  });
  for (const handle of attached.values()) handle.measure();
  segLens?.sync(false);
}

export function initLiquidGlass(): void {
  if (initialized) return;
  initialized = true;
  narrow.addEventListener('change', syncLiquidGlass);
  if (!scrollHooked) {
    scrollHooked = true;
    listEl.addEventListener('scroll', () => repaintGlassBackdrop(false), { passive: true });
    leftPane.addEventListener('scroll', () => repaintGlassBackdrop(false), { passive: true });
    listEl.addEventListener('scrollend', () => repaintGlassBackdrop(true), { passive: true });
    leftPane.addEventListener('scrollend', () => repaintGlassBackdrop(true), { passive: true });
  }
  syncLiquidGlass();
}
