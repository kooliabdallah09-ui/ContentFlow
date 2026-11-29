// Transition picker: every tile plays its effect between the two real shots,
// so you can see it before choosing.

import { useEffect, useRef } from 'react'
import { TRANSITIONS, drawTransition, type TransitionId } from '@/lib/editor/transitions'
import { c } from './ui'

const W = 108
const H = 150

/** A frame filled with the picture, or a flat stand-in until there is one. */
function still(source: string | null, fallback: string, onReady: () => void) {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')!
  g.fillStyle = fallback
  g.fillRect(0, 0, W, H)
  g.fillStyle = 'rgba(255,255,255,0.25)'
  g.beginPath()
  g.arc(W / 2, H * 0.42, W * 0.22, 0, Math.PI * 2)
  g.fill()
  g.fillRect(W * 0.2, H * 0.66, W * 0.6, H * 0.34)
  if (source) {
    const image = new Image()
    image.onload = () => {
      const k = Math.max(W / image.width, H / image.height)
      g.drawImage(image, (W - image.width * k) / 2, (H - image.height * k) / 2, image.width * k, image.height * k)
      onReady()
    }
    image.src = source
  }
  return canvas
}

export default function TransitionTiles({ current, from, to, onPick }: { current: TransitionId | null; from: string | null; to: string | null; onPick: (id: TransitionId) => void }) {
  const canvases = useRef(new Map<TransitionId, HTMLCanvasElement>())

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let dirty = true
    const a = still(from, '#5b3a2e', () => { dirty = true })
    const b = still(to, '#27434f', () => { dirty = true })
    const start = performance.now()
    let last = 0
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      // ~24 frames a second is plenty for tiles, and easy on phones.
      if (now - last < 41) return
      last = now
      // Hold the first shot, play the effect, hold the second, repeat.
      const phase = ((now - start) / 1900) % 1
      const p = reduced ? 0.5 : Math.max(0, Math.min(1, (phase - 0.22) / 0.46))
      if (reduced && !dirty) return
      dirty = false
      for (const [id, canvas] of canvases.current) {
        const g = canvas.getContext('2d')!
        if (id === 'none') g.drawImage(phase < 0.5 ? a : b, 0, 0)
        else drawTransition(g, id, a, b, p, W, H)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [from, to])

  return (
    <div className={c('grid trans-grid')}>
      {TRANSITIONS.map(t => (
        <button type="button" key={t.id} className={c('trans-tile', t.id === current && 'on')} aria-pressed={t.id === current} onClick={() => onPick(t.id)}>
          <canvas width={W} height={H} ref={el => { if (el) canvases.current.set(t.id, el); else canvases.current.delete(t.id) }} />
          {t.name}
        </button>
      ))}
    </div>
  )
}
