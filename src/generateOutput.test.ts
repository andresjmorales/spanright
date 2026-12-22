import { describe, expect, it } from 'vitest'
import { computeLayerDraw, computeOutputLayout } from './generateOutput'
import { createMonitor } from './utils'
import { generateDefaultWindowsArrangement } from './store'
import type { MonitorPreset } from './types'

const QHD27: MonitorPreset = { name: '27" QHD', diagonal: 27, aspectRatio: [16, 9], resolutionX: 2560, resolutionY: 1440 }
const FHD24: MonitorPreset = { name: '24" FHD', diagonal: 24, aspectRatio: [16, 9], resolutionX: 1920, resolutionY: 1080 }

/** Image pixel shown at a strip pixel, following the draw the export makes. */
function imagePixelAt(draw: NonNullable<ReturnType<typeof computeLayerDraw>>, x: number, y: number) {
  return {
    x: draw.src.x + ((x - draw.dst.x) / draw.dst.w) * draw.src.w,
    y: draw.src.y + ((y - draw.dst.y) / draw.dst.h) * draw.src.h,
  }
}

describe('computeLayerDraw', () => {
  it('keeps the picture continuous between monitors of different density', () => {
    const a = createMonitor(QHD27, 10, 10)
    const gap = 1.2
    const b = createMonitor(FHD24, a.physicalX + a.physicalWidth + gap, 11.5)
    const image = { physicalX: 5, physicalY: 5, physicalWidth: 60, physicalHeight: 30, naturalWidth: 6000, naturalHeight: 3000 }
    const da = computeLayerDraw(a, { width: 2560, height: 1440 }, image)!
    const db = computeLayerDraw(b, { width: 1920, height: 1080 }, image)!

    // 100 image px per inch: the gap between the screens hides exactly that much of the picture
    const rightEdgeOfA = imagePixelAt(da, 2560, 0)
    const leftEdgeOfB = imagePixelAt(db, 0, 0)
    expect(leftEdgeOfB.x - rightEdgeOfA.x).toBeCloseTo(gap * 100, 6)
    // Same height on the desk, same row of the picture
    const deskY = 15
    const rowA = imagePixelAt(da, 0, (deskY - a.physicalY) * a.ppi).y
    const rowB = imagePixelAt(db, 0, (deskY - b.physicalY) * b.ppi).y
    expect(rowA).toBeCloseTo(1000, 6)
    expect(rowB).toBeCloseTo(1000, 6)
  })

  it('draws only the overlapping part of a monitor', () => {
    const monitor = { physicalX: 0, physicalY: 0, physicalWidth: 20, physicalHeight: 10 }
    const image = { physicalX: 5, physicalY: -2, physicalWidth: 40, physicalHeight: 8, naturalWidth: 400, naturalHeight: 80 }
    expect(computeLayerDraw(monitor, { width: 2000, height: 1000 }, image)).toEqual({
      src: { x: 0, y: 20, w: 150, h: 60 },
      dst: { x: 500, y: 0, w: 1500, h: 600 },
    })
  })

  it('reads from the rotated image for quarter turns', () => {
    const monitor = { physicalX: 0, physicalY: 0, physicalWidth: 10, physicalHeight: 20 }
    const image = { physicalX: 0, physicalY: 0, physicalWidth: 10, physicalHeight: 20, naturalWidth: 2000, naturalHeight: 1000, rotation: 90 as const }
    expect(computeLayerDraw(monitor, { width: 100, height: 200 }, image)!.src).toEqual({ x: 0, y: 0, w: 1000, h: 2000 })
  })

  it('returns null when the image misses the monitor or only touches its edge', () => {
    const monitor = { physicalX: 0, physicalY: 0, physicalWidth: 10, physicalHeight: 10 }
    const image = { physicalX: 10, physicalY: 0, physicalWidth: 10, physicalHeight: 10, naturalWidth: 10, naturalHeight: 10 }
    expect(computeLayerDraw(monitor, { width: 100, height: 100 }, image)).toBeNull()
  })
})

describe('computeOutputLayout', () => {
  it('is the bounding box of the virtual layout, starting at 0,0', () => {
    const a = createMonitor(QHD27, 0, 0)
    const b = createMonitor(FHD24, 30, 0, 90)
    const layout = computeOutputLayout([a, b], [
      { monitorId: a.id, pixelX: -2560, pixelY: 0 },
      { monitorId: b.id, pixelX: 0, pixelY: -200 },
    ])!
    expect([layout.width, layout.height]).toEqual([2560 + 1080, 1920])
    expect(layout.strips.map(s => [s.monitor.id, s.stripX, s.stripY, s.stripWidth, s.stripHeight])).toEqual([
      [a.id, 0, 200, 2560, 1440],
      [b.id, 2560, 0, 1080, 1920],
    ])
  })
})

describe('generateDefaultWindowsArrangement', () => {
  it('orders side-by-side monitors left to right, top-aligned', () => {
    const right = createMonitor(FHD24, 40, 3)
    const left = createMonitor(QHD27, 0, 0)
    expect(generateDefaultWindowsArrangement([right, left])).toEqual([
      { monitorId: left.id, pixelX: 0, pixelY: 0 },
      { monitorId: right.id, pixelX: 2560, pixelY: 0 },
    ])
  })

  it('stacks a monitor above another, centered', () => {
    const below = createMonitor(QHD27, 0, 20)
    const above = createMonitor(FHD24, (below.physicalWidth - createMonitor(FHD24, 0, 0).physicalWidth) / 2, 5)
    const byId = new Map(generateDefaultWindowsArrangement([below, above]).map(p => [p.monitorId, p]))
    expect(byId.get(above.id)).toMatchObject({ pixelX: 320, pixelY: 0 })
    expect(byId.get(below.id)).toMatchObject({ pixelX: 0, pixelY: 1080 })
  })
})
