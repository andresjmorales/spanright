import { useCallback, useEffect } from 'react'
import { useStore } from './store'
import { useToast } from './components/Toast'

export function useUndoRedo() {
  const { dispatch, canUndo, canRedo, undoLabel, redoLabel } = useStore()
  const toast = useToast()
  const undo = useCallback(() => {
    if (!canUndo) return
    toast(`Undo: ${undoLabel}`)
    dispatch({ type: 'UNDO' })
  }, [canUndo, undoLabel, dispatch, toast])
  const redo = useCallback(() => {
    if (!canRedo) return
    toast(`Redo: ${redoLabel}`)
    dispatch({ type: 'REDO' })
  }, [canRedo, redoLabel, dispatch, toast])
  return { undo, redo, canUndo, canRedo, undoLabel, redoLabel }
}

const TEXT_INPUT_TYPES = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password'])

/** True when the focused element has its own text undo. */
function isEditingText(): boolean {
  const el = document.activeElement
  if (el instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(el.type)
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)
}

/** Ctrl/⌘+Z, Ctrl/⌘+Shift+Z and Ctrl/⌘+Y on every tab. */
export function useUndoRedoShortcuts() {
  const { undo, redo } = useUndoRedo()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isEditingText()) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      if (key === 'z' && !e.shiftKey) undo()
      else redo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])
}
