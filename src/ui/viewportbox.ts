export interface ViewportBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Available space above an anchor, intersected with the visible part of its column. */
export function popoverBounds(anchor: ViewportBox, visible: ViewportBox, gap: number): ViewportBox {
  const left = Math.max(anchor.left, visible.left);
  const top = visible.top;
  return {
    left,
    top,
    right: Math.max(left, Math.min(anchor.right, visible.right)),
    bottom: Math.max(top, Math.min(anchor.top - gap, visible.bottom)),
  };
}
