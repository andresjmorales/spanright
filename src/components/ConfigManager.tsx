import { useState, useEffect, useRef, useMemo } from 'react'
import { useStore } from '../store'
import { useToast } from './Toast'
import type { SavedConfig, SavedImagePosition, SavedWindowsPosition } from '../types'
import { PRELOADED_LAYOUTS, decodePreloadedLayout } from '../preloadedLayouts'
import { deleteImagePositionBookmark } from '../imagePositionStorage'
import { IconBookmark, IconCheckSimple, IconPlus, IconTrash } from '../icons'
import { currentImagePosition, hasUnsavedLayoutChanges, serializeArrangement, serializeMonitors } from '../layoutSnapshot'
import { validateLayoutMonitor } from '../layoutValidation'

const STORAGE_KEY = 'spanright-saved-configs'
const MAX_CONFIGS = 24

const LAYOUT_NAME_MAX_LENGTH = 40

const EXPORT_FILENAME_PREFIX = 'spanright-layouts'

/** Dropdown width in px (w-80 = 20rem) for viewport clamp. */
const SAVED_LAYOUTS_DROPDOWN_WIDTH_PX = 320
const VIEWPORT_PADDING_PX = 8

function loadConfigs(): SavedConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

/** Persist layouts; returns false when storage is full or unavailable. */
function saveConfigs(configs: SavedConfig[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configs))
    return true
  } catch {
    return false
  }
}

const STORAGE_FAILED_MESSAGE = "Couldn't save layouts: browser storage is full or unavailable."


function validateImportedLayouts(data: unknown): { valid: true; configs: SavedConfig[] } | { valid: false; error: string } {
  if (!Array.isArray(data)) {
    return { valid: false, error: 'File must be a JSON array of layouts.' }
  }
  const configs: SavedConfig[] = []
  for (let i = 0; i < data.length; i++) {
    const item = data[i]
    if (!item || typeof item !== 'object') {
      return { valid: false, error: `Layout ${i + 1}: invalid entry.` }
    }
    const { id, name, savedAt, monitors: rawMonitors, imagePosition: rawImg } = item as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim()) {
      return { valid: false, error: `Layout ${i + 1}: name is required.` }
    }
    if (name.length > LAYOUT_NAME_MAX_LENGTH) {
      return { valid: false, error: `Layout "${name.slice(0, 20)}…": name must be ${LAYOUT_NAME_MAX_LENGTH} characters or less.` }
    }
    if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
      return { valid: false, error: `Layout "${name}": savedAt must be a number.` }
    }
    if (!Array.isArray(rawMonitors) || rawMonitors.length === 0) {
      return { valid: false, error: `Layout "${name}": must have at least one monitor.` }
    }
    const monitors: SavedConfig['monitors'] = []
    for (let j = 0; j < rawMonitors.length; j++) {
      const result = validateLayoutMonitor(rawMonitors[j], `Layout "${name}", monitor ${j + 1}`, `Monitor ${j + 1}`)
      if (!result.valid) return { valid: false, error: result.error }
      monitors.push(result.monitor)
    }
    let imagePosition: SavedImagePosition | null = null
    if (rawImg != null && typeof rawImg === 'object') {
      const img = rawImg as Record<string, unknown>
      const x = Number(img.x), y = Number(img.y), w = Number(img.width), h = Number(img.height), ar = Number(img.aspectRatio)
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && Number.isFinite(ar) && w > 0 && h > 0 && ar > 0) {
        imagePosition = { x, y, width: w, height: h, aspectRatio: ar }
      }
    }
    let windowsArrangement: SavedWindowsPosition[] | undefined
    const rawWp = (item as Record<string, unknown>).windowsArrangement
    if (Array.isArray(rawWp) && rawWp.length === monitors.length) {
      const parsed = rawWp.map(wp => {
        if (wp && typeof wp === 'object') {
          const px = Number((wp as Record<string, unknown>).pixelX)
          const py = Number((wp as Record<string, unknown>).pixelY)
          if (Number.isFinite(px) && Number.isFinite(py)) return { pixelX: px, pixelY: py }
        }
        return null
      })
      if (parsed.every((p): p is SavedWindowsPosition => p !== null)) {
        windowsArrangement = parsed
      }
    }
    configs.push({
      id: typeof id === 'string' ? id : crypto.randomUUID(),
      name: name.trim(),
      savedAt,
      monitors,
      imagePosition: imagePosition ?? undefined,
      windowsArrangement,
    })
  }
  return { valid: true, configs }
}

export default function ConfigManager() {
  const { state, dispatch } = useStore()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [configs, setConfigs] = useState<SavedConfig[]>([])
  const [showSaveInput, setShowSaveInput] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [dropdownAlignRight, setDropdownAlignRight] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const saveInputRef = useRef<HTMLInputElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  // Keep dropdown inside viewport when opening (align right if it would overflow)
  useEffect(() => {
    if (!open || !panelRef.current) return
    const rect = panelRef.current.getBoundingClientRect()
    const wouldOverflowRight = rect.left + SAVED_LAYOUTS_DROPDOWN_WIDTH_PX > window.innerWidth - VIEWPORT_PADDING_PX
    setDropdownAlignRight(wouldOverflowRight)
  }, [open])

  // Load on mount, and again on opening in case another tab changed them
  useEffect(() => {
    setConfigs(loadConfigs())
  }, [open])

  // Close on outside click
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
        setShowSaveInput(false)
        setConfirmDeleteId(null)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  // Focus save input when shown
  useEffect(() => {
    if (showSaveInput && saveInputRef.current) {
      saveInputRef.current.focus()
    }
  }, [showSaveInput])

  const snapshotLayout = (id: string, name: string): SavedConfig => ({
    id,
    name,
    savedAt: Date.now(),
    monitors: serializeMonitors(state.monitors),
    imagePosition: currentImagePosition(state),
    windowsArrangement: serializeArrangement(state) ?? undefined,
  })

  const handleSave = () => {
    if (!saveName.trim() || state.monitors.length === 0) return
    const newConfig = snapshotLayout(crypto.randomUUID(), saveName.trim())
    const updated = [newConfig, ...loadConfigs()].slice(0, MAX_CONFIGS)
    if (!saveConfigs(updated)) {
      toast.warning(STORAGE_FAILED_MESSAGE)
      return
    }
    setConfigs(updated)
    dispatch({ type: 'LAYOUT_SAVED', id: newConfig.id, name: newConfig.name })
    toast.success(`Layout saved: ${newConfig.name}`)
    setSaveName('')
    setShowSaveInput(false)
  }

  /** The saved layout currently on the canvas, if it still exists. */
  const activeConfig = configs.find(c => c.id === state.activeLayoutId) ?? null
  const hasChanges = hasUnsavedLayoutChanges(state)

  const handleUpdate = () => {
    if (!activeConfig || state.monitors.length === 0) return
    const next = snapshotLayout(activeConfig.id, activeConfig.name)
    const updated = loadConfigs().map(c => c.id === next.id ? next : c)
    if (!updated.includes(next)) {
      // Deleted in another tab since this list was read
      toast.warning(`"${activeConfig.name}" no longer exists. Save it as a new layout instead.`)
      setConfigs(updated)
      return
    }
    if (!saveConfigs(updated)) {
      toast.warning(STORAGE_FAILED_MESSAGE)
      return
    }
    setConfigs(updated)
    dispatch({ type: 'LAYOUT_SAVED', id: next.id, name: next.name })
    toast.success(`Layout updated: ${next.name}`)
  }

  const handleLoad = (config: SavedConfig) => {
    dispatch({
      type: 'LOAD_LAYOUT',
      monitors: config.monitors,
      layoutId: config.id,
      layoutName: config.name,
      imagePosition: config.imagePosition ?? null,
      windowsArrangement: config.windowsArrangement ?? null,
    })
    toast.success(`Layout loaded: ${config.name}`)
    setOpen(false)
  }

  const preloadedWithMonitors = useMemo(() => {
    return PRELOADED_LAYOUTS.map(entry => ({
      entry,
      monitors: decodePreloadedLayout(entry),
    })).filter(({ monitors }) => monitors && monitors.length > 0) as { entry: typeof PRELOADED_LAYOUTS[number]; monitors: SavedConfig['monitors'] }[]
  }, [])

  const handleLoadPreloaded = (monitors: SavedConfig['monitors'], name: string) => {
    dispatch({ type: 'LOAD_LAYOUT', monitors, layoutName: name, imagePosition: null })
    toast.success(`Layout loaded: ${name}`)
    setOpen(false)
  }

  const handleDelete = (id: string) => {
    const config = configs.find(c => c.id === id)
    const updated = loadConfigs().filter(c => c.id !== id)
    if (!saveConfigs(updated)) {
      toast.warning(STORAGE_FAILED_MESSAGE)
      return
    }
    // Bookmarks are keyed by layout name; keep it if another layout still uses that name.
    if (config && !updated.some(c => c.name === config.name)) deleteImagePositionBookmark(config.name)
    setConfigs(updated)
    dispatch({ type: 'LAYOUT_DELETED', id })
    toast('Layout deleted')
    setConfirmDeleteId(null)
  }

  const formatDate = (ts: number) => {
    const d = new Date(ts)
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
      ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }

  const handleExport = () => {
    if (configs.length === 0) {
      toast('No layouts to export.')
      return
    }
    const json = JSON.stringify(configs, null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${EXPORT_FILENAME_PREFIX}-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${configs.length} layout${configs.length !== 1 ? 's' : ''}`)
  }

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result as string)
        const result = validateImportedLayouts(data)
        if (!result.valid) {
          toast(result.error)
          return
        }
        const current = loadConfigs()
        const slotLeft = Math.max(0, MAX_CONFIGS - current.length)
        if (slotLeft === 0) {
          toast(`Already at maximum of ${MAX_CONFIGS} layouts. Remove some to import.`)
          return
        }
        const toAdd = result.configs.slice(0, slotLeft).map(c => ({
          ...c,
          id: crypto.randomUUID(),
        }))
        const updated = [...current, ...toAdd]
        if (!saveConfigs(updated)) {
          toast.warning(STORAGE_FAILED_MESSAGE)
          return
        }
        setConfigs(updated)
        const skipped = result.configs.length - toAdd.length
        toast.success(
          skipped > 0
            ? `Imported ${toAdd.length} layout${toAdd.length !== 1 ? 's' : ''}. ${skipped} skipped (max ${MAX_CONFIGS}).`
            : `Imported ${toAdd.length} layout${toAdd.length !== 1 ? 's' : ''}`,
        )
      } catch {
        toast('Invalid JSON file.')
      }
    }
    reader.readAsText(file)
  }

  return (
    <div ref={panelRef} className="relative">
      <button
        onClick={() => { setOpen(o => !o); setShowSaveInput(false); setConfirmDeleteId(null) }}
        className={`text-xs px-2.5 py-1 rounded border transition-colors ${
          open
            ? 'bg-blue-600/20 text-blue-400 border-blue-500/50'
            : 'bg-gray-800 text-gray-300 border-gray-700 hover:text-white hover:bg-gray-700'
        }`}
        title="Saved Layouts"
      >
        <span className="flex items-center gap-1.5">
          <IconBookmark className="w-3.5 h-3.5" />
          Saved Layouts
          {configs.length > 0 && (
            <span className="text-[10px] text-gray-400">({configs.length})</span>
          )}
        </span>
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1 w-80 bg-gray-900 border border-gray-700 rounded-lg shadow-2xl z-50 overflow-hidden ${dropdownAlignRight ? 'right-0 left-auto' : 'left-0'}`}
        >
          {/* Save current */}
          <div className="p-2 border-b border-gray-800">
            {activeConfig && !showSaveInput && state.monitors.length > 0 && (
              <button
                onClick={handleUpdate}
                disabled={!hasChanges}
                className="w-full text-left px-2.5 py-1.5 text-xs text-blue-400 hover:bg-gray-800 rounded transition-colors disabled:opacity-40 disabled:cursor-default flex items-center gap-1.5"
              >
                <IconCheckSimple className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Update &ldquo;{activeConfig.name}&rdquo;</span>
                {!hasChanges && <span className="text-gray-500 ml-auto shrink-0">No changes</span>}
              </button>
            )}
            {!showSaveInput ? (
              <button
                onClick={() => {
                  setSaveName(`Setup ${configs.length + 1}`)
                  setShowSaveInput(true)
                }}
                disabled={state.monitors.length === 0}
                className="w-full text-left px-2.5 py-1.5 text-xs text-blue-400 hover:bg-gray-800 rounded transition-colors disabled:opacity-40 disabled:cursor-default flex items-center gap-1.5"
              >
                <IconPlus className="w-3.5 h-3.5" />
                {activeConfig ? 'Save as new layout' : 'Save current layout'}
                {state.monitors.length === 0 && (
                  <span className="text-gray-600 ml-auto">No monitors</span>
                )}
                {configs.length >= MAX_CONFIGS && state.monitors.length > 0 && (
                  <span className="text-gray-600 ml-auto">Replaces oldest</span>
                )}
              </button>
            ) : (
              <form
                onSubmit={(e) => { e.preventDefault(); handleSave() }}
                className="flex gap-1.5"
              >
                <input
                  ref={saveInputRef}
                  type="text"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="Layout name..."
                  className="flex-1 bg-gray-800 border border-gray-600 focus:border-blue-500 rounded px-2 py-1 text-xs text-gray-100 outline-none"
                  maxLength={40}
                />
                <button
                  type="submit"
                  disabled={!saveName.trim()}
                  className="px-2 py-1 text-xs bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 text-white rounded transition-colors"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveInput(false)}
                  className="px-1.5 py-1 text-xs text-gray-500 hover:text-gray-300 transition-colors"
                >
                  ✕
                </button>
              </form>
            )}
          </div>

          {/* Layout list (saved layouts) */}
          <div className="max-h-64 overflow-y-auto">
            {configs.length === 0 && preloadedWithMonitors.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-gray-600">
                No saved layouts yet. Add layouts in <code className="text-gray-500">preloadedLayouts.ts</code> or save your current layout above.
              </div>
            ) : configs.length === 0 ? null : (
              configs.map((config) => (
                <div
                  key={config.id}
                  className="group flex items-center gap-2 px-2.5 py-2 hover:bg-gray-800/60 border-b border-gray-800/50 last:border-b-0"
                >
                  {confirmDeleteId === config.id ? (
                    <div className="flex-1 flex items-center justify-end gap-2 pr-2">
                      <span className="text-xs text-red-400">Delete?</span>
                      <button
                        onClick={() => handleDelete(config.id)}
                        className="text-xs text-red-400 hover:text-red-300 font-medium transition-colors"
                      >
                        Yes
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => handleLoad(config)}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="text-xs font-medium text-gray-200 truncate">
                          {config.name}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          {config.monitors.length} monitor{config.monitors.length !== 1 ? 's' : ''}
                          {config.imagePosition ? ', image position' : ''}
                          {config.windowsArrangement ? ', virtual layout' : ''}
                          {' · '}{formatDate(config.savedAt)}
                        </div>
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(config.id)}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-gray-600 hover:text-red-400 transition-all p-0.5"
                        title="Delete"
                      >
                        <IconTrash className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Export / Import */}
          <div className="p-2 border-t border-gray-800 flex gap-1.5">
            <button
              type="button"
              onClick={handleExport}
              disabled={configs.length === 0}
              className="flex-1 px-2.5 py-1.5 text-xs text-gray-300 hover:bg-gray-800 hover:text-white rounded transition-colors disabled:opacity-40 disabled:cursor-default"
            >
              Export
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={configs.length >= MAX_CONFIGS}
              className="flex-1 px-2.5 py-1.5 text-xs text-gray-300 hover:bg-gray-800 hover:text-white rounded transition-colors disabled:opacity-40 disabled:cursor-default"
            >
              Import
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImport}
            />
          </div>

          {/* Quick layouts (from preloadedLayouts.ts) */}
          {preloadedWithMonitors.length > 0 && (
            <div className="p-2 border-t border-gray-800">
              <div className="text-[10px] uppercase tracking-wider text-gray-500 px-2.5 mb-1.5">Quick layouts</div>
              {preloadedWithMonitors.map(({ entry, monitors }) => (
                <button
                  key={entry.name}
                  onClick={() => handleLoadPreloaded(monitors, entry.name)}
                  className="w-full text-left px-2.5 py-1.5 text-xs text-gray-300 hover:bg-gray-800 hover:text-white rounded transition-colors flex items-center gap-1.5"
                >
                  <span className="font-medium truncate">{entry.name}</span>
                  <span className="text-gray-600 shrink-0">{monitors.length} monitor{monitors.length !== 1 ? 's' : ''}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

