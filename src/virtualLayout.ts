/** Geometry of the virtual (OS) layout, in pixels. */
import type { Monitor, WindowsMonitorPosition } from './types'

export interface StripRect { x: number; y: number; w: number; h: number }

/** Snap threshold in screen pixels — how close an edge must be to "stick" */
const SNAP_SCREEN_PX = 30

/** Strip dimensions in pixels (depends on rotation) */
export function getStripWidth(mon: Monitor): number {
  return (mon.rotation ?? 0) === 90 ? mon.preset.resolutionY : mon.preset.resolutionX
}
export function getStripHeight(mon: Monitor): number {
  return (mon.rotation ?? 0) === 90 ? mon.preset.resolutionX : mon.preset.resolutionY
}

/**
 * Compute a snapped position for a dragged monitor.
 * Checks all edge pairs (left/right/top/bottom) against all other monitors.
 */
export function computeSnap(
  dragId: string,
  rawX: number,
  rawY: number,
  arrangement: WindowsMonitorPosition[],
  monMap: Map<string, Monitor>,
  scale: number
): { x: number; y: number } {
  const dragMon = monMap.get(dragId)
  if (!dragMon) return { x: rawX, y: rawY }

  const dw = getStripWidth(dragMon)
  const dh = getStripHeight(dragMon)
  const threshold = SNAP_SCREEN_PX / scale

  let bestDx = Infinity
  let bestDy = Infinity
  let snapX = rawX
  let snapY = rawY

  for (const wp of arrangement) {
    if (wp.monitorId === dragId) continue
    const mon = monMap.get(wp.monitorId)
    if (!mon) continue

    const ow = getStripWidth(mon)
    const oh = getStripHeight(mon)

    // Horizontal snapping — compare left/right edges
    const hChecks = [
      { dragEdge: rawX, otherEdge: wp.pixelX, offset: 0 },
      { dragEdge: rawX, otherEdge: wp.pixelX + ow, offset: 0 },
      { dragEdge: rawX + dw, otherEdge: wp.pixelX, offset: -dw },
      { dragEdge: rawX + dw, otherEdge: wp.pixelX + ow, offset: -dw },
    ]
    for (const { dragEdge, otherEdge, offset } of hChecks) {
      const dist = Math.abs(dragEdge - otherEdge)
      if (dist < bestDx) {
        bestDx = dist
        snapX = otherEdge + offset
      }
    }

    // Vertical snapping — compare top/bottom edges
    const vChecks = [
      { dragEdge: rawY, otherEdge: wp.pixelY, offset: 0 },
      { dragEdge: rawY, otherEdge: wp.pixelY + oh, offset: 0 },
      { dragEdge: rawY + dh, otherEdge: wp.pixelY, offset: -dh },
      { dragEdge: rawY + dh, otherEdge: wp.pixelY + oh, offset: -dh },
    ]
    for (const { dragEdge, otherEdge, offset } of vChecks) {
      const dist = Math.abs(dragEdge - otherEdge)
      if (dist < bestDy) {
        bestDy = dist
        snapY = otherEdge + offset
      }
    }
  }

  return {
    x: bestDx <= threshold ? snapX : rawX,
    y: bestDy <= threshold ? snapY : rawY,
  }
}

/**
 * Resolve overlaps by pushing the dragged monitor to the nearest
 * non-overlapping position. Iterates to handle cascading overlaps.
 */
export function resolveOverlaps(
  x: number,
  y: number,
  w: number,
  h: number,
  others: StripRect[],
  maxIter = 5
): { x: number; y: number } {
  for (let iter = 0; iter < maxIter; iter++) {
    let found = false
    for (const o of others) {
      if (x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y) {
        found = true
        const pushes = [
          { nx: o.x - w, ny: y, dist: Math.abs(x - (o.x - w)) },
          { nx: o.x + o.w, ny: y, dist: Math.abs(x - (o.x + o.w)) },
          { nx: x, ny: o.y - h, dist: Math.abs(y - (o.y - h)) },
          { nx: x, ny: o.y + o.h, dist: Math.abs(y - (o.y + o.h)) },
        ]
        const best = pushes.reduce((a, b) => (a.dist < b.dist ? a : b))
        x = best.nx
        y = best.ny
        break // re-check all monitors after adjustment
      }
    }
    if (!found) break
  }
  return { x, y }
}

/**
 * Closest spot to (x, y) where the monitor doesn't overlap any other, or null when none was found
 * (a tight cluster can keep pushing it from one neighbour into the next).
 */
export function placeWithoutOverlap(
  monitorId: string,
  x: number,
  y: number,
  arrangement: WindowsMonitorPosition[],
  monMap: Map<string, Monitor>,
): { x: number; y: number } | null {
  const monitor = monMap.get(monitorId)
  if (!monitor) return null
  const w = getStripWidth(monitor)
  const h = getStripHeight(monitor)
  const others = arrangement.flatMap((wp): StripRect[] => {
    const mon = wp.monitorId === monitorId ? undefined : monMap.get(wp.monitorId)
    return mon ? [{ x: wp.pixelX, y: wp.pixelY, w: getStripWidth(mon), h: getStripHeight(mon) }] : []
  })
  const pos = resolveOverlaps(x, y, w, h, others)
  const stillOverlaps = others.some(o => pos.x < o.x + o.w && pos.x + w > o.x && pos.y < o.y + o.h && pos.y + h > o.y)
  return stillOverlaps ? null : pos
}
