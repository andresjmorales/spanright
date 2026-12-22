import type { OutputResult } from './generateOutput'
import type { OutputFormat } from './types'
import { getMonitorDisplayName } from './utils'

export function canvasToBlob(canvas: HTMLCanvasElement, format: OutputFormat, jpegQuality: number): Promise<Blob | null> {
  return new Promise(resolve => {
    canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', format === 'jpeg' ? jpegQuality / 100 : undefined)
  })
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // Give the browser time to start reading a large file before the URL goes away
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

type NamedStrip = Pick<OutputResult['monitors'][number], 'monitor' | 'stripX' | 'stripY' | 'stripWidth' | 'stripHeight'>

/** File names (no extension) for per-monitor images, numbered left to right, then top to bottom. */
export function monitorFileNames<T extends NamedStrip>(strips: T[]): { strip: T; name: string }[] {
  return [...strips]
    .sort((a, b) => a.stripX - b.stripX || a.stripY - b.stripY)
    .map((strip, i) => {
      const label = getMonitorDisplayName(strip.monitor)
        .replace(/"/g, 'in')
        .replace(/[\\/:*?<>|\u0000-\u001f]+/g, '-')
        .replace(/\s+/g, ' ')
        .trim()
      return { strip, name: `${i + 1} - ${label} (${strip.stripWidth}x${strip.stripHeight})` }
    })
}

/** Zip with each monitor's part of the wallpaper as its own image; null when the browser can't encode one. */
export async function buildMonitorZip(output: OutputResult, format: OutputFormat, jpegQuality: number): Promise<Blob | null> {
  const files: Record<string, Uint8Array> = {}
  for (const { strip, name } of monitorFileNames(output.monitors)) {
    const crop = document.createElement('canvas')
    crop.width = strip.stripWidth
    crop.height = strip.stripHeight
    const ctx = crop.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(output.canvas, -strip.stripX, -strip.stripY)
    const blob = await canvasToBlob(crop, format, jpegQuality)
    if (!blob) return null
    files[`${name}.${format}`] = new Uint8Array(await blob.arrayBuffer())
  }
  const { zipSync } = await import('fflate')
  // PNG and JPEG are already compressed, so just store them
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' })
}
