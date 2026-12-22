import { useRef, useEffect, useState, useCallback, useMemo } from 'react'
import { useStore } from '../store'
import type { Monitor } from '../types'
import { getMonitorDisplayName } from '../utils'
import { computeSnap, getStripHeight, getStripWidth, placeWithoutOverlap } from '../virtualLayout'
import { useToast } from './Toast'
import UndoRedoButtons from './UndoRedoButtons'

const MONITOR_COLORS = [
  '#3b82f6', '#8b5cf6', '#06b6d4', '#10b981',
  '#f59e0b', '#ef4444', '#ec4899', '#6366f1',
]

/** Whole-pixel coordinate field: commits on Enter or blur, and follows the value when it changes elsewhere. */
function CoordinateInput({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const next = Number(draft)
    if (draft.trim() !== '' && Number.isFinite(next) && Math.round(next) !== value) onCommit(Math.round(next))
    setDraft(null)
  }
  return (
    <label className="flex items-center gap-1 text-xs text-gray-400">
      {label}
      <input
        type="number"
        step={1}
        value={draft ?? value}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(null)
        }}
        className="w-20 bg-gray-800 border border-gray-700 focus:border-blue-500 rounded px-1.5 py-1 text-xs font-mono text-gray-200 outline-none"
      />
    </label>
  )
}

export default function WindowsArrangementCanvas() {
  const { state, dispatch } = useStore()
  const toast = useToast()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [dimensions, setDimensions] = useState({ width: 800, height: 500 })
  const [dragging, setDragging] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [frozenLayout, setFrozenLayout] = useState<{ displayScale: number; offsetX: number; offsetY: number } | null>(null)

  // Resize observer
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setDimensions({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        })
      }
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  // Build a map of monitor id -> Monitor for quick lookup
  const monitorMap = useMemo(() => {
    const map = new Map<string, Monitor>()
    for (const m of state.monitors) map.set(m.id, m)
    return map
  }, [state.monitors])

  // Compute display scale: fit all monitors within the canvas with padding
  const computed = useMemo(() => {
    if (state.windowsArrangement.length === 0) {
      return { displayScale: 0.1, offsetX: 0, offsetY: 0 }
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const wp of state.windowsArrangement) {
      const mon = monitorMap.get(wp.monitorId)
      if (!mon) continue
      minX = Math.min(minX, wp.pixelX)
      minY = Math.min(minY, wp.pixelY)
      maxX = Math.max(maxX, wp.pixelX + getStripWidth(mon))
      maxY = Math.max(maxY, wp.pixelY + getStripHeight(mon))
    }
    const contentW = maxX - minX
    const contentH = maxY - minY
    if (contentW === 0 || contentH === 0) return { displayScale: 0.1, offsetX: 0, offsetY: 0 }

    const pad = 80
    const availW = dimensions.width - pad * 2
    const availH = dimensions.height - pad * 2
    const scale = Math.min(availW / contentW, availH / contentH, 0.3)
    const ox = pad + (availW - contentW * scale) / 2 - minX * scale
    const oy = pad + (availH - contentH * scale) / 2 - minY * scale
    return { displayScale: scale, offsetX: ox, offsetY: oy }
  }, [state.windowsArrangement, monitorMap, dimensions])

  // Lock scale/offset during drag so auto-fit doesn't fight the cursor
  const displayScale = frozenLayout?.displayScale ?? computed.displayScale
  const offsetX = frozenLayout?.offsetX ?? computed.offsetX
  const offsetY = frozenLayout?.offsetY ?? computed.offsetY

  // Convert pixel position to display position
  const toDisplayX = useCallback((px: number) => px * displayScale + offsetX, [displayScale, offsetX])
  const toDisplayY = useCallback((px: number) => px * displayScale + offsetY, [displayScale, offsetY])
  const toPixelX = useCallback((dx: number) => (dx - offsetX) / displayScale, [displayScale, offsetX])
  const toPixelY = useCallback((dy: number) => (dy - offsetY) / displayScale, [displayScale, offsetY])

  // Find monitor index in physical layout order for consistent coloring
  const getMonitorIndex = useCallback((id: string) => {
    return state.monitors.findIndex(m => m.id === id)
  }, [state.monitors])

  // Draw the canvas
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    canvas.width = dimensions.width * dpr
    canvas.height = dimensions.height * dpr
    ctx.scale(dpr, dpr)

    // Background
    ctx.fillStyle = '#0a0a1a'
    ctx.fillRect(0, 0, dimensions.width, dimensions.height)

    // Draw subtle grid
    ctx.strokeStyle = '#1e293b'
    ctx.lineWidth = 0.5
    const gridStep = 100 * displayScale
    if (gridStep > 3) {
      const startX = offsetX % gridStep
      for (let x = startX; x < dimensions.width; x += gridStep) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, dimensions.height)
        ctx.stroke()
      }
      const startY = offsetY % gridStep
      for (let y = startY; y < dimensions.height; y += gridStep) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(dimensions.width, y)
        ctx.stroke()
      }
    }

    // Draw monitors
    for (const wp of state.windowsArrangement) {
      const mon = monitorMap.get(wp.monitorId)
      if (!mon) continue
      const idx = getMonitorIndex(wp.monitorId)
      const color = MONITOR_COLORS[idx % MONITOR_COLORS.length]

      const x = toDisplayX(wp.pixelX)
      const y = toDisplayY(wp.pixelY)
      const w = getStripWidth(mon) * displayScale
      const h = getStripHeight(mon) * displayScale

      // Fill
      ctx.fillStyle = color
      const selected = state.useWindowsArrangement && selectedId === wp.monitorId
      ctx.globalAlpha = selected ? 0.3 : 0.15
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 3)
      ctx.fill()
      ctx.globalAlpha = 1

      // Border
      ctx.strokeStyle = color
      ctx.lineWidth = dragging === wp.monitorId || selected ? 2.5 : 1.5
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 3)
      ctx.stroke()

      // Label (top-left: name + resolution)
      if (w > 50 && h > 30) {
        const labelW = Math.min(w - 8, 200)
        const showRes = w > 100 && h > 50
        const labelH = showRes ? 40 : 24
        ctx.fillStyle = 'rgba(0,0,0,0.75)'
        ctx.beginPath()
        ctx.roundRect(x + 4, y + 4, labelW, labelH, 3)
        ctx.fill()

        ctx.fillStyle = '#ffffff'
        ctx.font = 'bold 11px system-ui, sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText(getMonitorDisplayName(mon), x + 8, y + 17, labelW - 8)

        if (showRes) {
          ctx.fillStyle = '#94a3b8'
          ctx.font = '9px system-ui, sans-serif'
          const resW = getStripWidth(mon)
          const resH = getStripHeight(mon)
          ctx.fillText(`${resW} x ${resH} px`, x + 8, y + 31, labelW - 8)
        }
      }

      // Coordinates badge (top-right)
      if (w > 80 && h > 30) {
        const coordText = `(${wp.pixelX}, ${wp.pixelY})`
        ctx.font = '9px system-ui, sans-serif'
        const coordMetrics = ctx.measureText(coordText)
        const coordW = coordMetrics.width + 8
        const coordH = 16
        const coordX = x + w - coordW - 4
        const coordY = y + 4
        ctx.fillStyle = 'rgba(0,0,0,0.65)'
        ctx.beginPath()
        ctx.roundRect(coordX, coordY, coordW, coordH, 3)
        ctx.fill()
        ctx.fillStyle = '#94a3b8'
        ctx.textAlign = 'right'
        ctx.fillText(coordText, x + w - 8, coordY + 12)
      }
    }
  }, [state.windowsArrangement, monitorMap, dimensions, displayScale, offsetX, offsetY, dragging, selectedId, state.useWindowsArrangement, getMonitorIndex, toDisplayX, toDisplayY])

  const selected = state.windowsArrangement.find(wp => wp.monitorId === selectedId) ?? null

  /** Move a monitor to an exact position (typed or nudged), kept off its neighbours. */
  const moveTo = useCallback((monitorId: string, x: number, y: number) => {
    const pos = placeWithoutOverlap(monitorId, x, y, state.windowsArrangement, monitorMap)
    if (!pos) {
      toast.warning('That position overlaps another monitor')
      return
    }
    if (pos.x !== x || pos.y !== y) toast('Moved next to the monitor it would have overlapped')
    // A typed position is its own undo step, separate from nudges before or after it
    dispatch({ type: 'END_CONTINUOUS_EDIT' })
    dispatch({ type: 'MOVE_WINDOWS_MONITOR', monitorId, pixelX: pos.x, pixelY: pos.y })
    dispatch({ type: 'END_CONTINUOUS_EDIT' })
  }, [state.windowsArrangement, monitorMap, dispatch, toast])

  // Arrow keys nudge the selected monitor: 1 px, or 10 px with Shift
  useEffect(() => {
    if (!selected || !state.useWindowsArrangement) return
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === 'number')) return
      const step = e.shiftKey ? 10 : 1
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
      if (dx === 0 && dy === 0) return
      e.preventDefault()
      const x = selected.pixelX + dx
      const y = selected.pixelY + dy
      const pos = placeWithoutOverlap(selected.monitorId, x, y, state.windowsArrangement, monitorMap)
      // Nudging into a neighbour just stops at its edge
      if (pos && pos.x === x && pos.y === y) {
        dispatch({ type: 'MOVE_WINDOWS_MONITOR', monitorId: selected.monitorId, pixelX: x, pixelY: y })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, state.useWindowsArrangement, state.windowsArrangement, monitorMap, dispatch])

  // Dragging, shared by mouse and touch. Points are client coordinates.
  const startDrag = useCallback((point: { clientX: number; clientY: number }): boolean => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!state.useWindowsArrangement || !rect) return false
    const mx = point.clientX - rect.left
    const my = point.clientY - rect.top

    // Find which monitor was hit (reverse order for top-most first)
    for (let i = state.windowsArrangement.length - 1; i >= 0; i--) {
      const wp = state.windowsArrangement[i]
      const mon = monitorMap.get(wp.monitorId)
      if (!mon) continue
      const x = toDisplayX(wp.pixelX)
      const y = toDisplayY(wp.pixelY)
      const w = getStripWidth(mon) * displayScale
      const h = getStripHeight(mon) * displayScale
      if (mx >= x && mx <= x + w && my >= y && my <= y + h) {
        setSelectedId(wp.monitorId)
        setDragging(wp.monitorId)
        setDragOffset({ x: mx - x, y: my - y })
        // Freeze the scale so auto-fit doesn't jitter while dragging
        setFrozenLayout({ displayScale, offsetX, offsetY })
        return true
      }
    }
    setSelectedId(null)
    return false
  }, [state.windowsArrangement, state.useWindowsArrangement, monitorMap, displayScale, offsetX, offsetY, toDisplayX, toDisplayY])

  const moveDrag = useCallback((point: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    const current = state.windowsArrangement.find(wp => wp.monitorId === dragging)
    if (!current || !rect) return
    const rawX = Math.round(toPixelX(point.clientX - rect.left - dragOffset.x))
    const rawY = Math.round(toPixelY(point.clientY - rect.top - dragOffset.y))
    const snapped = computeSnap(current.monitorId, rawX, rawY, state.windowsArrangement, monitorMap, displayScale)
    const pos = placeWithoutOverlap(current.monitorId, snapped.x, snapped.y, state.windowsArrangement, monitorMap)
    if (!pos || (pos.x === current.pixelX && pos.y === current.pixelY)) return
    dispatch({ type: 'MOVE_WINDOWS_MONITOR', monitorId: current.monitorId, pixelX: pos.x, pixelY: pos.y })
  }, [dragging, dragOffset, toPixelX, toPixelY, dispatch, state.windowsArrangement, monitorMap, displayScale])

  const endDrag = useCallback(() => {
    if (!dragging) return
    setDragging(null)
    setFrozenLayout(null) // Unfreeze — let auto-fit recalculate
    dispatch({ type: 'END_CONTINUOUS_EDIT' }) // each drag is its own undo step
  }, [dragging, dispatch])

  // Compute validation warnings
  const warnings = useMemo(() => {
    const warns: string[] = []
    if (!state.useWindowsArrangement || state.monitors.length < 2) return warns

    // Check if arrangement order (left-to-right, top-to-bottom) matches physical layout
    const physicalOrder = [...state.monitors].sort((a, b) => a.physicalX - b.physicalX || a.physicalY - b.physicalY).map(m => m.id)
    const windowsOrder = [...state.windowsArrangement].sort((a, b) => a.pixelX - b.pixelX || a.pixelY - b.pixelY).map(wp => wp.monitorId)

    if (physicalOrder.join(',') !== windowsOrder.join(',')) {
      warns.push('Your display order doesn\'t match your physical layout. This is fine but make sure it\'s intentional.')
    }

    // Check for large offset differences (vertical and horizontal)
    const physicalSorted = [...state.monitors].sort((a, b) => a.physicalX - b.physicalX)
    const windowsSorted = [...state.windowsArrangement].sort((a, b) => a.pixelX - b.pixelX || a.pixelY - b.pixelY)

    let verticalMismatch = false
    let horizontalMismatch = false

    for (let i = 0; i < Math.min(physicalSorted.length, windowsSorted.length); i++) {
      const phys = physicalSorted[i]
      const win = windowsSorted[i]
      if (phys.id !== win.monitorId) continue

      const physMinY = Math.min(...physicalSorted.map(m => m.physicalY))
      const winMinY = Math.min(...windowsSorted.map(wp => wp.pixelY))
      const physRelPxY = (phys.physicalY - physMinY) * phys.ppi
      const winRelY = win.pixelY - winMinY
      if (Math.abs(physRelPxY - winRelY) > 200) verticalMismatch = true

      const physMinX = Math.min(...physicalSorted.map(m => m.physicalX))
      const winMinX = Math.min(...windowsSorted.map(wp => wp.pixelX))
      const physRelPxX = (phys.physicalX - physMinX) * phys.ppi
      const winRelX = win.pixelX - winMinX
      if (Math.abs(physRelPxX - winRelX) > 200) horizontalMismatch = true

      if (verticalMismatch && horizontalMismatch) break
    }

    if (verticalMismatch || horizontalMismatch) {
      const axis = verticalMismatch && horizontalMismatch
        ? 'vertical and horizontal alignment differ'
        : verticalMismatch
          ? 'vertical alignment differs'
          : 'horizontal alignment differs'
      warns.push(`Your virtual layout's ${axis} from your physical layout.`)
    }

    return warns
  }, [state.useWindowsArrangement, state.monitors, state.windowsArrangement])

  if (state.monitors.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-gray-600">
        <div className="text-center">
          <div className="text-lg font-medium mb-1">No monitors added</div>
          <div className="text-sm">Add monitors in the Physical Layout tab first</div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* Top bar */}
      <div className="bg-gray-900 border-b border-gray-800 px-4 min-h-[4.5rem] sm:min-h-0 sm:h-11 flex items-center gap-4 shrink-0 flex-wrap py-2 sm:py-0">
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={!state.useWindowsArrangement}
            onChange={(e) => dispatch({ type: 'SET_USE_WINDOWS_ARRANGEMENT', value: !e.target.checked })}
            className="accent-blue-500"
          />
          <span className="text-xs text-gray-300">
            Auto-arrange from my physical layout (top-aligned)
          </span>
        </label>

        {state.useWindowsArrangement && (
          <>
            <div className="w-px h-5 bg-gray-700" />
            <button
              onClick={() => dispatch({ type: 'SYNC_WINDOWS_ARRANGEMENT' })}
              className="text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 px-2.5 py-1 rounded border border-gray-700 transition-colors"
            >
              Reset to default
            </button>
            <div className="w-px h-5 bg-gray-700" />
            <div className="flex items-center gap-2" title="Exact position in pixels, as your OS reports it. Arrow keys nudge by 1 px, Shift+arrow by 10 px.">
              <select
                value={selected?.monitorId ?? ''}
                onChange={e => setSelectedId(e.target.value || null)}
                aria-label="Monitor to position"
                className="max-w-44 bg-gray-800 border border-gray-700 focus:border-blue-500 rounded px-1.5 py-1 text-xs text-gray-200 outline-none"
              >
                <option value="">Select a monitor…</option>
                {state.monitors.map(m => <option key={m.id} value={m.id}>{getMonitorDisplayName(m)}</option>)}
              </select>
              {selected && (
                <>
                  <CoordinateInput key={`x-${selected.monitorId}`} label="X" value={selected.pixelX} onCommit={x => moveTo(selected.monitorId, x, selected.pixelY)} />
                  <CoordinateInput key={`y-${selected.monitorId}`} label="Y" value={selected.pixelY} onCommit={y => moveTo(selected.monitorId, selected.pixelX, y)} />
                </>
              )}
            </div>
          </>
        )}

        <div className="flex-1" />
        <div className="flex items-center gap-1">
          <UndoRedoButtons />
        </div>
      </div>

      {/* Explanation when customizing (purpose of OS arrangement and empty area) — in flow so it’s always visible */}
      {state.useWindowsArrangement && (
        <div className="shrink-0 px-4 py-2.5 bg-amber-950/70 border-b border-amber-700/50">
          <p className="text-xs text-amber-200">
            <strong>Tip:</strong> Match this to your OS display arrangement. Arrangement on this page affects the output image.
            {' '}For more information on how virtual layout works, see{' '}
            <button onClick={() => dispatch({ type: 'SET_SHOW_HOW_IT_WORKS', value: true })} className="text-amber-300 underline underline-offset-2 hover:text-amber-100 transition-colors">How It Works</button>.
          </p>
        </div>
      )}

      {/* Canvas area */}
      <div
        ref={containerRef}
        className="flex-1 relative overflow-hidden min-h-0"
        style={{ cursor: state.useWindowsArrangement ? (dragging ? 'grabbing' : 'default') : 'default' }}
      >
        {/* Conditional warnings only (e.g. “differs significantly”) — overlaid on canvas */}
        {warnings.length > 0 && (
          <div className="absolute top-0 left-0 right-0 z-10 px-4 py-2 space-y-1 bg-yellow-900/80 backdrop-blur-sm border-b border-yellow-700/30 pointer-events-none">
            {warnings.map((w, i) => (
              <div key={i} className="text-xs text-yellow-400 flex items-start gap-1.5">
                <span className="shrink-0 mt-0.5">⚠</span>
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
        <canvas
          ref={canvasRef}
          style={{
            width: dimensions.width,
            height: dimensions.height,
            touchAction: state.useWindowsArrangement ? 'none' : 'auto',
          }}
          onMouseDown={e => {
            // Leave any focused field so arrow keys go to the monitor just clicked
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
            startDrag(e)
          }}
          onMouseMove={moveDrag}
          onMouseUp={endDrag}
          onMouseLeave={endDrag}
          onTouchStart={e => { if (e.touches.length === 1 && startDrag(e.touches[0])) e.preventDefault() }}
          onTouchMove={e => { if (e.touches.length === 1) moveDrag(e.touches[0]) }}
          onTouchEnd={e => { if (e.touches.length === 0) endDrag() }}
          onTouchCancel={endDrag}
        />

        {/* Disabled overlay when checkbox is on */}
        {!state.useWindowsArrangement && (
          <div className="absolute inset-0 flex items-center justify-center bg-gray-950/50">
            <div className="bg-gray-900/90 backdrop-blur rounded-lg px-6 py-4 text-center max-w-md">
              <div className="text-sm text-gray-300 font-medium mb-1">Auto-aligned mode</div>
              <div className="text-xs text-gray-500">
                Monitors follow your physical layout: side-by-side monitors are placed left-to-right and top-aligned; stacked monitors go one above the other, left-, center- or right-aligned (whichever is closest).
                Uncheck the box above to customize.
              </div>
            </div>
          </div>
        )}

        {/* Help text when enabled */}
        {state.useWindowsArrangement && !dragging && (
          <div className="absolute bottom-3 right-3 bg-gray-900/60 backdrop-blur px-2 py-1 rounded text-[10px] text-gray-400 select-none">
            Drag monitors to match your OS display settings, or select one and type its exact X and Y
          </div>
        )}
      </div>

    </div>
  )
}
