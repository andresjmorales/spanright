/**
 * Keeps the working session (layout, image layers, view) in IndexedDB so a reload, crash or closed
 * tab doesn't lose it. Nothing leaves the browser. Every function fails quietly: without storage
 * (e.g. some private windows) the app just starts empty, as before.
 */
import type { FillMode, SavedImagePosition, SavedWindowsPosition, SourceImage } from './types'
import type { RestoredSession, State } from './store'
import { validateLayoutMonitor, type LayoutMonitorEntry } from './layoutValidation'
import { hasUnsavedLayoutChanges, serializeArrangement, serializeMonitors } from './layoutSnapshot'
import { readImageFile } from './imageLoading'

const DB_NAME = 'spanright'
const DB_VERSION = 1
const SESSION_STORE = 'session'
const IMAGE_STORE = 'images'
const SESSION_KEY = 'last'

type StoredImage = Omit<SourceImage, 'element' | 'naturalWidth' | 'naturalHeight'>

interface StoredSession {
  v: 1
  monitors: LayoutMonitorEntry[]
  images: StoredImage[]
  windowsArrangement: SavedWindowsPosition[] | null
  activeLayoutId: string | null
  activeLayoutName: string | null
  loadedLayoutImagePosition: SavedImagePosition | null
  clean: boolean
  fillMode: FillMode
  fillSolidColor: string
  view: { scale: number; x: number; y: number }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      req.result.createObjectStore(SESSION_STORE)
      req.result.createObjectStore(IMAGE_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('Session database is blocked'))
  })
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** Store slices whose change should trigger a save. */
export function sessionInputs(s: State) {
  return [
    s.monitors, s.images, s.windowsArrangement, s.useWindowsArrangement, s.loadedLayoutImagePosition,
    s.activeLayoutId, s.activeLayoutName, s.savedLayoutRef, s.fillMode, s.fillSolidColor,
    s.canvasScale, s.canvasOffsetX, s.canvasOffsetY,
  ]
}

export async function saveSession(state: State): Promise<void> {
  try {
    const db = await openDb()
    try {
      // An image layer's pixels never change under the same id, so each is written only once
      const existing = new Set(await request(db.transaction(IMAGE_STORE).objectStore(IMAGE_STORE).getAllKeys()))
      const added = await Promise.all(
        state.images.filter(img => !existing.has(img.id)).map(async img => ({
          id: img.id,
          blob: await (await fetch(img.element.src)).blob(),
        })),
      )
      const session: StoredSession = {
        v: 1,
        monitors: serializeMonitors(state.monitors),
        images: state.images.map(({ element: _e, naturalWidth: _w, naturalHeight: _h, ...rest }) => rest),
        windowsArrangement: serializeArrangement(state),
        activeLayoutId: state.activeLayoutId,
        activeLayoutName: state.activeLayoutName,
        loadedLayoutImagePosition: state.loadedLayoutImagePosition,
        clean: !hasUnsavedLayoutChanges(state),
        fillMode: state.fillMode,
        fillSolidColor: state.fillSolidColor,
        view: { scale: state.canvasScale, x: state.canvasOffsetX, y: state.canvasOffsetY },
      }
      const tx = db.transaction([SESSION_STORE, IMAGE_STORE], 'readwrite')
      const done = finished(tx)
      const images = tx.objectStore(IMAGE_STORE)
      for (const { id, blob } of added) images.put(blob, id)
      const used = new Set(state.images.map(i => i.id))
      for (const key of existing) if (!used.has(String(key))) images.delete(key)
      tx.objectStore(SESSION_STORE).put(session, SESSION_KEY)
      await done
    } finally {
      db.close()
    }
  } catch {
    /* storage full or unavailable */
  }
}

/** Last session, or null when there is none worth restoring. Images that can't be read are dropped. */
export async function loadSession(): Promise<RestoredSession | null> {
  try {
    const db = await openDb()
    let stored: StoredSession | undefined
    let blobs: (Blob | undefined)[]
    try {
      stored = await request(db.transaction(SESSION_STORE).objectStore(SESSION_STORE).get(SESSION_KEY))
      if (!stored || stored.v !== 1) return null
      const images = db.transaction(IMAGE_STORE).objectStore(IMAGE_STORE)
      blobs = await Promise.all(stored.images.map(img => request<Blob | undefined>(images.get(img.id))))
    } finally {
      db.close()
    }
    const { v: _v, monitors: storedMonitors, images: storedImages, ...rest } = stored

    const monitors: LayoutMonitorEntry[] = []
    for (const [i, raw] of storedMonitors.entries()) {
      const result = validateLayoutMonitor(raw, `Monitor ${i + 1}`, `Monitor ${i + 1}`)
      if (!result.valid) return null
      monitors.push(result.monitor)
    }

    const images = (await Promise.all(storedImages.map(async (img, i): Promise<SourceImage | null> => {
      const blob = blobs[i]
      if (!blob) return null
      try {
        const element = await readImageFile(new File([blob], img.fileName, { type: blob.type }))
        return { ...img, element, naturalWidth: element.naturalWidth, naturalHeight: element.naturalHeight }
      } catch {
        return null
      }
    }))).filter(img => img !== null)

    if (monitors.length === 0 && images.length === 0) return null
    return { ...rest, monitors, images }
  } catch {
    return null
  }
}
