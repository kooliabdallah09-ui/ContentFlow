// Undo / redo for the video editor. Pure functions over a small value, so the
// rules can be tested without React.

export interface History<T> {
  entries: T[]
  index: number
  /** The last edit's group, used to fold a slider drag or typing into one step. */
  last: { key: string; at: number } | null
}

/** Edits with the same key closer together than this count as one step. */
const MERGE_MS = 1000
const MAX_STEPS = 200

export function createHistory<T>(initial: T): History<T> {
  return { entries: [initial], index: 0, last: null }
}

export function pushEdit<T>(h: History<T>, next: T, key?: string, now = Date.now()): History<T> {
  const merge = !!key
    && h.last?.key === key
    && now - h.last.at < MERGE_MS
    && h.index === h.entries.length - 1
    && h.index > 0
  const kept = h.entries.slice(0, merge ? h.index : h.index + 1)
  const entries = [...kept, next].slice(-MAX_STEPS)
  return { entries, index: entries.length - 1, last: key ? { key, at: now } : null }
}

export function undoEdit<T>(h: History<T>): History<T> {
  return h.index <= 0 ? h : { ...h, index: h.index - 1, last: null }
}

export function redoEdit<T>(h: History<T>): History<T> {
  return h.index >= h.entries.length - 1 ? h : { ...h, index: h.index + 1, last: null }
}

/** Applies a fact learned later (e.g. the video's length) to every step. */
export function patchEntries<T>(h: History<T>, patch: (entry: T) => T): History<T> {
  return { ...h, entries: h.entries.map(patch) }
}
