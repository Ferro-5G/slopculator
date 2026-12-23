// The glass renderer copies a canvas it bends on every frame, 60 times a second, whether or not anything was drawn. A canvas
// that says when it has been drawn is copied then and rests in between. appGlass in vite.config.ts has the other half.
declare global {
  interface HTMLCanvasElement { paced?: boolean }
}

export function canvasDrawn(canvas: HTMLCanvasElement): void {
  canvas.paced = true;
  canvas.dispatchEvent(new Event('drawn'));
}
