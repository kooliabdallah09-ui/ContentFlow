// Text laid over a video: titles, labels and subtitles. Never text that is part
// of what was filmed (packaging, a shop sign).
//
// The path: the Spy reads it off the original video -> Sicnorp rewrites it for
// the user's product in the ad plan -> it is saved with the finished ad -> the
// editor opens with it already placed. The video model never draws it, because
// AI video garbles words.

import { addText, totalDuration, type Project, type TextStyle } from './editor/model'

export const PLACES = ['top', 'upper', 'middle', 'lower', 'bottom'] as const
export const SIZES = ['small', 'medium', 'big'] as const
export const LOOKS = ['outline', 'highlight', 'label', 'clean'] as const satisfies readonly TextStyle[]
export type Place = typeof PLACES[number]
export type Size = typeof SIZES[number]

export interface OnScreenLine {
  text: string
  from: number // seconds
  to: number
  place: Place
  size: Size
  style: TextStyle
  color?: string // only for outline and clean; the other two have their own box
}

export interface OnScreenText {
  lines: OnScreenLine[]
  /** Set when the spoken words are shown as they are said. */
  subtitles: { place: Place; style: TextStyle } | null
}

// % down the frame. Kept clear of TikTok's and Instagram's own buttons.
const Y: Record<Place, number> = { top: 14, upper: 30, middle: 50, lower: 66, bottom: 77 }
const PX: Record<Size, number> = { small: 30, medium: 40, big: 54 }
const MAX_LINES = 8

const one = <T extends string>(v: unknown, list: readonly T[], otherwise: T): T =>
  (list as readonly unknown[]).includes(v) ? v as T : otherwise
const round = (n: number) => Math.round(n * 10) / 10

/** Keeps only clean, bounded values. Used on AI replies and on what browsers send. */
export function cleanOnScreen(raw: unknown, seconds: number | null): OnScreenText | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { lines?: unknown; subtitles?: unknown }
  const end = seconds && seconds > 0 ? seconds : 600
  const lines = (Array.isArray(r.lines) ? r.lines : []).flatMap((l): OnScreenLine[] => {
    if (!l || typeof l !== 'object') return []
    const v = l as Record<string, unknown>
    const text = typeof v.text === 'string' ? v.text.trim().slice(0, 160) : ''
    const from = round(Math.max(0, Number(v.from) || 0))
    const to = round(Math.min(end, Number(v.to) || end))
    if (!text || from >= end || to - from < 0.3) return []
    const style = one(v.style, LOOKS, 'outline')
    const boxed = style === 'highlight' || style === 'label'
    const color = !boxed && typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : undefined
    return [{ text, from, to, place: one(v.place, PLACES, 'upper'), size: one(v.size, SIZES, 'medium'), style, ...(color ? { color } : {}) }]
  }).slice(0, MAX_LINES)
  const s = r.subtitles && typeof r.subtitles === 'object' ? r.subtitles as Record<string, unknown> : null
  const subtitles = s ? { place: one(s.place, PLACES, 'bottom'), style: one(s.style, LOOKS, 'outline') } : null
  return lines.length || subtitles ? { lines, subtitles } : null
}

/** In words, for the person and for Sicnorp. */
export function describeOnScreen(o: OnScreenText, seconds?: number | null): string {
  const parts = o.lines.map(l => `“${l.text}” (${l.from <= 0.3 && seconds && l.to >= seconds - 0.5 ? 'the whole video' : `${l.from}–${l.to}s`}, ${l.place}, ${l.size}, ${l.style})`)
  if (o.subtitles) parts.push(`subtitles of what is said (${o.subtitles.place}, ${o.subtitles.style})`)
  return parts.join('; ')
}

export const subtitlePatch = (s: NonNullable<OnScreenText['subtitles']>) => ({ y: Y[s.place], style: s.style })

/** Places the lines on the editor's text track. `planned` is the length the ad was planned for. */
export function placeOnScreen(p: Project, o: OnScreenText, planned?: number | null): Project {
  const total = totalDuration(p)
  return o.lines.reduce((project, l) => {
    if (l.from >= total - 0.2) return project
    // A 5 s ad comes back a little over 5 s: text meant to stay stays to the end.
    const toEnd = l.to >= (planned ?? total) - 0.5
    const end = toEnd ? total : Math.min(l.to, total)
    return addText(project, l.from, {
      name: l.text, len: Math.max(0.3, end - l.from), style: l.style, color: l.color ?? null,
      size: PX[l.size], x: 50, y: Y[l.place], anim: l.from > 0 ? 'pop' : 'none',
    }).project
  }, p)
}
