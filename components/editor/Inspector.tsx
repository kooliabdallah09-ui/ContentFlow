// The right panel: settings for whatever is selected.

import type { ReactNode } from 'react'
import { AudioLines, Check, Copy, RotateCw, Scissors, Trash2 } from 'lucide-react'
import {
  clipDuration, itemRange, findItem,
  type Aspect, type AudioItem, type Clip, type Overlay, type Project, type TextItem,
} from '@/lib/editor/model'
import { LOOKS, filterFor } from '@/lib/editor/compose'
import type { LoadedMedia } from '@/lib/editor/media'
import { StyleTiles } from './Library'
import { Group, Icon, IconButton, Segmented, Slider, Switch, c, clock } from './ui'

export type Patch = Partial<Clip & Overlay & TextItem & AudioItem>

export interface InspectorProps {
  project: Project
  selected: string | null
  tab: string
  narrow: boolean
  safeAreas: boolean
  media: (id: string) => LoadedMedia | undefined
  transitions: ReactNode // the transition picker for the selected clip
  onTab: (tab: string) => void
  onChange: (patch: Patch, key?: string) => void
  onDetach: () => void
  onAspect: (a: Aspect) => void
  onSafeAreas: (v: boolean) => void
  onReset: () => void
  onClose: () => void
  onAction: (action: 'split' | 'duplicate' | 'delete') => void
}

const TEXT_COLORS = ['#ffffff', '#141414', '#ffe14d', '#ff4d4d', '#4d9fff', '#4dff91', '#ff6bf5', '#ff8c00']
const RATIOS: Array<[Aspect, number, number, string]> = [['9:16', 18, 32, 'Reels'], ['1:1', 28, 28, 'Square'], ['16:9', 34, 20, 'Wide']]
export const SHORTCUTS = [['Play or pause', 'Space'], ['Split', 'S'], ['Cut before, after', 'Q  W'], ['Duplicate', 'D'], ['Delete', '⌫'], ['One frame', '← →'], ['Undo, redo', '⌘Z  ⇧⌘Z'], ['Zoom timeline', '⌘ scroll']]

export function Shortcuts() {
  return <dl className={c('keys')}>{SHORTCUTS.map(([a, k]) => <div key={a} style={{ display: 'contents' }}><dt>{a}</dt><dd><kbd>{k}</kbd></dd></div>)}</dl>
}

export const SECTION_NAMES: Record<string, string> = {
  speed: 'Speed', volume: 'Volume', frame: 'Frame', look: 'Look', transition: 'Transition',
  words: 'Words', style: 'Style', size: 'Size and place', layout: 'Layout',
}

export default function Inspector(props: InspectorProps) {
  const { project, selected, narrow, onChange } = props
  const found = findItem(project, selected)
  const close = <IconButton icon={Check} label="Done" className={c('close')} onClick={props.onClose} />

  if (!found) {
    return (
      <>
        <div className={c('sheet-head')}><h2>Project</h2>{close}</div>
        <div className={c('sheet-body')}>
          <Group title="Shape">
            <div className={c('ratios')}>
              {RATIOS.map(([r, w, h, n]) => (
                <button type="button" key={r} className={c(project.aspect === r && 'on')} aria-pressed={project.aspect === r} onClick={() => props.onAspect(r)}>
                  <i style={{ width: w, height: h }} />{n}
                </button>
              ))}
            </div>
          </Group>
          <Group title="Preview"><Switch label="Show areas the app buttons cover" on={props.safeAreas} onChange={props.onSafeAreas} /></Group>
          {!narrow && <Group title="Shortcuts"><Shortcuts /></Group>}
          <Group><button type="button" className={c('secondary block')} onClick={props.onReset}>Start a new edit</button></Group>
        </div>
      </>
    )
  }

  const { track, item } = found
  const range = itemRange(project, item.id)!
  const groups: Record<string, ReactNode> = {}
  let tabs: Array<[string, string, string[]]> = []

  if (track === 'video') {
    const clip = item as Clip
    const poster = props.media(clip.mediaId)?.poster
    const still = clip.still !== undefined
    groups.speed = still
      ? <Group key="speed" title="Freeze frame"><Slider label="Held for" value={Math.round(clipDuration(clip) * 10) / 10} min={0.5} max={10} step={0.1} unit="s" onChange={v => onChange({ out: v }, 'hold')} /></Group>
      : <Group key="speed" title="Speed"><Segmented label="Speed" options={[0.5, 1, 1.5, 2, 3]} value={clip.speed} format={v => `${v}×`} onChange={speed => onChange({ speed })} /><p className={c('note')} style={{ marginTop: 8 }}>The voice keeps its pitch.</p></Group>
    groups.volume = still ? null : (
      <Group key="volume" title="Sound">
        <Slider label="Volume" value={clip.volume} min={0} max={200} step={5} unit="%" onChange={volume => onChange({ volume }, 'volume')} />
        <button type="button" className={c('secondary block')} onClick={props.onDetach}><Icon icon={AudioLines} />Move sound to its own track</button>
      </Group>
    )
    groups.fade = <Group key="fade" title="Fade"><Switch label="Fade in from black" on={clip.fadeIn} onChange={fadeIn => onChange({ fadeIn })} /><Switch label="Fade out to black" on={clip.fadeOut} onChange={fadeOut => onChange({ fadeOut })} /></Group>
    groups.frame = (
      <Group key="frame">
        <Segmented label="Fit" options={['fill', 'fit'] as const} value={clip.fit} format={v => (v === 'fill' ? 'Fill' : 'Fit')} onChange={fit => onChange({ fit })} />
        <div style={{ height: 16 }} />
        <Slider label="Zoom" value={clip.zoom} min={100} max={300} unit="%" onChange={zoom => onChange({ zoom }, 'zoom')} />
        <Slider label="Left to right" value={clip.x} min={0} max={100} onChange={x => onChange({ x }, 'x')} />
        <Slider label="Top to bottom" value={clip.y} min={0} max={100} onChange={y => onChange({ y }, 'y')} />
        <Slider label="Rotate" value={clip.rotate} min={-180} max={180} unit="°" onChange={rotate => onChange({ rotate }, 'rotate')} />
        <Switch label="Mirror" on={clip.flip} onChange={flip => onChange({ flip })} />
        <h3 style={{ margin: '14px 0 10px' }}>Camera move</h3>
        <Segmented label="Camera move" options={['none', 'in', 'out', 'left', 'right'] as const} value={clip.motion} format={v => ({ none: 'Still', in: 'In', out: 'Out', left: 'Left', right: 'Right' })[v]} onChange={motion => onChange({ motion })} />
        <button type="button" className={c('secondary block')} style={{ marginTop: 14 }} onClick={() => onChange({ fit: 'fill', zoom: 100, x: 50, y: 50, rotate: 0, flip: false, motion: 'none' })}><Icon icon={RotateCw} />Reset framing</button>
      </Group>
    )
    groups.look = (
      <Group key="look">
        <div className={c('looks')}>
          {(Object.keys(LOOKS) as Array<Clip['look']>).map(id => (
            <button type="button" key={id} className={c(clip.look === id && 'on')} aria-pressed={clip.look === id} onClick={() => onChange({ look: id })}>
              <i style={{ backgroundImage: poster ? `url(${poster})` : undefined, filter: filterFor({ ...clip, look: id }) }} />{LOOKS[id].name}
            </button>
          ))}
        </div>
        <div style={{ height: 18 }} />
        <Slider label="Brightness" value={clip.brightness} min={50} max={150} unit="%" onChange={brightness => onChange({ brightness }, 'brightness')} />
        <Slider label="Contrast" value={clip.contrast} min={50} max={150} unit="%" onChange={contrast => onChange({ contrast }, 'contrast')} />
        <Slider label="Saturation" value={clip.saturation} min={0} max={200} unit="%" onChange={saturation => onChange({ saturation }, 'saturation')} />
      </Group>
    )
    groups.transition = <Group key="transition">{props.transitions}</Group>
    tabs = [['edit', 'Edit', ['speed', 'volume', 'fade']], ['frame', 'Frame', ['frame']], ['look', 'Look', ['look']]]
  } else if (track === 'text') {
    const text = item as TextItem
    groups.words = <Group key="words"><label className={c('field')}>Words<textarea rows={2} value={text.name} onChange={e => onChange({ name: e.target.value }, 'words')} /></label></Group>
    groups.style = (
      <Group key="style" title="Style">
        <StyleTiles current={text.style} onPick={style => onChange({ style, color: null })} />
        <h3 style={{ margin: '16px 0 10px' }}>Colour</h3>
        <div className={c('swatches')}>
          {TEXT_COLORS.map(hex => <button type="button" key={hex} aria-label={hex} className={c(text.color === hex && 'on')} style={{ background: hex }} onClick={() => onChange({ color: hex })} />)}
          <input type="color" aria-label="Custom colour" value={text.color ?? '#ffffff'} onChange={e => onChange({ color: e.target.value }, 'color')} />
        </div>
      </Group>
    )
    groups.size = (
      <Group key="size">
        <Slider label="Size" value={text.size} min={24} max={90} onChange={size => onChange({ size }, 'size')} />
        <Slider label="Left to right" value={Math.round(text.x)} min={5} max={95} unit="%" onChange={x => onChange({ x }, 'x')} />
        <Slider label="Height on screen" value={Math.round(text.y)} min={5} max={95} unit="%" onChange={y => onChange({ y }, 'y')} />
        <div className={c('field')}>Entrance<Segmented label="Entrance" options={['none', 'fade', 'pop', 'slide', 'type'] as const} value={text.anim} format={v => ({ none: 'None', fade: 'Fade', pop: 'Pop', slide: 'Slide', type: 'Type' })[v]} onChange={anim => onChange({ anim })} /></div>
      </Group>
    )
    tabs = [['edit', 'Style', ['words', 'style']], ['frame', 'Layout', ['size']]]
  } else if (track === 'over') {
    const over = item as Overlay
    groups.layout = (
      <Group key="layout" title="Layout">
        <Segmented label="Layout" options={['corner', 'full', 'free'] as const} value={over.mode} format={v => ({ corner: 'Corner', full: 'Full', free: 'Free' })[v]} onChange={mode => onChange({ mode })} />
        <div style={{ height: 16 }} />
        {over.mode === 'free' && (
          <>
            <Slider label="Size" value={over.scale} min={5} max={100} unit="%" onChange={scale => onChange({ scale }, 'scale')} />
            <Slider label="Left to right" value={Math.round(over.x)} min={0} max={100} unit="%" onChange={x => onChange({ x }, 'x')} />
            <Slider label="Top to bottom" value={Math.round(over.y)} min={0} max={100} unit="%" onChange={y => onChange({ y }, 'y')} />
          </>
        )}
        <Slider label="Opacity" value={over.opacity} min={0} max={100} unit="%" onChange={opacity => onChange({ opacity }, 'opacity')} />
        <p className={c('note')}>Plays over the video while the sound keeps going.</p>
      </Group>
    )
  } else {
    const sound = item as AudioItem
    groups.volume = (
      <Group key="volume" title="Sound">
        <Slider label="Volume" value={sound.volume} min={0} max={200} unit="%" onChange={volume => onChange({ volume }, 'volume')} />
        <Switch label="Fade in" on={sound.fadeIn} onChange={fadeIn => onChange({ fadeIn })} />
        <Switch label="Fade out" on={sound.fadeOut} onChange={fadeOut => onChange({ fadeOut })} />
        {track === 'music' && <Switch label="Lower while someone talks" on={sound.duck} onChange={duck => onChange({ duck })} />}
      </Group>
    )
  }

  const keys = Object.keys(groups).filter(k => groups[k])
  const single = keys.includes(props.tab) ? props.tab : keys[0]
  const tab = tabs.find(t => t[0] === props.tab) ?? tabs[0]
  const media = 'mediaId' in item ? props.media((item as Clip).mediaId) : undefined

  return (
    <>
      <div className={c('sheet-head')}>
        {narrow ? <h2>{SECTION_NAMES[single]}</h2> : (
          <div className={c('subject')}>
            {media?.poster && <span className={c('mini')} style={{ backgroundImage: `url(${media.poster})` }} />}
            <div><h2>{item.name}</h2><small>{clock(range.start)} to {clock(range.start + range.len)}, {range.len.toFixed(1)}s</small></div>
          </div>
        )}
        {close}
      </div>
      <div className={c('sheet-body')}>
        {narrow ? groups[single] : (
          <>
            {tab && (
              <div className={c('tabs')} role="tablist">
                {tabs.map(([id, name]) => <button type="button" key={id} role="tab" aria-selected={id === tab[0]} className={c(id === tab[0] && 'on')} onClick={() => props.onTab(id)}>{name}</button>)}
              </div>
            )}
            {(tab ? tab[2] : keys).map(k => groups[k])}
            <div className={c('actions')}>
              <button type="button" onClick={() => props.onAction('split')}><Icon icon={Scissors} />Split</button>
              <button type="button" onClick={() => props.onAction('duplicate')}><Icon icon={Copy} />Duplicate</button>
              <button type="button" onClick={() => props.onAction('delete')}><Icon icon={Trash2} />Delete</button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
