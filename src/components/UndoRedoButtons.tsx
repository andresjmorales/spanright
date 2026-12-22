import { IconRedo, IconUndo } from '../icons'
import { useUndoRedo } from '../useUndoRedo'

const BUTTON_CLASS = 'bg-gray-900/80 backdrop-blur hover:bg-gray-800/90 text-gray-400 hover:text-gray-200 disabled:text-gray-600 disabled:hover:bg-gray-900/80 p-1.5 rounded transition-colors'

export default function UndoRedoButtons({ disabled = false }: { disabled?: boolean }) {
  const { undo, redo, canUndo, canRedo, undoLabel, redoLabel } = useUndoRedo()
  return (
    <>
      <button
        onClick={undo}
        disabled={!canUndo || disabled}
        className={BUTTON_CLASS}
        aria-label="Undo"
        title={canUndo ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Nothing to undo'}
      >
        <IconUndo className="w-3.5 h-3.5" />
      </button>
      <button
        onClick={redo}
        disabled={!canRedo || disabled}
        className={BUTTON_CLASS}
        aria-label="Redo"
        title={canRedo ? `Redo: ${redoLabel} (Ctrl+Shift+Z)` : 'Nothing to redo'}
      >
        <IconRedo className="w-3.5 h-3.5" />
      </button>
    </>
  )
}
