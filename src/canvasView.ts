import { PHYS_MAX_X, PHYS_MAX_Y, PHYS_MIN_X, PHYS_MIN_Y } from './canvasConstants'

const FIT_PADDING_PX = 40
/** How far past the workspace edge the canvas may be panned, in screen pixels. */
const PAN_OVERFLOW_PX = 80

/**
 * Zoom and pan that center `bbox` (inches) in the visible part of a w×h canvas whose left
 * `coveredLeft` pixels are hidden behind a panel.
 */
export function computeFitView(
  bbox: { minX: number; minY: number; width: number; height: number },
  canvas: { width: number; height: number },
  coveredLeft: number,
  scaleLimits: { min: number; max: number },
): { scale: number; x: number; y: number } {
  const availW = Math.max(1, canvas.width - coveredLeft - FIT_PADDING_PX * 2)
  const availH = Math.max(1, canvas.height - FIT_PADDING_PX * 2)
  const scale = Math.max(scaleLimits.min, Math.min(scaleLimits.max, availW / bbox.width, availH / bbox.height))
  return {
    scale,
    x: coveredLeft + FIT_PADDING_PX + (availW - bbox.width * scale) / 2 - bbox.minX * scale,
    y: FIT_PADDING_PX + (availH - bbox.height * scale) / 2 - bbox.minY * scale,
  }
}

/** Keep panning within the workspace. A covered left edge allows that much extra room on the left. */
export function clampCanvasOffset(
  ox: number, oy: number,
  w: number, h: number,
  scale: number,
  coveredLeft: number,
): { x: number; y: number } {
  const minOX = w - PHYS_MAX_X * scale - PAN_OVERFLOW_PX
  const maxOX = -PHYS_MIN_X * scale + PAN_OVERFLOW_PX + coveredLeft
  const minOY = h - PHYS_MAX_Y * scale - PAN_OVERFLOW_PX
  const maxOY = -PHYS_MIN_Y * scale + PAN_OVERFLOW_PX
  return {
    x: minOX <= maxOX ? Math.max(minOX, Math.min(maxOX, ox)) : (minOX + maxOX) / 2,
    y: minOY <= maxOY ? Math.max(minOY, Math.min(maxOY, oy)) : (minOY + maxOY) / 2,
  }
}
