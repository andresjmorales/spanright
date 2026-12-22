import { describe, expect, it } from 'vitest'
import { clampCanvasOffset, computeFitView } from './canvasView'
import { computeImagePlacement } from './imageLoading'
import { monitorFileNames } from './exportImages'
import { MONITOR_PRESETS } from './presets'
import { decodeLayout, encodeLayout } from './urlLayout'
import { createMonitor, getMonitorsBoundingBox } from './utils'
import { placeWithoutOverlap } from './virtualLayout'
import type { Monitor, MonitorPreset } from './types'

const preset: MonitorPreset = { name: '24" FHD', diagonal: 24, aspectRatio: [16, 9], resolutionX: 1920, resolutionY: 1080 }

describe('fit view', () => {
  const limits = { min: 7.5, max: 40 }
  it.each([
    ['centered layout', { minX: 40, minY: 30, width: 60, height: 20 }],
    ['wide layout at minimum zoom', { minX: 2, minY: 30, width: 140, height: 20 }],
    ['layout at the workspace edge', { minX: 0, minY: 0, width: 50, height: 20 }],
  ])('keeps a %s clear of the presets panel, after pan limits apply', (_name, bbox) => {
    const canvas = { width: 1440, height: 760 }
    const view = computeFitView(bbox, canvas, 316, limits)
    const { x, y } = clampCanvasOffset(view.x, view.y, canvas.width, canvas.height, view.scale, 316)
    expect(bbox.minX * view.scale + x).toBeGreaterThanOrEqual(316)
    expect((bbox.minX + bbox.width) * view.scale + x).toBeLessThanOrEqual(canvas.width)
    expect(bbox.minY * view.scale + y).toBeGreaterThanOrEqual(0)
  })
})

describe('image placement', () => {
  const monitors = [createMonitor(preset, 10, 10), createMonitor(preset, 32, 14)]
  const base = { aspect: 16 / 9, center: { x: 72, y: 48 }, monitors }

  it.each([3.5, 16 / 9, 0.6])('covers every monitor with the first image (aspect %s)', aspect => {
    const p = computeImagePlacement({ ...base, aspect, isFirstImage: true })
    const box = getMonitorsBoundingBox(monitors)
    expect(p.source).toBe('cover')
    expect(p.width / p.height).toBeCloseTo(aspect)
    expect(p.x).toBeLessThanOrEqual(box.minX + 1e-9)
    expect(p.y).toBeLessThanOrEqual(box.minY + 1e-9)
    expect(p.x + p.width).toBeGreaterThanOrEqual(box.maxX - 1e-9)
    expect(p.y + p.height).toBeGreaterThanOrEqual(box.maxY - 1e-9)
  })

  it('prefers the position stored with the layout, and centers when there are no monitors', () => {
    const layoutPosition = { x: 1, y: 2, width: 16, height: 9, aspectRatio: 16 / 9 }
    expect(computeImagePlacement({ ...base, isFirstImage: true, layoutPosition })).toMatchObject({ x: 1, y: 2, source: 'layout' })
    expect(computeImagePlacement({ ...base, monitors: [], isFirstImage: true }).source).toBe('default')
  })
})

describe('placeWithoutOverlap', () => {
  const a = { ...createMonitor(preset, 0, 0), id: 'a' }
  const b = { ...createMonitor(preset, 30, 0), id: 'b' }
  const map = new Map<string, Monitor>([['a', a], ['b', b]])
  const arrangement = [{ monitorId: 'a', pixelX: 0, pixelY: 0 }, { monitorId: 'b', pixelX: 1920, pixelY: 0 }]

  it('keeps an exact free position, including negative ones', () => {
    expect(placeWithoutOverlap('b', -1920, 37, arrangement, map)).toEqual({ x: -1920, y: 37 })
  })
  it('pushes an overlapping position to the nearest free edge', () => {
    expect(placeWithoutOverlap('b', 1900, 12, arrangement, map)).toEqual({ x: 1920, y: 12 })
  })
})

describe('share links', () => {
  const entry = { preset, physicalX: 1.5, physicalY: 2, rotation: 90 as const, displayName: 'Left', bezels: { top: 5, bottom: 6, left: 7, right: 8 } }

  it('round-trip a layout', () => {
    const imagePosition = { x: 0, y: 1, width: 40, height: 20, aspectRatio: 2 }
    const windowsArrangement = [{ pixelX: -1080, pixelY: 25 }]
    expect(decodeLayout(encodeLayout([entry], imagePosition, windowsArrangement))).toEqual({ monitors: [entry], imagePosition, windowsArrangement })
  })
  it('reject garbage and absurd resolutions', () => {
    expect(decodeLayout('not-a-layout')).toBeNull()
    expect(decodeLayout(encodeLayout([{ ...entry, preset: { ...preset, resolutionX: 1e7, resolutionY: 1e7 } }]))).toBeNull()
  })
})

describe('per-monitor file names', () => {
  it('are numbered left to right, safe and unique', () => {
    const strip = (name: string, stripX: number) => ({
      monitor: { ...createMonitor(preset, 0, 0), displayName: name }, stripX, stripY: 0, stripWidth: 1920, stripHeight: 1080,
    })
    expect(monitorFileNames([strip('24" FHD', 1920), strip('Work: main/left', 0), strip('24" FHD', 3840)]).map(f => f.name)).toEqual([
      '1 - Work- main-left (1920x1080)',
      '2 - 24in FHD (1920x1080)',
      '3 - 24in FHD (1920x1080)',
    ])
  })
})

describe('presets', () => {
  it('have unique names and an aspect ratio that matches the resolution', () => {
    expect(new Set(MONITOR_PRESETS.map(p => p.name)).size).toBe(MONITOR_PRESETS.length)
    for (const p of MONITOR_PRESETS) {
      // "21:9" is a marketing name for anything from 2.33 to 2.4
      expect(Math.abs(p.aspectRatio[0] / p.aspectRatio[1] / (p.resolutionX / p.resolutionY) - 1), p.name).toBeLessThan(0.03)
    }
  })
})
