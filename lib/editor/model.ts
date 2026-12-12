// The editor's project and every edit that changes it. Pure functions: each
// one returns a new project, so undo is just keeping the old ones.

import type { EndCardProps } from '@/lib/end-card'
import type { TransitionId } from './transitions'

export type Aspect = '9:16' | '1:1' | '16:9'
export type Track = 'text' | 'over' | 'video' | 'voice' | 'music'
export type LookId = 'none' | 'warm' | 'cool' | 'punch' | 'film' | 'mono' | 'vintage' | 'cinema'
export type TextStyle = 'outline' | 'highlight' | 'label' | 'clean'
export type TextAnim = 'none' | 'fade' | 'pop' | 'slide' | 'type'
export type Motion = 'none' | 'in' | 'out' | 'left' | 'right'

export interface MediaAsset {
  id: string
  kind: 'video' | 'image' | 'audio'
  name: string
  duration: number // 0 for images, and for audio not loaded yet
  width: number
  height: number
  /** Where it came from, when it isn't a file stored with the draft. */
  url?: string
}

export interface Clip {
  id: string
  mediaId: string
  name: string
  in: number // seconds into the source
  out: number
  speed: number
  volume: number // 0–200
  fit: 'fill' | 'fit'
  zoom: number // 100–300
  x: number // 0–100, which part stays in frame
  y: number
  rotate: number
  flip: boolean
  look: LookId
  brightness: number // 50–150, 100 = unchanged
  contrast: number
  saturation: number
  motion: Motion
  fadeIn: boolean
  fadeOut: boolean
  /** How this clip leads into the next one. */
  transition: TransitionId
  transitionLength: number
  transitionSound: boolean
  /** Set for a freeze frame: the source time that is held. */
  still?: number
}

export interface Overlay {
  id: string
  mediaId: string
  name: string
  start: number
  len: number
  in: number
  mode: 'corner' | 'full' | 'free'
  x: number // 0–100, centre, used in free mode
  y: number
  scale: number // 5–100, % of frame width, free mode
  opacity: number // 0–100
}

export interface TextItem {
  id: string
  name: string // the words
  start: number
  len: number
  style: TextStyle
  color: string | null
  size: number // px on a 1080-wide frame / 2
  x: number
  y: number
  anim: TextAnim
}

export interface AudioItem {
  id: string
  mediaId: string
  name: string
  start: number
  len: number
  in: number
  speed: number
  volume: number
  fadeIn: boolean
  fadeOut: boolean
  loop: boolean
  duck: boolean // lower while someone talks
}

export interface Project {
  name: string
  aspect: Aspect
  media: Record<string, MediaAsset>
  video: Clip[]
  over: Overlay[]
  text: TextItem[]
  voice: AudioItem[]
  music: AudioItem[]
  muted: Partial<Record<Track, boolean>>
  outro: { enabled: boolean; productId: string | null; showLogo: boolean; logoUrl: string | null; props: EndCardProps } | null
}

export type AnyItem = Clip | Overlay | TextItem | AudioItem

export const TRACKS: Track[] = ['text', 'over', 'video', 'voice', 'music']
export const MIN_LENGTH = 0.2
export const STILL_MAX = 600

// Mixkit, free for commercial use with no attribution (Mixkit Stock Music
// Free License). Served with CORS, so the browser can mix them.
export const MUSIC_LIBRARY = [
  { id: 'lib-lofi', name: 'Chill Lo-fi', url: 'https://assets.mixkit.co/music/763/763.mp3' },
  { id: 'lib-pop', name: 'Upbeat Pop', url: 'https://assets.mixkit.co/music/5/5.mp3' },
  { id: 'lib-motivation', name: 'Motivational', url: 'https://assets.mixkit.co/music/1012/1012.mp3' },
  { id: 'lib-ambient', name: 'Ambient Drift', url: 'https://assets.mixkit.co/music/127/127.mp3' },
  { id: 'lib-cinematic', name: 'Cinematic Rise', url: 'https://assets.mixkit.co/music/562/562.mp3' },
  { id: 'lib-vlog', name: 'Vlog Beat', url: 'https://assets.mixkit.co/music/738/738.mp3' },
]

export const newId = () => Math.random().toString(36).slice(2, 10)

export function emptyProject(aspect: Aspect = '9:16'): Project {
  return { name: 'Untitled edit', aspect, media: {}, video: [], over: [], text: [], voice: [], music: [], muted: {}, outro: null }
}

export function makeClip(asset: MediaAsset, extra: Partial<Clip> = {}): Clip {
  return {
    id: newId(), mediaId: asset.id, name: asset.name,
    in: 0, out: asset.kind === 'image' ? 3 : Math.max(MIN_LENGTH, asset.duration),
    speed: 1, volume: 100, fit: 'fill', zoom: 100, x: 50, y: 50, rotate: 0, flip: false,
    look: 'none', brightness: 100, contrast: 100, saturation: 100, motion: 'none',
    fadeIn: false, fadeOut: false, transition: 'none', transitionLength: 0.5, transitionSound: true,
    ...extra,
  }
}

/* ── Time ───────────────────────────────────────────────────────────── */

export const clipDuration = (c: Clip) => (c.out - c.in) / c.speed

export function spans(p: Project) {
  let at = 0
  return p.video.map((clip, index) => {
    const span = { clip, index, start: at, len: clipDuration(clip) }
    at += span.len
    return span
  })
}

export const totalDuration = (p: Project) => p.video.reduce((sum, c) => sum + clipDuration(c), 0)

export function spanAt(p: Project, t: number) {
  const list = spans(p)
  return list.find(s => t >= s.start && t < s.start + s.len) ?? list[list.length - 1]
}

/** Where in its source a clip is at timeline time t (may be asked slightly outside the clip). */
export function sourceTime(clip: Clip, spanStart: number, t: number, mediaDuration: number) {
  if (clip.still !== undefined) return clip.still
  const time = clip.in + (t - spanStart) * clip.speed
  const end = mediaDuration > 0 ? mediaDuration - 0.04 : clip.out
  return Math.max(0, Math.min(end, time))
}

export interface TransitionWindow {
  from: number // index of the outgoing clip
  cut: number
  start: number
  end: number
}

/** The stretch around each cut where both clips are on screen. */
export function transitionWindows(p: Project): TransitionWindow[] {
  const list = spans(p)
  return list.slice(0, -1).flatMap((s, i) => {
    if (s.clip.transition === 'none') return []
    // Never longer than either neighbour, so two windows can't overlap.
    const length = Math.min(s.clip.transitionLength, s.len, list[i + 1].len)
    const cut = s.start + s.len
    return [{ from: i, cut, start: cut - length / 2, end: cut + length / 2 }]
  })
}

/* ── Finding ────────────────────────────────────────────────────────── */

export function findItem(p: Project, id: string | null) {
  if (!id) return null
  for (const track of TRACKS) {
    const index = p[track].findIndex(o => o.id === id)
    if (index >= 0) return { track, index, item: p[track][index] as AnyItem }
  }
  return null
}

/** Which row each item is drawn in, so items on screen together don't hide each other. */
export function stackRows(items: Array<{ start: number; len: number }>): { rows: number[]; count: number } {
  const ends: number[] = []
  const rows: number[] = []
  // Longest-lasting first among equals keeps a title above the subtitles under it.
  const order = items.map((_, i) => i).sort((a, b) => items[a].start - items[b].start || items[b].len - items[a].len)
  for (const i of order) {
    const { start, len } = items[i]
    let row = ends.findIndex(end => end <= start + 0.02)
    if (row < 0) row = ends.length
    ends[row] = start + len
    rows[i] = row
  }
  return { rows, count: Math.max(1, ends.length) }
}

export function itemRange(p: Project, id: string) {
  const found = findItem(p, id)
  if (!found) return null
  if (found.track === 'video') {
    const s = spans(p)[found.index]
    return { start: s.start, len: s.len }
  }
  const item = found.item as TextItem
  return { start: item.start, len: item.len }
}

const insideRange = (r: { start: number; len: number }, t: number) =>
  t > r.start + MIN_LENGTH / 2 && t < r.start + r.len - MIN_LENGTH / 2

/** The item an edit at time t should act on: the selection if t is in it, else the clip there. */
export function targetAt(p: Project, selected: string | null, t: number): string | null {
  if (selected) {
    const r = itemRange(p, selected)
    if (r && insideRange(r, t)) return selected
  }
  const s = spanAt(p, t)
  return s && insideRange(s, t) ? s.clip.id : null
}

/* ── Edits ──────────────────────────────────────────────────────────── */

function replaceTrack<K extends Track>(p: Project, track: K, list: Project[K]): Project {
  return { ...p, [track]: list }
}

export function updateItem(p: Project, id: string, patch: Partial<Clip & Overlay & TextItem & AudioItem>): Project {
  const found = findItem(p, id)
  if (!found) return p
  const list = (p[found.track] as AnyItem[]).map(o => (o.id === id ? { ...o, ...patch } : o))
  return replaceTrack(p, found.track, list as Project[Track])
}

export function splitAt(p: Project, id: string, t: number): { project: Project; selected: string } | null {
  const found = findItem(p, id)
  const range = itemRange(p, id)
  if (!found || !range || !insideRange(range, t)) return null
  const offset = t - range.start
  const second = { ...found.item, id: newId() } as AnyItem & Partial<Clip & AudioItem>
  let first = found.item as AnyItem & Partial<Clip & AudioItem>

  if (found.track === 'video') {
    const clip = found.item as Clip
    if (clip.still !== undefined) {
      first = { ...clip, out: clip.in + offset, transition: 'none' }
      second.in = clip.in + offset
    } else {
      const at = clip.in + offset * clip.speed
      first = { ...clip, out: at, transition: 'none', fadeOut: false }
      second.in = at
      second.fadeIn = false
    }
  } else {
    const item = found.item as Overlay & AudioItem
    first = { ...item, len: offset }
    const s = second as unknown as Overlay & AudioItem
    s.start = t
    s.len = item.len - offset
    if ('in' in item) s.in = item.in + offset * (item.speed ?? 1)
  }

  const list = [...(p[found.track] as AnyItem[])]
  list.splice(found.index, 1, first, second)
  return { project: replaceTrack(p, found.track, list as Project[Track]), selected: second.id }
}

/** Cuts away everything in the item before (or after) time t. */
export function trimAt(p: Project, id: string, t: number, side: 'before' | 'after'): Project | null {
  const split = splitAt(p, id, t)
  if (!split) return null
  const found = findItem(split.project, split.selected)!
  const dropId = side === 'before' ? id : split.selected
  const keepId = side === 'before' ? split.selected : id
  const original = findItem(p, id)!.item as Clip
  let next = removeItem(split.project, dropId)
  // The surviving half keeps the edge settings the original had on that side.
  if (found.track === 'video') {
    next = updateItem(next, keepId, side === 'before' ? { fadeIn: false } : { transition: original.transition, fadeOut: false })
  }
  return next
}

export function removeItem(p: Project, id: string): Project {
  const found = findItem(p, id)
  if (!found) return p
  return replaceTrack(p, found.track, (p[found.track] as AnyItem[]).filter(o => o.id !== id) as Project[Track])
}

export function duplicateItem(p: Project, id: string): { project: Project; selected: string } | null {
  const found = findItem(p, id)
  if (!found) return null
  const copy = { ...found.item, id: newId() } as AnyItem & { start?: number; len?: number }
  if (found.track !== 'video') copy.start = (copy.start ?? 0) + (copy.len ?? 0)
  const list = [...(p[found.track] as AnyItem[])]
  list.splice(found.index + 1, 0, copy)
  return { project: replaceTrack(p, found.track, list as Project[Track]), selected: copy.id }
}

/** Inserts a held frame at time t, splitting the clip there. */
export function freezeAt(p: Project, t: number, seconds = 2): { project: Project; selected: string } | null {
  const s = spanAt(p, t)
  if (!s) return null
  const offset = Math.max(0, Math.min(s.len, t - s.start))
  const at = s.clip.still ?? s.clip.in + offset * s.clip.speed
  const still: Clip = { ...s.clip, id: newId(), name: 'Freeze frame', still: at, in: 0, out: seconds, speed: 1, volume: 0, transition: 'none', fadeIn: false, fadeOut: false, motion: 'none' }
  const split = splitAt(p, s.clip.id, t)
  const base = split?.project ?? p
  // Between the halves when it split, otherwise before or after the clip.
  const index = split || offset > s.len / 2 ? s.index + 1 : s.index
  const video = [...base.video]
  video.splice(index, 0, still)
  return { project: { ...base, video }, selected: still.id }
}

export function addMedia(p: Project, asset: MediaAsset): Project {
  return { ...p, media: { ...p.media, [asset.id]: asset } }
}

export function appendClip(p: Project, asset: MediaAsset, extra: Partial<Clip> = {}) {
  const clip = makeClip(asset, extra)
  return { project: { ...addMedia(p, asset), video: [...p.video, clip] }, selected: clip.id }
}

export function addOverlay(p: Project, asset: MediaAsset, start: number) {
  const length = asset.kind === 'image' ? 3 : Math.min(3, asset.duration || 3)
  const item: Overlay = { id: newId(), mediaId: asset.id, name: asset.name, start, len: length, in: 0, mode: 'corner', x: 72, y: 22, scale: 36, opacity: 100 }
  return { project: { ...addMedia(p, asset), over: [...p.over, item] }, selected: item.id }
}

export function addText(p: Project, start: number, patch: Partial<TextItem> = {}) {
  const item: TextItem = { id: newId(), name: 'Your text', start, len: 2, style: 'highlight', color: null, size: 44, x: 50, y: 70, anim: 'pop', ...patch }
  return { project: { ...p, text: [...p.text, item] }, selected: item.id }
}

export function addAudio(p: Project, track: 'voice' | 'music', asset: MediaAsset, patch: Partial<AudioItem> = {}) {
  const item: AudioItem = {
    id: newId(), mediaId: asset.id, name: asset.name, start: 0, len: asset.duration || 10, in: 0, speed: 1,
    volume: track === 'music' ? 25 : 100, fadeIn: false, fadeOut: track === 'music', loop: track === 'music', duck: track === 'music', ...patch,
  }
  return { project: { ...addMedia(p, asset), [track]: [...p[track], item] } as Project, selected: item.id }
}

/** Moves a clip's sound to the voice track so it can be trimmed or moved by itself. */
export function detachSound(p: Project, id: string): { project: Project; selected: string } | null {
  const s = spans(p).find(x => x.clip.id === id)
  if (!s || !s.clip.volume || s.clip.still !== undefined || p.media[s.clip.mediaId]?.kind !== 'video') return null
  const item: AudioItem = {
    id: newId(), mediaId: s.clip.mediaId, name: `${s.clip.name} sound`, start: s.start, len: s.len, in: s.clip.in,
    speed: s.clip.speed, volume: s.clip.volume, fadeIn: false, fadeOut: false, loop: false, duck: false,
  }
  const next = updateItem(p, id, { volume: 0 })
  return { project: { ...next, voice: [...next.voice, item] }, selected: item.id }
}

export function moveClip(p: Project, id: string, to: number): Project {
  const from = p.video.findIndex(c => c.id === id)
  if (from < 0 || from === to) return p
  const video = [...p.video]
  const [clip] = video.splice(from, 1)
  video.splice(to, 0, clip)
  return { ...p, video }
}

/** Drag a video clip's edge by `delta` seconds of timeline. */
export function trimClipEdge(clip: Clip, edge: 'left' | 'right', delta: number, mediaDuration: number): Partial<Clip> {
  const isStill = clip.still !== undefined || mediaDuration <= 0
  const max = isStill ? STILL_MAX : mediaDuration
  const min = MIN_LENGTH * clip.speed
  if (edge === 'left') {
    if (isStill) return { out: Math.max(min, Math.min(max, clip.out - delta * clip.speed)) }
    return { in: Math.max(0, Math.min(clip.out - min, clip.in + delta * clip.speed)) }
  }
  return { out: Math.max(clip.in + min, Math.min(max, clip.out + delta * clip.speed)) }
}

/** Drag an overlay, text or sound edge by `delta` seconds. */
export function trimItemEdge(item: { start: number; len: number; in?: number; speed?: number; loop?: boolean }, edge: 'left' | 'right', delta: number, sourceLength: number) {
  const speed = item.speed ?? 1
  if (edge === 'left') {
    // Can't start before the timeline, or before the source itself begins.
    const earliest = item.in !== undefined && !item.loop ? Math.max(0, item.start - item.in / speed) : 0
    const start = Math.max(earliest, Math.min(item.start + item.len - MIN_LENGTH, item.start + delta))
    const shift = start - item.start
    return { start, len: item.len - shift, ...(item.in !== undefined && !item.loop ? { in: Math.max(0, item.in + shift * speed) } : {}) }
  }
  const longest = sourceLength > 0 && !item.loop ? (sourceLength - (item.in ?? 0)) / speed : STILL_MAX
  return { len: Math.max(MIN_LENGTH, Math.min(longest, item.len + delta)) }
}
