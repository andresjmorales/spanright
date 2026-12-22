import type { Monitor, SourceImage, WindowsMonitorPosition, FillMode } from './types'
import { getCoverRect } from './utils'

export interface FillSettings {
  mode: FillMode
  solidColor: string
}

/**
 * Build a canvas with the image drawn at the given rotation (degrees CW).
 * For 90/270 the canvas is nH wide and nW tall.
 */
export function rotatedImageCanvas(sourceImage: SourceImage): HTMLCanvasElement {
  const img = sourceImage.element
  const nW = sourceImage.naturalWidth
  const nH = sourceImage.naturalHeight
  const rot = sourceImage.rotation ?? 0
  const [width, height] = (rot === 90 || rot === 270) ? [nH, nW] : [nW, nH]
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  // setTransform(a, b, c, d, e, f) maps image (x, y) -> canvas (a*x + c*y + e, b*x + d*y + f)
  if (rot === 90) {
    // 90 CW: canvas = (nH - y, x)
    ctx.setTransform(0, 1, -1, 0, nH, 0)
  } else if (rot === 180) {
    // 180: canvas = (nW - x, nH - y)
    ctx.setTransform(-1, 0, 0, -1, nW, nH)
  } else if (rot === 270) {
    // 270 CW: canvas = (y, nW - x)
    ctx.setTransform(0, -1, 1, 0, 0, nW)
  }
  ctx.drawImage(img, 0, 0)
  return canvas
}

interface Rect { x: number; y: number; w: number; h: number }

/**
 * How one image layer lands on one monitor: `src` in pixels of the element drawn from (the original
 * image, or the already-rotated canvas from rotatedImageCanvas) and `dst` in pixels of the monitor's
 * strip. Null when the image doesn't touch the monitor.
 */
export function computeLayerDraw(
  monitor: Pick<Monitor, 'physicalX' | 'physicalY' | 'physicalWidth' | 'physicalHeight'>,
  strip: { width: number; height: number },
  image: Pick<SourceImage, 'physicalX' | 'physicalY' | 'physicalWidth' | 'physicalHeight' | 'naturalWidth' | 'naturalHeight' | 'rotation'>,
): { src: Rect; dst: Rect } | null {
  const left = Math.max(monitor.physicalX, image.physicalX)
  const top = Math.max(monitor.physicalY, image.physicalY)
  const right = Math.min(monitor.physicalX + monitor.physicalWidth, image.physicalX + image.physicalWidth)
  const bottom = Math.min(monitor.physicalY + monitor.physicalHeight, image.physicalY + image.physicalHeight)
  if (left >= right || top >= bottom) return null

  const quarterTurn = image.rotation === 90 || image.rotation === 270
  const srcScaleX = (quarterTurn ? image.naturalHeight : image.naturalWidth) / image.physicalWidth
  const srcScaleY = (quarterTurn ? image.naturalWidth : image.naturalHeight) / image.physicalHeight
  const dstScaleX = strip.width / monitor.physicalWidth
  const dstScaleY = strip.height / monitor.physicalHeight
  return {
    src: {
      x: (left - image.physicalX) * srcScaleX,
      y: (top - image.physicalY) * srcScaleY,
      w: (right - left) * srcScaleX,
      h: (bottom - top) * srcScaleY,
    },
    dst: {
      x: (left - monitor.physicalX) * dstScaleX,
      y: (top - monitor.physicalY) * dstScaleY,
      w: (right - left) * dstScaleX,
      h: (bottom - top) * dstScaleY,
    },
  }
}

export interface OutputResult {
  canvas: HTMLCanvasElement
  width: number
  height: number
  monitors: { monitor: Monitor; stripWidth: number; stripHeight: number; stripX: number; stripY: number }[]
  /** True when the bounding box has area outside every monitor (vertical offsets or different strip heights) */
  hasBlackBars: boolean
  /** True when some on-screen monitor area is not covered by any image, so it shows the fill */
  hasUncoveredMonitorArea: boolean
  /** Either kind of empty area: the fill options matter */
  hasEmptyArea: boolean
  /** The browser can't allocate a canvas this big, so there is nothing to show or export. */
  tooLarge: boolean
}

/**
 * Whether integer rects (strip pixel coords) fully cover a w×h strip.
 * Coordinate compression: split the strip at every rect edge, then check each cell.
 */
function isStripCovered(w: number, h: number, rects: { l: number; t: number; r: number; b: number }[]): boolean {
  if (rects.length === 0) return false
  const xs = [...new Set([0, w, ...rects.flatMap(rc => [rc.l, rc.r])])].sort((a, b) => a - b)
  const ys = [...new Set([0, h, ...rects.flatMap(rc => [rc.t, rc.b])])].sort((a, b) => a - b)
  for (let i = 0; i < xs.length - 1; i++) {
    const cx = (xs[i] + xs[i + 1]) / 2
    for (let j = 0; j < ys.length - 1; j++) {
      const cy = (ys[j] + ys[j + 1]) / 2
      if (!rects.some(rc => cx > rc.l && cx < rc.r && cy > rc.t && cy < rc.b)) return false
    }
  }
  return true
}

/** Blur radius (px) for blurred-edge fill. */
const FILL_BLUR_RADIUS_PX = 80

export interface OutputLayout {
  width: number
  height: number
  strips: OutputResult['monitors']
}

/**
 * Output dimensions and where each monitor's strip sits, without drawing anything.
 * Cheap; used by generateOutput and for the preview's loading placeholder.
 */
export function computeOutputLayout(
  monitors: Monitor[],
  windowsArrangement: WindowsMonitorPosition[],
): OutputLayout | null {
  const monitorMap = new Map<string, Monitor>()
  for (const m of monitors) monitorMap.set(m.id, m)
  const winPosList = windowsArrangement.filter(wp => monitorMap.has(wp.monitorId))
  if (winPosList.length === 0) return null

  const stripWidth = (mon: Monitor) => (mon.rotation ?? 0) === 90 ? mon.preset.resolutionY : mon.preset.resolutionX
  const stripHeight = (mon: Monitor) => (mon.rotation ?? 0) === 90 ? mon.preset.resolutionX : mon.preset.resolutionY

  // Bounding box of the Windows virtual desktop (same as Windows Display Settings)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const wp of winPosList) {
    const mon = monitorMap.get(wp.monitorId)!
    minX = Math.min(minX, wp.pixelX)
    minY = Math.min(minY, wp.pixelY)
    maxX = Math.max(maxX, wp.pixelX + stripWidth(mon))
    maxY = Math.max(maxY, wp.pixelY + stripHeight(mon))
  }
  return {
    width: maxX - minX,
    height: maxY - minY,
    strips: winPosList.map(wp => {
      const monitor = monitorMap.get(wp.monitorId)!
      return {
        monitor,
        stripWidth: stripWidth(monitor),
        stripHeight: stripHeight(monitor),
        stripX: Math.round(wp.pixelX - minX),
        stripY: Math.round(wp.pixelY - minY),
      }
    }),
  }
}

/** Alpha of the top-left pixel; 0 when the canvas can't be read at all. */
function readAlpha(ctx: CanvasRenderingContext2D): number {
  try {
    return ctx.getImageData(0, 0, 1, 1).data[3]
  } catch {
    return 0
  }
}

/**
 * Generate the final stitched wallpaper image.
 *
 * Uses two coordinate spaces:
 * - Physical layout: determines what portion of the source image each monitor sees
 * - Windows arrangement: determines where each monitor sits in the virtual desktop (pixel positions)
 *
 * Output matches the Windows virtual desktop bounding box: each monitor is drawn at its
 * (pixelX, pixelY) position. This supports side-by-side, stacked vertical, and mixed layouts.
 *
 * Steps:
 * 1. Compute bounding box of all monitors in Windows arrangement (min/max X and Y).
 * 2. Output dimensions = (maxX - minX) × (maxY - minY).
 * 3. For each monitor, draw its strip at (pixelX - minX, pixelY - minY).
 */
export function generateOutput(
  monitors: Monitor[],
  images: SourceImage[],
  windowsArrangement: WindowsMonitorPosition[],
  fill?: FillSettings,
): OutputResult | null {
  if (monitors.length === 0) return null
  const layout = computeOutputLayout(monitors, windowsArrangement)
  if (!layout) return null
  const totalWidth = layout.width
  const totalHeight = layout.height

  // Create output canvas
  const outputCanvas = document.createElement('canvas')
  outputCanvas.width = totalWidth
  outputCanvas.height = totalHeight
  const ctx = outputCanvas.getContext('2d')!
  // Past its size limit a browser hands out a canvas that silently ignores drawing: test one pixel
  ctx.fillRect(0, 0, 1, 1)
  const tooLarge = readAlpha(ctx) === 0
  ctx.clearRect(0, 0, 1, 1)
  if (tooLarge) {
    return { canvas: outputCanvas, width: totalWidth, height: totalHeight, monitors: layout.strips, hasBlackBars: false, hasUncoveredMonitorArea: false, hasEmptyArea: false, tooLarge }
  }
  // Matters for rotated layers, which are drawn from a canvas: the default ('low') aliases fine detail
  // when shrinking those. Browsers already downscale <img> sources well.
  ctx.imageSmoothingQuality = 'high'

  const fillMode = fill?.mode ?? 'solid'
  const solidColor = fill?.solidColor ?? '#000000'

  if (fillMode === 'solid') {
    ctx.fillStyle = solidColor
    ctx.fillRect(0, 0, totalWidth, totalHeight)
  }
  // 'transparent' and 'blur': canvas stays default (transparent); we composite on top

  const monitorStrips: OutputResult['monitors'] = []
  let hasUncoveredMonitorArea = false

  // One-time per layer: source element (original or rotated canvas). Bottom layer first.
  const layers = images.map(img => ({
    image: img,
    element: ((img.rotation ?? 0) !== 0 ? rotatedImageCanvas(img) : img.element) as HTMLImageElement | HTMLCanvasElement,
  }))

  for (const { monitor, stripWidth: sw, stripHeight: sh, stripX: drawX, stripY: drawY } of layout.strips) {
    // Clip to this monitor's strip so a layer can never bleed into a neighbouring strip
    ctx.save()
    ctx.beginPath()
    ctx.rect(drawX, drawY, sw, sh)
    ctx.clip()
    // Image footprints on this strip, rounded to whole pixels (sub-pixel slivers don't count as empty)
    const covered: { l: number; t: number; r: number; b: number }[] = []

    for (const { image: sourceImage, element: sourceElement } of layers) {
      const draw = computeLayerDraw(monitor, { width: sw, height: sh }, sourceImage)
      if (!draw) continue
      const { src, dst } = draw
      ctx.drawImage(sourceElement, src.x, src.y, src.w, src.h, drawX + dst.x, drawY + dst.y, dst.w, dst.h)
      const rc = {
        l: Math.max(0, Math.round(dst.x)),
        t: Math.max(0, Math.round(dst.y)),
        r: Math.min(sw, Math.round(dst.x + dst.w)),
        b: Math.min(sh, Math.round(dst.y + dst.h)),
      }
      if (rc.l < rc.r && rc.t < rc.b) covered.push(rc)
    }
    if (!hasUncoveredMonitorArea && !isStripCovered(sw, sh, covered)) hasUncoveredMonitorArea = true

    ctx.restore()
    monitorStrips.push({ monitor, stripWidth: sw, stripHeight: sh, stripX: drawX, stripY: drawY })
  }

  // Blur fill: draw the primary (bottom) image scaled-to-cover with heavy blur, then composite sharp strips on top
  const primary = layers[0]
  if (fillMode === 'blur' && primary) {
    const sourceElement = primary.element
    // Cover an area larger than the output by the blur's reach, so the blur has real pixels to
    // average at the borders instead of fading to transparent there.
    const bleed = FILL_BLUR_RADIUS_PX * 3
    const cover = getCoverRect(sourceElement.width / sourceElement.height, {
      x: 0, y: 0, width: totalWidth + bleed * 2, height: totalHeight + bleed * 2,
    })
    const bleedCanvas = document.createElement('canvas')
    bleedCanvas.width = totalWidth + bleed * 2
    bleedCanvas.height = totalHeight + bleed * 2
    bleedCanvas.getContext('2d')!.drawImage(sourceElement, cover.x, cover.y, cover.width, cover.height)
    const blurredCanvas = document.createElement('canvas')
    blurredCanvas.width = totalWidth
    blurredCanvas.height = totalHeight
    const blurredCtx = blurredCanvas.getContext('2d')!
    blurredCtx.filter = `blur(${FILL_BLUR_RADIUS_PX}px)`
    blurredCtx.drawImage(bleedCanvas, -bleed, -bleed)
    ctx.globalCompositeOperation = 'destination-over'
    ctx.drawImage(blurredCanvas, 0, 0)
    ctx.globalCompositeOperation = 'source-over'
  } else if (fillMode === 'blur') {
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, totalWidth, totalHeight)
    ctx.globalCompositeOperation = 'source-over'
  }

  // Empty regions when the bounding box has areas not covered by monitors
  const monitorArea = monitorStrips.reduce((sum, s) => sum + s.stripWidth * s.stripHeight, 0)
  const boundingArea = totalWidth * totalHeight
  const hasBlackBars = monitorArea < boundingArea

  return {
    canvas: outputCanvas,
    width: totalWidth,
    height: totalHeight,
    monitors: monitorStrips,
    hasBlackBars,
    hasUncoveredMonitorArea,
    hasEmptyArea: hasBlackBars || hasUncoveredMonitorArea,
    tooLarge: false,
  }
}
