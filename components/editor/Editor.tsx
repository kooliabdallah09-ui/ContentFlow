'use client'
import { ImalayaMark } from '@/components/ImalayaMark'

// The video editor: puts the panels, preview and timeline together and holds
// every action that changes the project.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import {
  Blend, Check, ChevronDown, ChevronLeft, Copy, Crop, Download, Gauge, Keyboard, Layers, Maximize, Moon, Palette, Pause, Pencil, Play,
  Ratio, Redo2, Scissors, SkipBack, SkipForward, SlidersHorizontal, Snowflake, Sun, Trash2, Type, Undo2, Upload, Volume2,
} from 'lucide-react'
import {
  MUSIC_LIBRARY, addAudio, addOverlay, addText, appendClip, addMedia, detachSound, duplicateItem, findItem, freezeAt, itemRange,
  removeItem, spanAt, spans, splitAt, targetAt, totalDuration, trimAt, updateItem,
  type Aspect, type Clip, type MediaAsset, type Project, type TextItem, type TextStyle, type Track,
} from '@/lib/editor/model'
import { EditorPlayer } from '@/lib/editor/player'
import { frameSize } from '@/lib/editor/compose'
import { kindOf, readAsset } from '@/lib/editor/media'
import { applyAiPlan } from '@/lib/editor/ai'
import { subtitlePatch } from '@/lib/on-screen-text'
import type { TransitionId } from '@/lib/editor/transitions'
import type { EndCardProps } from '@/lib/end-card'
import { ctaDefault, displayWebsite } from '@/lib/end-card'
import Timeline, { MAX_ZOOM, MIN_ZOOM, type TimelineHandle } from './Timeline'
import Library, { TOOLS, type Tool, type TransitionTarget } from './Library'
import Inspector, { Shortcuts, type Patch } from './Inspector'
import TransitionTiles from './TransitionTiles'
import ExportDialog from './ExportDialog'
import { useEditorProject } from './useEditorProject'
import { askForEdit, captionProject, loadOutroDefaults, measureAspect, saveToDrive, saveToLibrary, type OutroProduct } from './services'
import { Icon, IconButton, Slider, Switch, c, clock, type IconType } from './ui'
import './editor.css'

const NARROW = '(max-width:719px), (max-height:520px) and (orientation:landscape) and (max-width:960px)'
const TABLET = '(max-width:1079px)'
const RATIO_NOTES: Array<[Aspect, string]> = [['9:16', 'Reels, TikTok, Shorts'], ['1:1', 'Feed square'], ['16:9', 'YouTube']]

function useMedia(query: string) {
  return useSyncExternalStore(
    onChange => { const m = matchMedia(query); m.addEventListener('change', onChange); return () => m.removeEventListener('change', onChange) },
    () => matchMedia(query).matches,
    () => false,
  )
}

/** True when a key press belongs to a field the user is typing in. */
function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return !['range', 'checkbox', 'color', 'radio', 'button'].includes(target.type)
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable
}

type Action = 'split' | 'cutBefore' | 'cutAfter' | 'duplicate' | 'freeze' | 'delete'

export default function Editor({ videoUrl = '', aspect = '9:16', adId = '' }: { videoUrl?: string; aspect?: Aspect; adId?: string }) {
  const router = useRouter()
  const [message, setMessage] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const toast = useCallback((text: string) => {
    setMessage(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setMessage(null), 2600)
  }, [])

  const editor = useEditorProject(videoUrl, aspect, adId, toast)
  const { project, projectRef, media, edit, preview, commit } = editor
  const narrow = useMedia(NARROW)
  const tablet = useMedia(TABLET)

  const [selected, setSelected] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('media')
  const [tab, setTab] = useState('edit')
  const [sheet, setSheet] = useState<'library' | 'inspector' | null>(null)
  const [playing, setPlaying] = useState(false)
  const [zoomChoice, setZoom] = useState<number | null>(null)
  const zoom = zoomChoice ?? (narrow ? 56 : 72)
  const [snap, setSnap] = useState(true)
  const [safeAreas, setSafeAreas] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (typeof localStorage !== 'undefined' && localStorage.getItem('ve-theme') === 'light' ? 'light' : 'dark'))
  const [menu, setMenu] = useState<{ kind: 'ratios' | 'keys'; top: number; right: number } | null>(null)
  const [exporting, setExporting] = useState<{ thumbnail: string | null } | null>(null)
  const [importing, setImporting] = useState(0)
  const [captions, setCaptions] = useState<string | null>(null)
  const [captionError, setCaptionError] = useState<string | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [outroProducts, setOutroProducts] = useState<OutroProduct[]>([])
  const [dropping, setDropping] = useState(false)
  // The clip at the playhead, for the transition panel (changes only at cuts).
  const [clipAtTime, setClipAtTime] = useState(0)

  const canvas = useRef<HTMLCanvasElement>(null)
  const viewer = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLElement>(null)
  const nowLabel = useRef<HTMLElement>(null)
  const timeline = useRef<TimelineHandle>(null)
  const player = useRef<EditorPlayer | null>(null)
  const selectedRef = useRef(selected)

  const total = totalDuration(project)
  const time = useCallback(() => player.current?.t ?? 0, [])
  const seek = useCallback((t: number) => player.current?.seek(t), [])
  const pause = useCallback(() => player.current?.pause(), [])
  const play = useCallback(() => { const p = player.current; if (p) { if (p.playing) p.pause(); else p.play() } }, [])

  /* ── Player ── */
  useEffect(() => {
    if (!canvas.current) return
    const instance = new EditorPlayer(canvas.current, {
      project: () => projectRef.current,
      media,
      selected: () => selectedRef.current,
      onTime: (t, isPlaying) => {
        timeline.current?.showTime(t, isPlaying)
        if (nowLabel.current) nowLabel.current.textContent = clock(t)
        setPlaying(isPlaying)
        setClipAtTime(spanAt(projectRef.current, t)?.index ?? 0)
      },
    })
    player.current = instance
    return () => { instance.dispose(); player.current = null }
  }, [media, projectRef, editor.ready])

  useEffect(() => {
    selectedRef.current = selected
    if (player.current) { player.current.safeAreas = safeAreas; player.current.update() }
  }, [project, selected, safeAreas, editor.version, narrow])

  // Text must be drawn with the app font once it has arrived.
  useEffect(() => { void document.fonts?.ready.then(() => player.current?.draw()) }, [])

  /* ── Preview size ── */
  useEffect(() => {
    const box = viewer.current
    if (!box) return
    const fit = () => {
      const style = getComputedStyle(box)
      const [w, h] = frameSize(project.aspect, 540)
      const k = Math.max(0, Math.min((box.clientWidth - parseFloat(style.paddingLeft) * 2) / w, (box.clientHeight - parseFloat(style.paddingTop) * 2) / h))
      if (canvas.current) { canvas.current.style.width = `${w * k}px`; canvas.current.style.height = `${h * k}px` }
    }
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    fit()
    return () => observer.disconnect()
  }, [project.aspect, editor.ready])

  // The editor covers the app; keep the page behind it still.
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = before }
  }, [])

  /* ── Selection and panels ── */
  const select = useCallback((id: string | null) => {
    if (id === selectedRef.current) return
    selectedRef.current = id
    setSelected(id)
    setTab(narrow ? '' : 'edit')
    setSheet(null)
  }, [narrow])

  const openTool = (next: Tool) => {
    const same = sheet === 'library' && tool === next
    setTool(next)
    if (tablet || narrow) setSheet(same ? null : 'library')
  }
  const openSection = (name: string) => {
    const same = sheet === 'inspector' && tab === name
    setTab(name)
    setSheet(same ? null : 'inspector')
  }
  const closeAfterAdding = () => { if (tablet || narrow) setSheet(null) }

  /* ── Timeline edits ── */
  const act = useCallback((action: Action) => {
    const p = projectRef.current
    const t = player.current?.t ?? 0
    const current = selectedRef.current
    const apply = (next: Project, id?: string | null) => { edit(() => next); if (id !== undefined) select(id) }
    player.current?.pause()

    if (action === 'freeze') {
      const result = freezeAt(p, t)
      if (!result) return toast('Add a clip first')
      apply(result.project, result.selected)
      return toast('Added a 2 second still')
    }
    if (action === 'delete') {
      if (!findItem(p, current)) return toast('Select something to delete')
      apply(removeItem(p, current!), null)
      return setSheet(null)
    }
    if (action === 'duplicate') {
      const id = findItem(p, current) ? current! : spanAt(p, t)?.clip.id
      const result = id ? duplicateItem(p, id) : null
      if (!result) return toast('Select something to duplicate')
      return apply(result.project, result.selected)
    }
    const id = targetAt(p, current, t)
    if (!id) return toast('Move the playhead inside a clip')
    if (action === 'split') {
      const result = splitAt(p, id, t)
      if (result) apply(result.project, result.selected)
      return
    }
    const side = action === 'cutBefore' ? 'before' : 'after'
    const start = itemRange(p, id)!.start
    const isClip = findItem(p, id)!.track === 'video'
    const next = trimAt(p, id, t, side)
    if (!next) return
    apply(next, null)
    // The rest of the clip slid back to where it started.
    if (side === 'before' && isClip) player.current?.seek(start)
  }, [edit, projectRef, select, toast])

  /* ── Adding things ── */
  const addToVideo = (asset: MediaAsset) => {
    if (asset.kind === 'audio') return
    pause()
    const result = appendClip(projectRef.current, asset)
    edit(() => result.project)
    select(result.selected)
    seek(itemRange(result.project, result.selected)!.start + 0.01)
    closeAfterAdding()
    toast('Added to the end')
  }

  const addOnTop = (asset: MediaAsset) => {
    if (!projectRef.current.video.length) return addToVideo(asset)
    const result = addOverlay(projectRef.current, asset, time())
    edit(() => result.project)
    select(result.selected)
    closeAfterAdding()
    toast('Added on top at the playhead')
  }

  async function importFiles(list: File[]) {
    setImporting(n => n + 1)
    try {
      for (const file of list) {
        if (!/^(video|image|audio)\//.test(file.type) && kindOf(file.type, file.name) === 'video' && !/\.(mp4|mov|webm|m4v)$/i.test(file.name)) { toast(`${file.name} isn’t a video, image or sound`); continue }
        try {
          const { asset, url } = await readAsset(file, file.name)
          editor.keep(asset, file, url)
          if (asset.kind === 'audio') {
            edit(p => addMedia(p, asset))
            setTool('audio')
            toast('Sound added. Choose Voice or Music')
            continue
          }
          const p = projectRef.current
          // The first clip decides the shape of the video.
          const shape: Aspect | null = p.video.length ? null : asset.width > asset.height * 1.2 ? '16:9' : asset.height > asset.width * 1.2 ? '9:16' : '1:1'
          const result = appendClip(p, asset)
          edit(() => (shape ? { ...result.project, aspect: shape } : result.project))
          select(result.selected)
        } catch (err) {
          toast(err instanceof Error ? err.message : `${file.name} couldn’t be added`)
        }
      }
    } finally {
      setImporting(n => n - 1)
    }
  }

  const addWords = (style: TextStyle, patch: Parameters<typeof addText>[2] = {}) => {
    if (!projectRef.current.video.length) return toast('Add a clip first')
    pause()
    const start = Math.max(0, Math.min(time(), totalDuration(projectRef.current) - 0.5))
    const result = addText(projectRef.current, start, { style, ...patch })
    edit(() => result.project)
    select(result.selected)
    seek(start + 0.35)
    if (narrow) { setTab('words'); setSheet('inspector') } else if (tablet) setSheet(null)
  }

  const toggleMusic = (id: string) => {
    const track = MUSIC_LIBRARY.find(m => m.id === id)!
    edit(p => {
      if (p.music.some(m => m.mediaId === id)) return { ...p, music: p.music.filter(m => m.mediaId !== id) }
      if (!p.video.length) { toast('Add a clip first'); return p }
      const asset: MediaAsset = p.media[id] ?? { ...track, kind: 'audio', duration: 0, width: 0, height: 0 }
      return addAudio({ ...p, music: [] }, 'music', asset, { len: totalDuration(p) }).project
    })
  }

  const useSound = (asset: MediaAsset, track: 'voice' | 'music') => {
    const p = projectRef.current
    if (!p.video.length) return toast('Add a clip first')
    const start = track === 'voice' ? Math.max(0, Math.min(time(), totalDuration(p) - 0.5)) : 0
    const result = addAudio(p, track, asset, { start, len: track === 'music' ? totalDuration(p) : asset.duration, loop: track === 'music' })
    edit(() => result.project)
    select(result.selected)
    closeAfterAdding()
  }

  /* ── Captions and AI ── */
  async function runCaptions(language: string, look: Partial<TextItem> = {}) {
    if (captions) return
    setCaptionError(null)
    setCaptions('Preparing sound…')
    try {
      const items = await captionProject(projectRef.current, media, language, setCaptions)
      edit(p => ({ ...p, text: [...p.text.filter(t => !t.id.startsWith('cap-')), ...items.map(t => ({ ...t, ...look }))] }))
      toast(`${items.length} captions added`)
    } catch (err) {
      const text = err instanceof Error ? err.message : 'Captions failed'
      setCaptionError(text)
      toast(text)
    } finally {
      setCaptions(null)
    }
  }

  // A copied ad that had subtitles gets its own, from what is really said in it.
  const subtitled = useRef(false)
  useEffect(() => {
    if (!editor.ready || !editor.subtitles || subtitled.current) return
    subtitled.current = true
    void runCaptions('auto', subtitlePatch(editor.subtitles))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.ready, editor.subtitles])

  async function runAi(instruction: string) {
    // Real captions need transcription, not a guess at the words.
    if (/transcri|subtitle|auto[- ]?caption|\bcaptions?\b.*\b(video|everything|whole)|caption (the|my|this)/i.test(instruction)) {
      setTool('captions')
      return runCaptions('auto')
    }
    setAiBusy(true)
    try {
      const plan = await askForEdit(projectRef.current, instruction)
      const before = projectRef.current
      edit(p => applyAiPlan(p, plan))
      toast(projectRef.current === before ? 'Nothing to change for that request' : 'Edit applied. Undo if it isn’t right.')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'AI edit failed')
    } finally {
      setAiBusy(false)
    }
  }

  /* ── Outro ── */
  const outroLoading = useRef(false)
  const [outroDefaults, setOutroDefaults] = useState<NonNullable<Project['outro']> | null>(null)
  const needsOutro = tool === 'outro' && editor.ready && (!project.outro || !outroProducts.length)
  useEffect(() => {
    if (!needsOutro || outroLoading.current) return
    outroLoading.current = true
    void loadOutroDefaults().then(({ products, outro }) => {
      setOutroProducts(products)
      setOutroDefaults(outro)
      // Opening the panel is the intent; a filled-in card left off would surprise.
      edit(p => (p.outro ? p : { ...p, outro }))
    })
  }, [needsOutro, edit])

  const addOutro = () => { if (outroDefaults) edit(p => (p.outro ? p : { ...p, outro: outroDefaults })) }

  const setOutroProps = (patch: Partial<EndCardProps>) =>
    edit(p => (p.outro ? { ...p, outro: { ...p.outro, props: { ...p.outro.props, ...patch } } } : p), `outro-${Object.keys(patch).join()}`)

  async function pickOutroProduct(id: string) {
    const product = outroProducts.find(x => x.id === id) ?? null
    const imageUrl = product?.photo_urls[0] ?? null
    const imageKind: EndCardProps['imageKind'] = product?.product_type === 'app' ? 'screenshot' : 'product'
    const imageAspect = imageUrl ? await measureAspect(imageUrl) : 1
    edit(p => {
      if (!p.outro) return p
      const props = p.outro.props
      return { ...p, outro: { ...p.outro, productId: product?.id ?? null, props: {
        ...props, imageUrl, imageKind, imageAspect,
        // Only swap values the user hasn't typed over.
        cta: props.cta === ctaDefault(props.imageKind) ? ctaDefault(imageKind) : props.cta,
        website: props.website || displayWebsite(product?.website_url),
      } } }
    })
  }

  /* ── Transitions ── */
  const list = spans(project)
  const chosen = list.find(s => s.clip.id === selected)
  // The selected clip's cut, or the one nearest the playhead.
  const cutIndex = Math.min(chosen ? chosen.index : clipAtTime, list.length - 2)
  const cutClip: Clip | undefined = cutIndex >= 0 ? project.video[cutIndex] : undefined
  const transition: TransitionTarget | null = cutClip ? {
    clipId: cutClip.id, name: cutClip.name, current: cutClip.transition, length: cutClip.transitionLength, sound: cutClip.transitionSound,
    from: media(cutClip.mediaId)?.poster ?? null, to: media(project.video[cutIndex + 1].mediaId)?.poster ?? null,
  } : null

  const pickTransition = (clipId: string, id: TransitionId) => {
    edit(p => updateItem(p, clipId, { transition: id }))
    // Show it straight away, in the real preview.
    requestAnimationFrame(() => player.current?.preview(clipId, id))
    if (narrow) setSheet(null)
  }
  const changeTransition = (clipId: string, patch: Patch) => edit(p => updateItem(p, clipId, patch), `transition-${Object.keys(patch).join()}`)
  const transitionEverywhere = (clipId: string) => {
    edit(p => {
      const from = p.video.find(x => x.id === clipId)
      if (!from) return p
      return { ...p, video: p.video.map(x => ({ ...x, transition: from.transition, transitionLength: from.transitionLength, transitionSound: from.transitionSound })) }
    })
    toast('Used on every cut')
  }
  const openJoint = (clipId: string) => {
    pause()
    select(clipId)
    const s = spans(projectRef.current).find(x => x.clip.id === clipId)
    if (s) seek(s.start + s.len - 0.4)
    if (narrow) { setTab('transition'); setSheet('inspector') } else { setTool('transitions'); if (tablet) setSheet('library') }
  }

  /* ── Preview dragging ── */
  function onCanvasDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const instance = player.current
    if (!instance) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * el.width
    const y = ((e.clientY - rect.top) / rect.height) * el.height
    const hit = [...instance.boxes].reverse().find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h && !(b.w >= el.width && b.h >= el.height))
    if (!hit) { if (findItem(projectRef.current, selected)?.track === 'text') select(null); return }
    instance.pause()
    select(hit.id)
    const base = projectRef.current
    const item = findItem(base, hit.id)!.item as Patch
    const fromX = hit.kind === 'text' ? item.x! : ((hit.x + hit.w / 2) / el.width) * 100
    const fromY = hit.kind === 'text' ? item.y! : ((hit.y + hit.h / 2) / el.height) * 100
    const size = hit.kind === 'over' ? { scale: Math.round((hit.w / el.width) * 100), mode: 'free' as const } : {}
    let moved = false
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return
      moved = true
      let nx = Math.max(5, Math.min(95, fromX + ((m.clientX - e.clientX) / rect.width) * 100))
      const ny = Math.max(4, Math.min(96, fromY + ((m.clientY - e.clientY) / rect.height) * 100))
      if (Math.abs(nx - 50) < 2) nx = 50
      preview(updateItem(base, hit.id, { x: nx, y: ny, ...size }))
    }
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      if (moved) commit()
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  /* ── Keyboard ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (exporting || isTyping(e.target)) return
      const key = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) {
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo() }
        if (key === 'y') { e.preventDefault(); editor.redo() }
        return
      }
      if (e.altKey) return
      if (key === ' ') {
        if ((e.target as HTMLElement).closest?.('button, [role=button]')) return
        e.preventDefault()
        return play()
      }
      const step = (d: number) => { pause(); seek(time() + d) }
      const run: Record<string, () => void> = {
        s: () => act('split'), d: () => act('duplicate'), q: () => act('cutBefore'), w: () => act('cutAfter'),
        backspace: () => act('delete'), delete: () => act('delete'), home: () => seek(0), end: () => seek(totalDuration(projectRef.current)),
        arrowleft: () => step(-1 / 30), arrowright: () => step(1 / 30), escape: () => { select(null); setSheet(null); setMenu(null) },
      }
      if (!run[key] || (e.target instanceof HTMLInputElement && e.target.type === 'range' && key.startsWith('arrow'))) return
      e.preventDefault()
      run[key]()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  const flipTheme = () => setTheme(t => { const next = t === 'dark' ? 'light' : 'dark'; localStorage.setItem('ve-theme', next); return next })
  const openMenu = (kind: 'ratios' | 'keys', e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu(m => (m?.kind === kind ? null : { kind, top: r.bottom + 6, right: Math.max(8, innerWidth - r.right) }))
  }
  const setAspect = (next: Aspect) => { setMenu(null); edit(p => (p.aspect === next ? p : { ...p, aspect: next })) }
  const startExport = () => {
    pause()
    if (!projectRef.current.video.length) return toast('Add a clip first')
    let thumbnail: string | null = null
    try { thumbnail = canvas.current?.toDataURL('image/jpeg', 0.8) ?? null } catch { /* preview not readable */ }
    setExporting({ thumbnail })
  }

  /* ── Phone toolbar ── */
  const found = findItem(project, selected)
  const dockButton = (label: string, icon: IconType, onClick: () => void, on = false) => (
    <button type="button" key={label} className={c(on && 'on')} onClick={onClick}><Icon icon={icon} />{label}</button>
  )
  const section = (label: string, icon: IconType, name: string) => dockButton(label, icon, () => openSection(name), sheet === 'inspector' && tab === name)
  const perKind: Record<Track, React.ReactNode> = {
    video: [section('Speed', Gauge, 'speed'), section('Volume', Volume2, 'volume'), section('Frame', Crop, 'frame'), section('Look', Palette, 'look'), section('Transition', Blend, 'transition'), dockButton('Freeze', Snowflake, () => act('freeze'))],
    text: [section('Words', Pencil, 'words'), section('Style', Type, 'style'), section('Size', SlidersHorizontal, 'size')],
    over: [section('Layout', Layers, 'layout')],
    voice: [section('Volume', Volume2, 'volume')],
    music: [section('Volume', Volume2, 'volume')],
  }

  const transitionPanel = transition && chosen && chosen.index < list.length - 1 ? (
    <>
      <TransitionTiles current={transition.current} from={transition.from} to={transition.to} onPick={id => pickTransition(transition.clipId, id)} />
      {transition.current !== 'none' && (
        <div style={{ marginTop: 16 }}>
          <Slider label="Length" value={transition.length} min={0.2} max={1.2} step={0.05} unit="s" onChange={v => changeTransition(transition.clipId, { transitionLength: v })} />
          <Switch label="Sound effect" on={transition.sound} onChange={v => changeTransition(transition.clipId, { transitionSound: v })} />
          <button type="button" className={c('secondary block')} onClick={() => transitionEverywhere(transition.clipId)}>Use on every cut</button>
        </div>
      )}
    </>
  ) : <p className={c('note')}>This is the last clip, so there’s nothing to lead into.</p>

  return createPortal(
    <div className="ve" data-ve-theme={theme}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
      onDrop={e => { e.preventDefault(); setDropping(false); void importFiles(Array.from(e.dataTransfer.files)) }}
      onPointerDown={e => { if (menu && !(e.target as HTMLElement).closest(`.${c('menu')}, [aria-haspopup]`)) setMenu(null) }}>

      <header className={c('top')}>
        <div className={c('top-start')}>
          <IconButton icon={ChevronLeft} label="Back to Library" onClick={() => router.push('/library')} />
          <span className={c('logo')} style={{ display: 'grid', placeItems: 'center', color: 'var(--ink, currentColor)' }}><ImalayaMark size={18} /></span>
          <div className={c('project')}>
            <input value={project.name} aria-label="Project name" spellCheck={false} maxLength={60} onChange={e => { const name = e.target.value; edit(p => ({ ...p, name }), 'name') }} />
            <span className={c('saved', editor.saveState !== 'saved' && 'busy')} title="Drafts are kept in this browser"><i /><span>{editor.saveState === 'saved' ? 'Saved' : editor.saveState === 'saving' ? 'Saving' : 'Not saved'}</span></span>
          </div>
        </div>
        <div className={c('top-mid')}>
          <IconButton icon={Undo2} label="Undo" tip="Undo  ⌘Z" disabled={!editor.canUndo} onClick={editor.undo} />
          <IconButton icon={Redo2} label="Redo" tip="Redo  ⇧⌘Z" disabled={!editor.canRedo} onClick={editor.redo} />
        </div>
        <div className={c('top-end')}>
          <button type="button" className={c('chip')} aria-label="Video shape" aria-haspopup="true" onClick={e => openMenu('ratios', e)}>
            <span className={c('chip-icon')}><Icon icon={Ratio} /></span><b>{project.aspect}</b><Icon icon={ChevronDown} />
          </button>
          <IconButton icon={Keyboard} label="Keyboard shortcuts" aria-haspopup="true" className={c('wide-only')} onClick={e => openMenu('keys', e)} />
          <IconButton icon={theme === 'dark' ? Sun : Moon} label="Switch light or dark" className={c('wide-only')} onClick={flipTheme} />
          <button type="button" className={c('primary')} onClick={startExport}><span className={c('export-icon')}><Icon icon={Download} /></span>Export</button>
        </div>
      </header>

      <nav className={c('rail')} aria-label="Tools">
        {TOOLS.map(t => (
          <button type="button" key={t.id} className={c(tool === t.id && 'on')} aria-pressed={tool === t.id} onClick={() => openTool(t.id)}><Icon icon={t.icon} />{t.label}</button>
        ))}
      </nav>

      <aside className={c('library sheet', sheet === 'library' && 'open')} aria-label="Library">
        <div className={c('sheet-head')}><h2>{TOOLS.find(t => t.id === tool)!.label}</h2><IconButton icon={Check} label="Close" className={c('close')} onClick={() => setSheet(null)} /></div>
        <div className={c('sheet-body')}>
          <Library
            tool={tool} project={project} version={editor.version} media={media}
            busy={{ importing, captions, ai: aiBusy }} captionError={captionError} transition={transition}
            onFiles={files => void importFiles(files)} onAdd={addToVideo} onOverlay={addOnTop}
            onText={style => addWords(style)} onSticker={emoji => addWords('clean', { name: emoji, size: 80, y: 40 })}
            onCaptions={language => void runCaptions(language)}
            onAllCaptionStyle={style => { edit(p => ({ ...p, text: p.text.map(t => ({ ...t, style, color: null })) })); toast('Applied to all text') }}
            onMusic={toggleMusic} onUseSound={useSound}
            onTransition={id => transition && pickTransition(transition.clipId, id)}
            onTransitionChange={patch => transition && changeTransition(transition.clipId, patch)}
            onTransitionAll={() => transition && transitionEverywhere(transition.clipId)}
            onTransitionPlay={() => { if (transition) { setSheet(null); player.current?.preview(transition.clipId) } }}
            onOutro={patch => edit(p => (p.outro ? { ...p, outro: { ...p.outro, ...patch } } : p))}
            onOutroProps={setOutroProps} outroProducts={outroProducts} onOutroProduct={id => void pickOutroProduct(id)}
            outroReady={!!outroDefaults} onAddOutro={addOutro}
            onAi={instruction => void runAi(instruction)}
          />
        </div>
      </aside>

      <main className={c('stage')} ref={stage}>
        <div className={c('viewer')} ref={viewer}>
          <canvas ref={canvas} className={c('view')} aria-label="Video preview" onPointerDown={onCanvasDown} hidden={!project.video.length} />
          {editor.ready && !project.video.length && (
            <label className={c('empty')}>
              <Icon icon={Upload} />
              <b>{importing ? 'Adding your files…' : 'Add your first clip'}</b>
              <span>Choose videos or images, or drop them here</span>
              <input type="file" accept="video/*,image/*,audio/*" multiple hidden onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void importFiles(files) }} />
            </label>
          )}
          {!editor.ready && <div className={c('opening')} role="status"><i />Opening your edit…</div>}
        </div>
        <div className={c('transport')}>
          <span className={c('clock')}><b ref={nowLabel}>0:00.0</b><span>{clock(total)}</span></span>
          <div className={c('controls')}>
            <IconButton icon={SkipBack} label="Go to start" tip="Start  Home" onClick={() => seek(0)} />
            <button type="button" className={c('play')} aria-label={playing ? 'Pause' : 'Play'} disabled={!total} onClick={play}><Icon icon={playing ? Pause : Play} /></button>
            <IconButton icon={SkipForward} label="Go to end" tip="End" onClick={() => seek(total)} />
          </div>
          <div className={c('view-tools')}>
            <IconButton icon={Undo2} label="Undo" className={c('phone-only')} disabled={!editor.canUndo} onClick={editor.undo} />
            <IconButton icon={Redo2} label="Redo" className={c('phone-only')} disabled={!editor.canRedo} onClick={editor.redo} />
            <IconButton icon={SlidersHorizontal} label="Show settings" tip="Settings" className={c('tablet-only')} onClick={() => setSheet(s => (s === 'inspector' ? null : 'inspector'))} />
            <button type="button" className={c('text-btn not-phone', safeAreas && 'on')} title="Show areas covered by app buttons" aria-pressed={safeAreas} onClick={() => setSafeAreas(v => !v)}>Guides</button>
            <IconButton icon={Maximize} label="Full screen preview" tip="Full screen" className={c('not-phone')} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen?.() }} />
          </div>
        </div>
      </main>

      <aside className={c('inspector sheet', sheet === 'inspector' && 'open')} aria-label="Settings">
        <Inspector
          project={project} selected={selected} tab={tab} narrow={narrow} safeAreas={safeAreas} media={media} transitions={transitionPanel}
          onTab={setTab}
          onChange={(patch, key) => { if (selected) edit(p => updateItem(p, selected, patch), key && `${selected}-${key}`) }}
          onDetach={() => { const result = selected ? detachSound(projectRef.current, selected) : null; if (!result) return toast('This clip has no sound to move'); edit(() => result.project); select(result.selected); toast('Sound moved to the voice track') }}
          onAspect={setAspect} onSafeAreas={setSafeAreas}
          onReset={() => { if (confirm('Start a new edit? You can still undo this.')) { editor.reset(); select(null); setSheet(null) } }}
          onClose={() => setSheet(null)} onAction={act}
        />
      </aside>

      <Timeline
        ref={timeline} project={project} selected={selected} zoom={zoom} narrow={narrow} snap={snap} version={editor.version} media={media} time={time}
        onSelect={select} onSeek={t => { pause(); seek(t) }} onPause={pause} onPreview={preview} onCommit={commit}
        onZoom={v => setZoom(Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v))))} onSnap={() => setSnap(v => !v)}
        onAction={act} onJoint={openJoint} onAddClip={() => openTool('media')} onOutro={() => openTool('outro')}
        onToggleTrack={track => edit(p => ({ ...p, muted: { ...p.muted, [track]: !p.muted[track] } }))}
      />

      <nav className={c('dock')} aria-label="Edit tools">
        {found ? (
          <>
            <button type="button" className={c('back')} aria-label="Done" onClick={() => select(null)}><Icon icon={ChevronDown} /></button>
            {dockButton('Split', Scissors, () => act('split'))}
            {perKind[found.track]}
            {dockButton('Duplicate', Copy, () => act('duplicate'))}
            {dockButton('Delete', Trash2, () => act('delete'))}
          </>
        ) : (
          <>
            {TOOLS.map(t => dockButton(t.label, t.icon, () => openTool(t.id), sheet === 'library' && tool === t.id))}
            {dockButton('Shape', Ratio, () => setSheet(s => (s === 'inspector' ? null : 'inspector')))}
          </>
        )}
      </nav>

      {dropping && <div className={c('dropzone')}>Drop to add</div>}
      {menu && (
        <div className={c('menu')} style={{ top: menu.top, right: menu.right }}>
          {menu.kind === 'keys' ? <Shortcuts /> : RATIO_NOTES.map(([r, note]) => (
            <button type="button" key={r} onClick={() => setAspect(r)}><span>{r}</span><small>{note}</small>{project.aspect === r && <Icon icon={Check} />}</button>
          ))}
        </div>
      )}
      <div className={c('toast', message && 'show')} role="status">{message}</div>
      {exporting && <ExportDialog project={project} media={media} thumbnail={exporting.thumbnail} onSaveToLibrary={saveToLibrary} onSaveToDrive={saveToDrive} onClose={() => setExporting(null)} />}
    </div>,
    document.body,
  )
}
