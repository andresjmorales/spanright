import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from './store'
import { useToast } from './components/Toast'
import { hasUnsavedLayoutChanges } from './layoutSnapshot'
import { clearLayoutHash, getLayoutFromHash, hasLayoutHash } from './urlLayout'
import { loadSession, saveSession, sessionInputs } from './sessionStorage'

const SAVE_DELAY_MS = 300
/** Some browsers can leave an IndexedDB request hanging; never let that hold up a shared link. */
const LOAD_TIMEOUT_MS = 4000

/**
 * Startup and persistence of the working layout: restores the last session, opens layouts from share
 * links (at startup and when a link is opened in this tab), autosaves, and warns before unsaved work
 * is left behind. `active` is false while the phone shell is shown instead of the editor.
 */
export function useSession(active: boolean) {
  const { state, dispatch } = useStore()
  const toast = useToast()
  const stateRef = useRef(state)
  stateRef.current = state
  const started = useRef(false)
  const [ready, setReady] = useState(false)

  const openSharedLayout = useCallback(() => {
    if (!hasLayoutHash()) return
    const layout = getLayoutFromHash()
    clearLayoutHash()
    if (!layout) {
      toast.warning("This share link couldn't be read")
      return
    }
    const replacing = stateRef.current.monitors.length > 0
    dispatch({ type: 'LOAD_LAYOUT', ...layout })
    toast.success(replacing ? 'Shared layout loaded. Undo brings back your previous one.' : 'Shared layout loaded')
  }, [dispatch, toast])

  useEffect(() => {
    if (!active || started.current) return
    started.current = true
    void (async () => {
      const session = await Promise.race([
        loadSession(),
        new Promise<null>(resolve => setTimeout(() => resolve(null), LOAD_TIMEOUT_MS)),
      ])
      const untouched = stateRef.current.monitors.length === 0 && stateRef.current.images.length === 0
      if (session && untouched) {
        dispatch({ type: 'RESTORE_SESSION', session })
        // Let the restored state render first, so the link below knows what it replaces
        await new Promise(resolve => setTimeout(resolve))
        if (!hasLayoutHash()) toast('Restored your last session')
      }
      openSharedLayout()
      setReady(true)
    })()
  }, [active, dispatch, toast, openSharedLayout])

  // A share link opened in a tab that already has Spanright only changes the hash
  useEffect(() => {
    if (!ready) return
    window.addEventListener('hashchange', openSharedLayout)
    return () => window.removeEventListener('hashchange', openSharedLayout)
  }, [ready, openSharedLayout])

  // Autosave, one save at a time; the tab being hidden saves right away
  const saving = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(false)
  const flush = useCallback(() => {
    if (!pending.current) return
    pending.current = false
    saving.current = saving.current.then(() => saveSession(stateRef.current))
  }, [])
  useEffect(() => {
    if (!ready) return
    pending.current = true
    const timer = setTimeout(flush, SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [ready, flush, ...sessionInputs(state)])
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [flush])

  // Warn when leaving with edits from this visit that aren't in a saved layout. The restored session
  // is a safety net (one slot, cleared with site data), not a substitute for saving.
  const shouldWarn = state._undoStack.length > 0 && hasUnsavedLayoutChanges(state)
  useEffect(() => {
    if (!shouldWarn) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [shouldWarn])
}
