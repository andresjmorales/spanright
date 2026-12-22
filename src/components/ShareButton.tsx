import { useState } from 'react'
import { useStore } from '../store'
import { buildShareUrl } from '../urlLayout'
import { useToast } from './Toast'
import { currentImagePosition, serializeArrangement, serializeMonitors } from '../layoutSnapshot'
import { IconCheckSimple, IconShare } from '../icons'

export default function ShareButton() {
  const { state } = useStore()
  const toast = useToast()
  const [copied, setCopied] = useState(false)

  const hasMonitors = state.monitors.length > 0

  const handleShare = async () => {
    const url = buildShareUrl(serializeMonitors(state.monitors), currentImagePosition(state), serializeArrangement(state))

    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast.success('Share link copied to clipboard!')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API not available — update the hash so the user can copy manually
      // (replaceState: assigning location.hash would load the layout again as if a link had been opened)
      history.replaceState(null, '', url)
      toast('Share link set in URL. Copy it from the address bar.')
    }
  }

  return (
    <button
      onClick={handleShare}
      disabled={!hasMonitors}
      className={`text-xs px-2.5 py-1 rounded border transition-colors disabled:opacity-40 disabled:cursor-default min-w-[7rem] justify-center ${
        copied
          ? 'bg-green-600/20 text-green-400 border-green-500/50'
          : 'bg-gray-800 text-gray-300 border-gray-700 hover:text-white hover:bg-gray-700'
      }`}
      title={hasMonitors ? 'Copy shareable link to clipboard' : 'Add monitors to share'}
    >
      <span className="flex items-center gap-1.5 justify-center">
        {copied ? <IconCheckSimple className="w-3.5 h-3.5" /> : <IconShare className="w-3.5 h-3.5" />}
        {copied ? 'Copied!' : 'Share Layout'}
      </span>
    </button>
  )
}
