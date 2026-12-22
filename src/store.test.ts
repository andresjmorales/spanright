import { describe, expect, it } from 'vitest'
import { initialState, undoableReducer, type Action, type State } from './store'
import { hasUnsavedLayoutChanges } from './layoutSnapshot'
import type { MonitorPreset, SourceImage } from './types'

const preset: MonitorPreset = { name: '24" FHD', diagonal: 24, aspectRatio: [16, 9], resolutionX: 1920, resolutionY: 1080 }
const run = (actions: Action[], from: State = initialState) => actions.reduce(undoableReducer, from)
const desk = [{ preset, physicalX: 0, physicalY: 0 }, { preset, physicalX: 25, physicalY: 0 }]
const image = (id: string, w = 1600, h = 900): SourceImage => ({
  id, element: {} as HTMLImageElement, fileName: `${id}.png`, naturalWidth: w, naturalHeight: h,
  physicalX: 1, physicalY: 2, physicalWidth: 32, physicalHeight: 32 * h / w,
})

describe('unsaved changes', () => {
  const loaded = run([{ type: 'LOAD_LAYOUT', monitors: desk, layoutId: 'a', layoutName: 'Desk' }])

  it('is clean after loading or saving a layout, and dirty after editing it', () => {
    expect(hasUnsavedLayoutChanges(loaded)).toBe(false)
    const edited = run([{ type: 'ADD_MONITOR', preset, x: 50, y: 0 }], loaded)
    expect(hasUnsavedLayoutChanges(edited)).toBe(true)
    expect(hasUnsavedLayoutChanges(run([{ type: 'LAYOUT_SAVED', id: 'a', name: 'Desk' }], edited))).toBe(false)
    expect(hasUnsavedLayoutChanges(run([{ type: 'UNDO' }], edited))).toBe(false)
  })

  it('counts virtual layout changes', () => {
    const id = loaded.monitors[1].id
    expect(hasUnsavedLayoutChanges(run([
      { type: 'SET_USE_WINDOWS_ARRANGEMENT', value: true },
      { type: 'MOVE_WINDOWS_MONITOR', monitorId: id, pixelX: 1920, pixelY: 40 },
    ], loaded))).toBe(true)
  })

  it('treats a layout from a link, or one deleted since, as unsaved', () => {
    expect(hasUnsavedLayoutChanges(run([{ type: 'LOAD_LAYOUT', monitors: desk }]))).toBe(true)
    expect(hasUnsavedLayoutChanges(run([{ type: 'LAYOUT_DELETED', id: 'a' }], loaded))).toBe(true)
  })

  it('counts moving the image, but not swapping it for another in the same place', () => {
    const saved = run([{ type: 'ADD_IMAGE', image: image('one') }, { type: 'LAYOUT_SAVED', id: 'a', name: 'Desk' }], loaded)
    expect(hasUnsavedLayoutChanges(saved)).toBe(false)
    expect(hasUnsavedLayoutChanges(run([{ type: 'REPLACE_IMAGE', id: 'one', image: image('two') }], saved))).toBe(false)
    expect(hasUnsavedLayoutChanges(run([{ type: 'MOVE_IMAGE', id: 'one', x: 3, y: 2 }], saved))).toBe(true)
  })
})

describe('undo', () => {
  it('covers the virtual layout, one step per drag', () => {
    const start = run([
      { type: 'LOAD_LAYOUT', monitors: desk },
      { type: 'SET_USE_WINDOWS_ARRANGEMENT', value: true },
    ])
    const id = start.monitors[1].id
    const move = (pixelY: number): Action => ({ type: 'MOVE_WINDOWS_MONITOR', monitorId: id, pixelX: 1920, pixelY })
    const moved = run([move(10), move(20), { type: 'END_CONTINUOUS_EDIT' }, move(30), { type: 'END_CONTINUOUS_EDIT' }], start)
    const y = (s: State) => s.windowsArrangement.find(w => w.monitorId === id)!.pixelY
    expect(y(moved)).toBe(30)
    const once = run([{ type: 'UNDO' }], moved)
    expect(y(once)).toBe(20)
    const twice = run([{ type: 'UNDO' }], once)
    expect(y(twice)).toBe(0)
    expect(run([{ type: 'UNDO' }], twice).useWindowsArrangement).toBe(false)
    expect(y(run([{ type: 'REDO' }, { type: 'REDO' }], twice))).toBe(30)
  })

  it('returns to the layout that was open, so Update cannot overwrite the wrong one', () => {
    const s = run([
      { type: 'LOAD_LAYOUT', monitors: desk, layoutId: 'a', layoutName: 'A' },
      { type: 'LOAD_LAYOUT', monitors: desk.slice(1), layoutId: 'b', layoutName: 'B' },
      { type: 'ADD_MONITOR', preset, x: 60, y: 0 },
      { type: 'LAYOUT_SAVED', id: 'c', name: 'C' },
    ])
    const insideC = run([{ type: 'UNDO' }], s)
    expect(insideC.activeLayoutId).toBe('c')
    const backInA = run([{ type: 'UNDO' }], insideC)
    expect(backInA.activeLayoutId).toBe('a')
    expect(backInA.monitors).toHaveLength(2)
    expect(run([{ type: 'REDO' }], backInA).activeLayoutId).toBe('c')
  })
})
