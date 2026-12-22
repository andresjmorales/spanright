import type { LayoutMonitorEntry } from './layoutValidation'
import type { Monitor, SavedImagePosition, SavedWindowsPosition, SourceImage, WindowsMonitorPosition } from './types'
import { adaptSavedPositionToAspectRatio, getSourceImageAspect } from './utils'

/** The parts of the store that a saved layout, share link or session captures. */
export interface LayoutSource {
  monitors: Monitor[]
  images: SourceImage[]
  windowsArrangement: WindowsMonitorPosition[]
  useWindowsArrangement: boolean
  loadedLayoutImagePosition: SavedImagePosition | null
}

/** What the layout looked like when it was last saved or loaded; compared by reference (store slices are immutable). */
export interface SavedLayoutRef {
  monitors: Monitor[]
  windowsArrangement: WindowsMonitorPosition[]
  useWindowsArrangement: boolean
  imagePosition: SavedImagePosition | null
}

export function imageToSavedPosition(img: SourceImage): SavedImagePosition {
  return {
    x: img.physicalX,
    y: img.physicalY,
    width: img.physicalWidth,
    height: img.physicalHeight,
    aspectRatio: getSourceImageAspect(img),
  }
}

export function serializeMonitors(monitors: Monitor[]): LayoutMonitorEntry[] {
  return monitors.map(m => ({
    preset: m.preset,
    physicalX: m.physicalX,
    physicalY: m.physicalY,
    rotation: m.rotation,
    displayName: m.displayName,
    bezels: m.bezels,
  }))
}

/** Position to store with the layout: the primary (bottom) image, else the one the layout was loaded with. */
export function currentImagePosition(state: LayoutSource): SavedImagePosition | null {
  return state.images[0] ? imageToSavedPosition(state.images[0]) : state.loadedLayoutImagePosition
}

/** Custom virtual arrangement in monitor order, or null when it is auto-generated. */
export function serializeArrangement(state: LayoutSource): SavedWindowsPosition[] | null {
  if (!state.useWindowsArrangement) return null
  return state.monitors.map(m => {
    const wp = state.windowsArrangement.find(w => w.monitorId === m.id)
    return { pixelX: wp?.pixelX ?? 0, pixelY: wp?.pixelY ?? 0 }
  })
}

const sameRect = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) => (['x', 'y', 'width', 'height'] as const).every(k => Math.abs(a[k] - b[k]) < 1e-6)

/** True when saving now would store something different from what was last saved or loaded. */
export function hasUnsavedLayoutChanges(state: LayoutSource & { savedLayoutRef: SavedLayoutRef | null }): boolean {
  if (state.monitors.length === 0) return false
  const saved = state.savedLayoutRef
  if (!saved) return true
  if (
    saved.monitors !== state.monitors ||
    saved.useWindowsArrangement !== state.useWindowsArrangement ||
    (state.useWindowsArrangement && saved.windowsArrangement !== state.windowsArrangement)
  ) return true

  const current = currentImagePosition(state)
  if (!current || !saved.imagePosition) return current !== saved.imagePosition
  // A different picture dropped into the saved position is adapted to its own aspect ratio; that isn't a change.
  return !sameRect(current, adaptSavedPositionToAspectRatio(saved.imagePosition, current.aspectRatio))
}
