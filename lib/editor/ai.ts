// "Ask for an edit": what the model is told about the project, and how its
// reply is applied. Only listed fields can change, within limits, so a reply
// can't wipe files or invent values.

import { LOOKS } from './compose'
import {
  MIN_LENGTH, MUSIC_LIBRARY, addAudio, clipDuration, newId, spans, totalDuration,
  type Clip, type LookId, type Project, type TextItem,
} from './model'
import { TRANSITIONS, type TransitionId } from './transitions'

const MOTIONS = ['none', 'in', 'out', 'left', 'right'] as const
const STYLES = ['outline', 'highlight', 'label', 'clean'] as const
const ANIMS = ['none', 'fade', 'pop', 'slide', 'type'] as const

export function summarize(p: Project) {
  const round = (v: number) => Math.round(v * 100) / 100
  return {
    aspect: p.aspect,
    duration: round(totalDuration(p)),
    clips: spans(p).map(({ clip: c, start, len }) => ({
      id: c.id, name: c.name, start: round(start), length: round(len), speed: c.speed, volume: c.volume,
      look: c.look, motion: c.motion, fadeIn: c.fadeIn, fadeOut: c.fadeOut, transition: c.transition,
    })),
    texts: p.text.map(t => ({ id: t.id, text: t.name, start: round(t.start), length: round(t.len), style: t.style, size: t.size, y: t.y, anim: t.anim })),
    music: p.music[0] ? { name: p.music[0].name, volume: p.music[0].volume } : null,
  }
}

export function aiOptions() {
  return {
    looks: Object.keys(LOOKS),
    transitions: TRANSITIONS.map(t => `${t.id} (${t.name})`),
    motions: [...MOTIONS],
    textStyles: [...STYLES],
    textAnimations: [...ANIMS],
    music: MUSIC_LIBRARY.map(m => m.name),
  }
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v)

export function applyAiPlan(project: Project, plan: unknown): Project {
  if (!isObject(plan)) return project
  let next = project
  const transitionIds = TRANSITIONS.map(t => t.id)

  if (oneOf(plan.aspect, ['9:16', '1:1', '16:9'] as const)) next = { ...next, aspect: plan.aspect }

  if (Array.isArray(plan.removeClips)) {
    const remove = new Set(plan.removeClips)
    const kept = next.video.filter(c => !remove.has(c.id))
    if (kept.length) next = { ...next, video: kept }
  }

  if (Array.isArray(plan.clips)) {
    const changes = new Map(plan.clips.filter(isObject).map(c => [c.id, c]))
    next = {
      ...next,
      video: next.video.map(clip => {
        const c = changes.get(clip.id)
        if (!c) return clip
        const out: Clip = { ...clip }
        if (isNumber(c.speed) && clip.still === undefined) out.speed = clamp(c.speed, 0.25, 4)
        if (isNumber(c.volume)) out.volume = clamp(c.volume, 0, 200)
        if (oneOf(c.look, Object.keys(LOOKS) as LookId[])) out.look = c.look
        if (oneOf(c.motion, MOTIONS)) out.motion = c.motion
        if (typeof c.fadeIn === 'boolean') out.fadeIn = c.fadeIn
        if (typeof c.fadeOut === 'boolean') out.fadeOut = c.fadeOut
        if (oneOf(c.transition, transitionIds as TransitionId[])) out.transition = c.transition
        // Seconds to cut off either end, measured on the timeline the model was shown.
        const shortest = MIN_LENGTH * out.speed
        if (isNumber(c.cutStart) && c.cutStart > 0) out.in = Math.min(out.out - shortest, out.in + c.cutStart * clip.speed)
        if (isNumber(c.cutEnd) && c.cutEnd > 0) out.out = Math.max(out.in + shortest, out.out - c.cutEnd * clip.speed)
        return clipDuration(out) > 0 ? out : clip
      }),
    }
  }

  if (Array.isArray(plan.texts)) {
    const before = new Map(next.text.map(t => [t.id, t]))
    const duration = totalDuration(next)
    next = {
      ...next,
      text: plan.texts.filter(isObject).flatMap((t): TextItem[] => {
        const old = typeof t.id === 'string' ? before.get(t.id) : undefined
        const words = typeof t.text === 'string' ? t.text.slice(0, 300) : old?.name
        const start = isNumber(t.start) ? t.start : old?.start
        const len = isNumber(t.length) ? t.length : old?.len
        if (!words || start === undefined || len === undefined) return []
        return [{
          id: old?.id ?? newId(), name: words, start: clamp(start, 0, Math.max(0, duration - MIN_LENGTH)), len: clamp(len, MIN_LENGTH, 600),
          style: oneOf(t.style, STYLES) ? t.style : old?.style ?? 'highlight',
          color: old?.color ?? null,
          size: isNumber(t.size) ? clamp(t.size, 24, 90) : old?.size ?? 44,
          x: old?.x ?? 50,
          y: isNumber(t.y) ? clamp(t.y, 5, 95) : old?.y ?? 75,
          anim: oneOf(t.anim, ANIMS) ? t.anim : old?.anim ?? 'pop',
        }]
      }),
    }
  }

  if (plan.music === null) next = { ...next, music: [] }
  else if (isObject(plan.music)) {
    const name = plan.music.name
    const track = MUSIC_LIBRARY.find(m => m.name === name)
    const volume = isNumber(plan.music.volume) ? clamp(plan.music.volume, 0, 200) : undefined
    const current = next.music[0]
    if (track && current?.mediaId !== track.id) {
      next = addAudio({ ...next, music: [] }, 'music', next.media[track.id] ?? { ...track, kind: 'audio', duration: 0, width: 0, height: 0 }, {
        len: totalDuration(next), ...(volume !== undefined ? { volume } : {}),
      }).project
    } else if (current && volume !== undefined) {
      next = { ...next, music: next.music.map((m, i) => (i === 0 ? { ...m, volume } : m)) }
    }
  }

  return next
}
