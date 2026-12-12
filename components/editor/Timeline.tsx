// The timeline: tracks, trimming, moving, scrubbing. With a mouse you drag
// things; with a finger you scroll, drag handles, or hold a clip to pick it up.

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { ArrowLeftToLine, ArrowRightToLine, Blend, Copy, Eye, EyeOff, Film, Layers, Magnet, Mic, Music, Plus, Scissors, Snowflake, SquarePlay, Trash2, Type, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import {
  MIN_LENGTH, TRACKS, findItem, spans, stackRows, totalDuration, trimClipEdge, trimItemEdge, updateItem, moveClip,
  type AudioItem, type Clip, type Project, type Track,
} from '@/lib/editor/model'
import { TRANSITIONS } from '@/lib/editor/transitions'
import { PEAKS_PER_SECOND, type LoadedMedia } from '@/lib/editor/media'
import { END_CARD_SECONDS } from '@/lib/end-card'
import { Icon, IconButton, c, clock, type IconType } from './ui'

const TRACK_INFO: Record<Track, { label: string; icon: IconType }> = {
  text: { label: 'Text', icon: Type },
  over: { label: 'Overlay', icon: Layers },
  video: { label: 'Video', icon: Film },
  voice: { label: 'Voice', icon: Mic },
  music: { label: 'Music', icon: Music },
}
export const MIN_ZOOM = 12
export const MAX_ZOOM = 200
const SNAP_PX = 8

export interface TimelineHandle {
  /** Moves the playhead without re-rendering (called every frame). */
  showTime(t: number, playing: boolean): void
  fit(): void
}

interface Props {
  project: Project
  selected: string | null
  zoom: number
  narrow: boolean
  snap: boolean
  version: number // bumps when thumbnails or waveforms arrive
  media: (id: string) => LoadedMedia | undefined
  time: () => number
  onSelect: (id: string | null) => void
  onSeek: (t: number) => void
  onPause: () => void
  onPreview: (next: Project) => void
  onCommit: () => void
  onZoom: (zoom: number) => void
  onSnap: () => void
  onAction: (action: 'split' | 'cutBefore' | 'cutAfter' | 'duplicate' | 'freeze' | 'delete') => void
  onJoint: (clipId: string) => void
  onAddClip: () => void
  onOutro: () => void
  onToggleTrack: (track: Track) => void
}

// Film and picture are separate props so the strip redraws when they arrive.
function Film_({ clip, film, image, width, height, zoom }: { clip: Clip; film: LoadedMedia['film']; image: string | null; width: number; height: number; zoom: number }) {
  const tile = Math.max(8, Math.round((height * 9) / 16))
  const count = Math.min(240, Math.ceil(width / tile))
  return (
    <div className={c('film')}>
      {Array.from({ length: count }, (_, i) => {
        if (image) return <b key={i} style={{ width: tile, backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: 'center' }} />
        if (!film) return <b key={i} style={{ width: tile }} />
        const source = clip.still ?? clip.in + ((i * tile + tile / 2) / zoom) * clip.speed
        const frame = Math.max(0, Math.min(film.count - 1, Math.floor(source / film.every)))
        return <b key={i} style={{ width: tile, backgroundImage: `url(${film.url})`, backgroundSize: `${film.count * tile}px ${height}px`, backgroundPosition: `${-frame * tile}px 0` }} />
      })}
    </div>
  )
}
const FilmStrip = memo(Film_)

function Wave_({ item, peaks, width }: { item: AudioItem; peaks: Float32Array | null; width: number }) {
  const path = useMemo(() => {
    if (!peaks?.length) return ''
    const step = Math.max(4, width / 600)
    let d = ''
    for (let x = 4; x < width - 4; x += step) {
      let at = Math.floor((item.in + (x / width) * item.len * item.speed) * PEAKS_PER_SECOND)
      if (item.loop) at %= peaks.length
      const h = Math.max(1, Math.min(1, (peaks[at] ?? 0) * 1.4) * 18)
      d += `M${x.toFixed(1)} ${(10 - h / 2).toFixed(1)}v${h.toFixed(1)}`
    }
    return d
  }, [peaks, width, item.in, item.len, item.speed, item.loop])
  return (
    <svg className={c('wave')} viewBox={`0 0 ${Math.max(1, width)} 20`} preserveAspectRatio="none" aria-hidden>
      <path d={path} stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
    </svg>
  )
}
const Wave = memo(Wave_)

const Timeline = forwardRef<TimelineHandle, Props>(function Timeline(props, ref) {
  const { project, selected, zoom, narrow, snap, media } = props
  const scroll = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const section = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  const [mainHeight, setMainHeight] = useState(60)
  const [guide, setGuide] = useState<number | null>(null)
  const [lifted, setLifted] = useState<string | null>(null)
  const programmatic = useRef(-1)
  const latest = useRef(props)
  latest.current = props // eslint-disable-line react-hooks/refs

  const origin = narrow ? width / 2 : 14
  const originRef = useRef(origin)
  originRef.current = origin // eslint-disable-line react-hooks/refs
  const total = totalDuration(project)
  const outro = project.outro?.enabled ? END_CARD_SECONDS : 0
  // Text and overlays can be on screen together: each gets a row of its own.
  const stacks: Partial<Record<Track, ReturnType<typeof stackRows>>> = { text: stackRows(project.text), over: stackRows(project.over) }
  const laneHeight = (k: Track) => {
    const count = stacks[k]?.count ?? 1
    return count > 1 ? { height: `calc((var(--lane) + 3px) * ${count} + 3px)` } : undefined
  }
  const end = Math.max(total + outro, ...(['over', 'text', 'voice', 'music'] as const).flatMap(k => project[k].map(o => o.start + o.len)))

  useEffect(() => {
    const el = scroll.current!
    const observer = new ResizeObserver(() => {
      setWidth(el.clientWidth)
      setMainHeight(parseFloat(getComputedStyle(el).getPropertyValue('--lane-main')) || 60)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const showTime = useCallback((t: number, playing: boolean) => {
    const el = scroll.current
    if (!el || !playhead.current) return
    const { zoom, narrow } = latest.current
    const x = originRef.current + t * zoom
    playhead.current.style.left = `${x}px`
    if (narrow) {
      programmatic.current = t * zoom
      el.scrollLeft = t * zoom
    } else if (playing && (x > el.scrollLeft + el.clientWidth - 60 || x < el.scrollLeft)) {
      el.scrollLeft = x - 60
    }
  }, [])

  useImperativeHandle(ref, () => ({
    showTime,
    fit() {
      const total = totalDuration(latest.current.project)
      if (total) latest.current.onZoom(((scroll.current?.clientWidth ?? 600) - 90) / (total + outro))
    },
  }), [showTime, outro])

  // Keep the playhead in place after zooming or edits.
  useEffect(() => { showTime(latest.current.time(), false) }, [zoom, origin, project, showTime])

  const timeAt = (clientX: number) => (clientX - content.current!.getBoundingClientRect().left - originRef.current) / latest.current.zoom

  function track(move: (e: PointerEvent) => void, up: () => void) {
    const done = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', done)
      removeEventListener('pointercancel', done)
      up()
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', done)
    addEventListener('pointercancel', done)
  }

  function startItemDrag(startX: number, id: string, edge: 'left' | 'right' | null) {
    const base = latest.current.project
    const found = findItem(base, id)
    if (!found) return
    const range = found.track === 'video' ? spans(base)[found.index] : (found.item as AudioItem)
    const points = [0, latest.current.time(), ...spans(base).flatMap(s => (s.clip.id === id ? [] : [s.start, s.start + s.len]))]
    let moved = false
    let current = base
    const snapTo = (v: number) => {
      if (!latest.current.snap) return v
      const near = points.find(p => Math.abs(p - v) * latest.current.zoom < SNAP_PX)
      setGuide(near ?? null)
      return near ?? v
    }
    track(e => {
      if (!moved && Math.abs(e.clientX - startX) < 4) return
      if (!moved) { moved = true; latest.current.onPause(); if (!edge) setLifted(id) }
      const delta = (e.clientX - startX) / latest.current.zoom
      if (found.track === 'video') {
        const clip = found.item as Clip
        if (edge) current = updateItem(base, id, trimClipEdge(clip, edge, delta, base.media[clip.mediaId]?.duration ?? 0))
        else {
          const now = timeAt(e.clientX)
          const others = spans(current).filter(s => s.clip.id !== id)
          let to = others.findIndex(s => now < s.start + s.len / 2)
          if (to < 0) to = others.length
          current = moveClip(current, id, to)
        }
      } else {
        const item = found.item as AudioItem
        const source = base.media[item.mediaId]?.duration ?? 0
        if (edge) {
          const raw = edge === 'left' ? snapTo(range.start + delta) - range.start : snapTo(range.start + range.len + delta) - range.start - range.len
          current = updateItem(base, id, trimItemEdge(item, edge, raw, source))
        } else {
          const start = snapTo(range.start + delta)
          // Snap the far end too, when the near end didn't.
          const finish = start === range.start + delta ? snapTo(start + range.len) - range.len : start
          current = updateItem(base, id, { start: Math.max(0, Math.min(Math.max(0, totalDuration(base) - MIN_LENGTH), finish)) })
        }
      }
      latest.current.onPreview(current)
    }, () => {
      setLifted(null)
      setGuide(null)
      if (scroll.current) scroll.current.style.overflowX = ''
      if (moved) latest.current.onCommit()
    })
  }

  function onPointerDown(e: React.PointerEvent) {
    const target = e.target as HTMLElement
    if (target.closest('button')) return
    const node = target.closest<HTMLElement>('[data-id]')
    const id = node?.dataset.id ?? null
    const handle = (target.dataset.edge as 'left' | 'right' | undefined) ?? null
    if (e.pointerType === 'touch') {
      if (handle && id) { e.preventDefault(); props.onSelect(id); return startItemDrag(e.clientX, id, handle) }
      if (!id) return
      const { clientX: x, clientY: y } = e
      const cancel = (m: PointerEvent) => {
        if (m.type === 'pointermove' && Math.hypot(m.clientX - x, m.clientY - y) < 8) return
        clearTimeout(timer)
        for (const n of ['pointermove', 'pointerup', 'pointercancel'] as const) removeEventListener(n, cancel)
      }
      const timer = setTimeout(() => {
        for (const n of ['pointermove', 'pointerup', 'pointercancel'] as const) removeEventListener(n, cancel)
        latest.current.onPause()
        latest.current.onSelect(id)
        navigator.vibrate?.(12)
        setLifted(id)
        if (scroll.current) scroll.current.style.overflowX = 'hidden'
        startItemDrag(x, id, null)
        addEventListener('pointerup', () => setLifted(null), { once: true })
      }, 380)
      for (const n of ['pointermove', 'pointerup', 'pointercancel'] as const) addEventListener(n, cancel)
      return
    }
    if (e.button !== 0) return
    if (!id || !node) {
      props.onPause()
      if (!target.closest('[data-ruler]') && selected) props.onSelect(null)
      const go = (m: { clientX: number }) => latest.current.onSeek(timeAt(m.clientX))
      go(e)
      return track(go, () => {})
    }
    // Near either end means trim, even before the handle has appeared.
    const box = node.getBoundingClientRect()
    const reach = Math.min(10, box.width / 4)
    const edge = handle ?? (e.clientX - box.left < reach ? 'left' : box.right - e.clientX < reach ? 'right' : null)
    e.preventDefault()
    props.onSelect(id)
    startItemDrag(e.clientX, id, edge)
  }

  // Finger scrolling scrubs on a phone; two fingers (or ⌘ + wheel) zoom.
  useEffect(() => {
    const el = scroll.current!
    let pinch: { distance: number; zoom: number } | null = null
    const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const touchStart = (e: TouchEvent) => {
      latest.current.onPause()
      if (e.touches.length === 2) pinch = { distance: distance(e.touches), zoom: latest.current.zoom }
    }
    const touchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      latest.current.onZoom((pinch.zoom * distance(e.touches)) / pinch.distance)
    }
    const touchEnd = () => { pinch = null }
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      latest.current.onZoom(latest.current.zoom * Math.exp(-e.deltaY / 200))
    }
    const scrolled = () => {
      const { narrow, zoom, onSeek } = latest.current
      if (!narrow || Math.abs(el.scrollLeft - programmatic.current) < 1.5) return
      programmatic.current = -1
      onSeek(el.scrollLeft / zoom)
    }
    el.addEventListener('touchstart', touchStart, { passive: true })
    el.addEventListener('touchmove', touchMove, { passive: false })
    el.addEventListener('touchend', touchEnd)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('scroll', scrolled, { passive: true })
    return () => {
      el.removeEventListener('touchstart', touchStart)
      el.removeEventListener('touchmove', touchMove)
      el.removeEventListener('touchend', touchEnd)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('scroll', scrolled)
    }
  }, [])

  function startResize(e: React.PointerEvent) {
    const root = section.current!.closest<HTMLElement>('.ve')!
    const from = section.current!.offsetHeight
    const y = e.clientY
    track(m => root.style.setProperty('--timeline', `${Math.max(180, Math.min(innerHeight * 0.62, from + y - m.clientY))}px`), () => {})
  }

  const step = [0.5, 1, 2, 5, 10, 15, 30, 60].find(s => s * zoom >= 56) ?? 120
  const ticks = Array.from({ length: Math.ceil(end / step) + 5 }, (_, i) => i * step)
  const contentWidth = narrow ? width + end * zoom + 60 : Math.max(width, origin + end * zoom + 140)
  const list = spans(project)

  return (
    <section className={c('timeline')} aria-label="Timeline" ref={section}>
      <div className={c('resize')} role="separator" aria-label="Resize timeline" onPointerDown={startResize} />
      <div className={c('toolbar')}>
        <div className={c('group')}>
          <button type="button" className={c('tool')} title="Split (S)" onClick={() => props.onAction('split')}><Icon icon={Scissors} /><span>Split</span></button>
          <IconButton icon={ArrowLeftToLine} label="Cut before playhead" tip="Cut before  Q" onClick={() => props.onAction('cutBefore')} />
          <IconButton icon={ArrowRightToLine} label="Cut after playhead" tip="Cut after  W" onClick={() => props.onAction('cutAfter')} />
          <i className={c('sep')} />
          <IconButton icon={Copy} label="Duplicate" tip="Duplicate  D" onClick={() => props.onAction('duplicate')} />
          <IconButton icon={Snowflake} label="Freeze frame" tip="Freeze frame" onClick={() => props.onAction('freeze')} />
          <IconButton icon={Trash2} label="Delete" tip="Delete  ⌫" onClick={() => props.onAction('delete')} />
        </div>
        <div className={c('group end')}>
          <IconButton icon={Magnet} label="Snapping" tip="Snapping" on={snap} onClick={props.onSnap} />
          <i className={c('sep')} />
          <IconButton icon={ZoomOut} label="Zoom out" onClick={() => props.onZoom(zoom / 1.25)} />
          <input className={c('range zoom')} type="range" min={MIN_ZOOM} max={MAX_ZOOM} value={zoom} aria-label="Timeline zoom" style={{ ['--p' as string]: `${((zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100}%` }} onChange={e => props.onZoom(Number(e.target.value))} />
          <IconButton icon={ZoomIn} label="Zoom in" onClick={() => props.onZoom(zoom * 1.25)} />
          <button type="button" className={c('text-btn')} onClick={() => total && props.onZoom(((scroll.current?.clientWidth ?? 600) - 90) / (total + outro))}>Fit</button>
        </div>
      </div>

      <div className={c('tracks')}>
        <div className={c('heads')}>
          {TRACKS.map(k => {
            const off = !!project.muted[k]
            const audio = k === 'voice' || k === 'music'
            return (
              <div key={k} className={c('head', k === 'video' && 'main', off && 'off')} style={laneHeight(k)}>
                <Icon icon={TRACK_INFO[k].icon} />
                <span>{TRACK_INFO[k].label}</span>
                <IconButton icon={audio ? (off ? VolumeX : Volume2) : off ? EyeOff : Eye} label={`${off ? 'Turn on' : 'Turn off'} ${TRACK_INFO[k].label}`} onClick={() => props.onToggleTrack(k)} />
              </div>
            )
          })}
        </div>
        <div className={c('lanes-wrap')}>
          <div className={c('scroll')} ref={scroll}>
            <div className={c('content')} ref={content} style={{ width: contentWidth }} onPointerDown={onPointerDown}
              onClick={e => {
                if (!narrow || (e.target as HTMLElement).closest('button')) return
                const node = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')
                props.onSelect(node?.dataset.id ?? null)
              }}
              onKeyDown={e => { const id = (e.target as HTMLElement).dataset.id; if (e.key === 'Enter' && id) props.onSelect(id) }}>
              <div className={c('ruler')} data-ruler>
                {ticks.map(s => (
                  <span key={`t${s}`} style={{ left: origin + s * zoom }}>{Number.isInteger(s) ? clock(s).slice(0, -2) : ''}</span>
                ))}
                {ticks.map(s => <i key={`m${s}`} style={{ left: origin + (s + step / 2) * zoom }} />)}
              </div>

              {TRACKS.map(k => (
                <div key={k} className={c('lane', k === 'video' && 'main', project.muted[k] && 'off')} data-lane={k} style={laneHeight(k)}>
                  {(k === 'video' ? list.map(s => ({ item: s.clip, start: s.start, len: s.len })) : project[k].map(o => ({ item: o, start: o.start, len: o.len }))).map(({ item, start, len }, i) => {
                    const row = stacks[k]?.rows[i]
                    const w = Math.max(16, len * zoom - 2)
                    const clip = k === 'video' ? (item as Clip) : null
                    const mediaId = (item as Clip).mediaId
                    const loaded = mediaId ? media(mediaId) : undefined
                    return (
                      <div key={item.id} className={c('item', item.id === selected && 'sel', item.id === lifted && 'lifted')} data-id={item.id} data-k={k} tabIndex={0} role="button" aria-label={item.name} aria-pressed={item.id === selected} style={{ left: origin + start * zoom, width: w, ...(row ? { top: `calc(3px + (var(--lane) + 3px) * ${row})` } : {}) }}>
                        {clip && <FilmStrip clip={clip} film={loaded?.film ?? null} image={loaded?.asset.kind === 'image' ? loaded.url : null} width={w} height={mainHeight} zoom={zoom} />}
                        {(k === 'voice' || k === 'music') && <Wave item={item as AudioItem} peaks={loaded?.peaks ?? null} width={w} />}
                        <div className={c('body')}>
                          {clip ? (
                            <>
                              {clip.speed !== 1 && <span className={c('tag')}>{clip.speed}×</span>}
                              {clip.volume === 0 && <Icon icon={VolumeX} />}
                            </>
                          ) : <Icon icon={TRACK_INFO[k].icon} />}
                          <span>{item.name}</span>
                        </div>
                        <i className={c('handle l')} data-edge="left" />
                        <i className={c('handle r')} data-edge="right" />
                      </div>
                    )
                  })}
                  {k === 'video' && list.slice(0, -1).map(s => (
                    <button type="button" key={`j${s.clip.id}`} className={c('joint', s.clip.transition !== 'none' && 'has')} style={{ left: origin + (s.start + s.len) * zoom - 1 }} onClick={() => props.onJoint(s.clip.id)} aria-label={`Transition: ${TRANSITIONS.find(t => t.id === s.clip.transition)?.name}`} title={TRANSITIONS.find(t => t.id === s.clip.transition)?.name}>
                      <Icon icon={Blend} />
                    </button>
                  ))}
                  {k === 'video' && outro > 0 && (
                    <button type="button" className={c('outro-block')} style={{ left: origin + total * zoom + 2, width: outro * zoom - 4 }} onClick={props.onOutro}>
                      <Icon icon={SquarePlay} /><span>Outro</span>
                    </button>
                  )}
                  {k === 'video' && (
                    <button type="button" className={c('add-clip')} style={{ left: origin + (total + outro) * zoom + 6 }} onClick={props.onAddClip} aria-label="Add a clip">
                      <Icon icon={Plus} />
                    </button>
                  )}
                </div>
              ))}
              {guide !== null && <div className={c('guide')} style={{ left: origin + guide * zoom }} />}
              <div className={c('playhead')} ref={playhead} />
            </div>
          </div>
          <div className={c('center-head')} aria-hidden />
        </div>
      </div>
    </section>
  )
})

export default Timeline
