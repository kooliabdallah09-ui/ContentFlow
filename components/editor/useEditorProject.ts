// The project being edited: undo history, live drags, the files it uses, and
// autosave to this browser.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createHistory, patchEntries, pushEdit, redoEdit, undoEdit, type History } from '@/lib/edit-history'
import { addMedia, appendClip, emptyProject, type Aspect, type MediaAsset, type Project } from '@/lib/editor/model'
import { loadMedia, readAsset, type LoadedMedia } from '@/lib/editor/media'
import { deleteDraft, loadDraft, saveDraft } from '@/lib/editor/storage'
import { loadVideoBlob } from '@/lib/video-source'
import { getSupabase } from '@/lib/auth'
import { placeOnScreen, type OnScreenText } from '@/lib/on-screen-text'
import { loadOnScreen } from './services'

export type SaveState = 'saved' | 'saving' | 'failed'

const hasContent = (p: Project) => p.video.length + p.text.length + p.over.length + p.voice.length + p.music.length > 0

export function useEditorProject(videoUrl: string, aspect: Aspect, adId: string, notify: (message: string) => void) {
  const [history, setHistory] = useState<History<Project>>(() => createHistory(emptyProject(aspect)))
  const [live, setLive] = useState<Project | null>(null)
  const [ready, setReady] = useState(false)
  const [version, setVersion] = useState(0)
  // The ad was planned with subtitles and this is the first time it's opened.
  const [subtitles, setSubtitles] = useState<OnScreenText['subtitles']>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const project = live ?? history.entries[history.index]

  const historyRef = useRef(history)
  const projectRef = useRef(project)
  const files = useRef(new Map<string, LoadedMedia>())
  const fetching = useRef(new Set<string>())
  const draftKey = useRef<string | null>(null)
  const notifyRef = useRef(notify)
  useEffect(() => { notifyRef.current = notify }, [notify])

  const commitHistory = useCallback((next: History<Project>) => {
    historyRef.current = next
    projectRef.current = next.entries[next.index]
    setHistory(next)
    setLive(null)
  }, [])

  /** An undoable change. `key` folds a slider drag or typing into one step. */
  const edit = useCallback((change: (p: Project) => Project, key?: string) => {
    const current = projectRef.current
    const next = change(current)
    if (next !== current) commitHistory(pushEdit(historyRef.current, next, key))
  }, [commitHistory])

  /** A drag in progress: shown at once, recorded only on commit(). */
  const preview = useCallback((next: Project) => {
    projectRef.current = next
    setLive(next)
  }, [])

  const commit = useCallback(() => {
    const h = historyRef.current
    if (projectRef.current !== h.entries[h.index]) commitHistory(pushEdit(h, projectRef.current))
    else setLive(null)
  }, [commitHistory])

  const undo = useCallback(() => commitHistory(undoEdit(historyRef.current)), [commitHistory])
  const redo = useCallback(() => commitHistory(redoEdit(historyRef.current)), [commitHistory])

  const media = useCallback((id: string) => files.current.get(id), [])
  const refresh = useCallback(() => setVersion(v => v + 1), [])

  /** Registers a file the project can use. */
  const keep = useCallback((asset: MediaAsset, blob: Blob, url: string) => {
    files.current.set(asset.id, loadMedia(asset, blob, url, refresh))
    refresh()
  }, [refresh])

  /* ── Opening: a saved draft, else the video from the link ── */
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const session = await getSupabase()?.auth.getSession().catch(() => null)
      const key = `${session?.data.session?.user.id ?? 'local'}|${videoUrl || 'blank'}`
      let start = emptyProject(aspect)
      try {
        const saved = await loadDraft(key).catch(() => null)
        if (saved) {
          start = saved.draft.project
          for (const asset of Object.values(start.media)) {
            const blob = saved.files[asset.id]
            if (blob && !files.current.has(asset.id)) keep(asset, blob, URL.createObjectURL(blob))
          }
        } else if (videoUrl) {
          const blob = await loadVideoBlob(videoUrl)
          const { asset, url } = await readAsset(blob, 'Your video')
          if (cancelled) return
          keep(asset, blob, url)
          start = { ...appendClip(start, asset).project, name: 'Video edit' }
          if (adId) {
            const plan = await loadOnScreen(adId).catch(err => {
              console.warn('[editor] on-screen text', err)
              notifyRef.current('The planned on-screen text couldn’t be loaded')
              return null
            })
            if (plan) {
              start = placeOnScreen(start, plan.text, plan.planned)
              if (!cancelled) setSubtitles(plan.text.subtitles)
            }
          }
        }
      } catch (err) {
        console.warn('[editor] could not open', err)
        if (!cancelled) notifyRef.current(err instanceof Error ? err.message : 'That video couldn’t be opened')
      }
      if (cancelled) return
      draftKey.current = key
      commitHistory(createHistory(start))
      setReady(true)
    })()
    return () => { cancelled = true }
  }, [videoUrl, aspect, adId, keep, commitHistory])

  /* ── Files known only by their web address (library music) ── */
  useEffect(() => {
    for (const asset of Object.values(project.media)) {
      if (!asset.url || files.current.has(asset.id) || fetching.current.has(asset.id)) continue
      fetching.current.add(asset.id)
      ;(async () => {
        try {
          const blob = await loadVideoBlob(asset.url!)
          const read = await readAsset(blob, asset.name, asset.id)
          const full: MediaAsset = { ...read.asset, name: asset.name, url: asset.url }
          keep(full, blob, read.url)
          // Learned its length: tell every undo step.
          const measured = (p: Project) => (p.media[full.id] ? addMedia(p, full) : p)
          historyRef.current = patchEntries(historyRef.current, measured)
          projectRef.current = measured(projectRef.current)
          setHistory(historyRef.current)
        } catch (err) {
          console.warn('[editor] could not load', asset.name, err)
          notifyRef.current(`“${asset.name}” couldn’t be loaded`)
        } finally {
          fetching.current.delete(asset.id)
        }
      })()
    }
  }, [project.media, keep])

  /* ── Autosave ── */
  const saved = history.entries[history.index]
  useEffect(() => {
    const key = draftKey.current
    if (!ready || !key || history.entries.length < 2) return
    setSaveState('saving')
    const timer = setTimeout(() => {
      const work = hasContent(saved) ? saveDraft(key, saved, id => files.current.get(id)?.blob) : deleteDraft(key)
      work.then(() => setSaveState('saved')).catch(err => { console.warn('[editor] autosave failed', err); setSaveState('failed') })
    }, 900)
    return () => clearTimeout(timer)
  }, [saved, ready, history.entries.length])

  // Free the object URLs when the editor closes.
  useEffect(() => {
    const map = files.current
    return () => { for (const m of map.values()) URL.revokeObjectURL(m.url) }
  }, [])

  const reset = useCallback(() => edit(p => emptyProject(p.aspect)), [edit])

  return {
    project, projectRef, ready, subtitles, version, saveState, media, keep,
    edit, preview, commit, undo, redo, reset,
    canUndo: history.index > 0, canRedo: history.index < history.entries.length - 1,
  }
}
