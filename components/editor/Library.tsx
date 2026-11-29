// The left panel: everything you can add to the video.

import { useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { AudioLines, Blend, Captions, Check, Film, Layers, Music, Pause, Play, Plus, Sparkles, SquarePlay, Type, Upload } from 'lucide-react'
import { MUSIC_LIBRARY, type MediaAsset, type Project, type TextStyle } from '@/lib/editor/model'
import type { LoadedMedia } from '@/lib/editor/media'
import { TRANSITIONS, type TransitionId } from '@/lib/editor/transitions'
import { ACCENT_SWATCHES, CTA_SUGGESTIONS, END_CARD_SECONDS, displayWebsite, type EndCardProps } from '@/lib/end-card'
import TransitionTiles from './TransitionTiles'
import { Icon, IconButton, Segmented, Slider, Switch, c, clock, type IconType } from './ui'

// Remotion's player is browser-only and heavy; load it with the outro panel.
const EndCardPreview = dynamic(() => import('@/components/EndCardPreview'), { ssr: false })

export type Tool = 'media' | 'text' | 'captions' | 'audio' | 'transitions' | 'outro' | 'ai'
export const TOOLS: Array<{ id: Tool; label: string; icon: IconType }> = [
  { id: 'media', label: 'Media', icon: Film },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'captions', label: 'Captions', icon: Captions },
  { id: 'audio', label: 'Audio', icon: Music },
  { id: 'transitions', label: 'Transitions', icon: Blend },
  { id: 'outro', label: 'Outro', icon: SquarePlay },
  { id: 'ai', label: 'AI', icon: Sparkles },
]

export const STYLE_NAMES: Record<TextStyle, string> = { outline: 'Outline', highlight: 'Highlight', label: 'Label', clean: 'Clean' }

export function StyleTiles({ current, onPick }: { current: TextStyle | null; onPick: (s: TextStyle) => void }) {
  return (
    <div className={c('grid')}>
      {(Object.keys(STYLE_NAMES) as TextStyle[]).map(s => (
        <button type="button" key={s} className={c('style-tile', `st-${s}`, current === s && 'on')} aria-label={`${STYLE_NAMES[s]} text`} aria-pressed={current === s} onClick={() => onPick(s)}>
          <em>{STYLE_NAMES[s]}</em>
        </button>
      ))}
    </div>
  )
}

export interface TransitionTarget { clipId: string; name: string; current: TransitionId; length: number; sound: boolean; from: string | null; to: string | null }

export interface LibraryProps {
  tool: Tool
  project: Project
  version: number
  media: (id: string) => LoadedMedia | undefined
  busy: { importing: number; captions: string | null; ai: boolean }
  captionError: string | null
  transition: TransitionTarget | null
  onFiles: (files: File[]) => void
  onAdd: (asset: MediaAsset) => void
  onOverlay: (asset: MediaAsset) => void
  onText: (style: TextStyle) => void
  onSticker: (emoji: string) => void
  onCaptions: (language: string) => void
  onAllCaptionStyle: (style: TextStyle) => void
  onMusic: (id: string) => void
  onUseSound: (asset: MediaAsset, track: 'voice' | 'music') => void
  onTransition: (id: TransitionId) => void
  onTransitionChange: (patch: { transitionLength?: number; transitionSound?: boolean }) => void
  onTransitionAll: () => void
  onTransitionPlay: () => void
  onOutro: (patch: Partial<NonNullable<Project['outro']>>) => void
  onOutroProps: (patch: Partial<EndCardProps>) => void
  outroProducts: Array<{ id: string; name: string }>
  outroReady: boolean // the brand details have been fetched
  onAddOutro: () => void
  onOutroProduct: (id: string) => void
  onAi: (instruction: string) => void
}

const LANGUAGES = [['auto', 'Detect it for me'], ['en', 'English'], ['fr', 'French'], ['es', 'Spanish'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['ar', 'Arabic'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ru', 'Russian'], ['hi', 'Hindi'], ['tr', 'Turkish'], ['nl', 'Dutch'], ['pl', 'Polish'], ['id', 'Indonesian']]
const STICKERS = ['🔥', '⭐', '💯', '🎉', '❤️', '👀', '✨', '😭']
const AI_EXAMPLES = ['Caption the whole video', 'Use glitch transitions', 'Make the opening faster', 'Fade out at the end']

export default function Library(props: LibraryProps) {
  const { tool, project, media, busy } = props
  const videoInput = useRef<HTMLInputElement>(null)
  const audioInput = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLAudioElement>(null)
  const [filter, setFilter] = useState<'all' | 'video' | 'image'>('all')
  const [language, setLanguage] = useState('auto')
  const [instruction, setInstruction] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const assets = Object.values(project.media)
  const pictures = assets.filter(a => a.kind !== 'audio' && (filter === 'all' || a.kind === filter))
  const sounds = assets.filter(a => a.kind === 'audio' && !MUSIC_LIBRARY.some(m => m.id === a.id))

  const pick = (files: FileList | null) => { if (files?.length) props.onFiles(Array.from(files)) }

  function listen(id: string, url: string) {
    const el = preview.current!
    if (playing === id) { el.pause(); return setPlaying(null) }
    el.src = url
    el.volume = 0.6
    void el.play().then(() => setPlaying(id)).catch(() => setPlaying(null))
  }

  if (tool === 'media') {
    return (
      <>
        <input ref={videoInput} type="file" accept="video/*,image/*,audio/*" multiple hidden onChange={e => { pick(e.target.files); e.target.value = '' }} />
        <button type="button" className={c('primary block')} style={{ marginTop: 4 }} onClick={() => videoInput.current?.click()}>
          <Icon icon={Upload} />{busy.importing ? 'Adding…' : 'Upload videos or images'}
        </button>
        {assets.length > 0 && (
          <div className={c('filters')}>
            {(['all', 'video', 'image'] as const).map(f => (
              <button type="button" key={f} className={c(filter === f && 'on')} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'video' ? 'Videos' : 'Images'}</button>
            ))}
          </div>
        )}
        <div className={c('grid media-grid')}>
          {pictures.map(a => {
            const poster = media(a.id)?.poster
            return (
              <div key={a.id} className={c('card')}>
                <div className={c('thumb')}>
                  <button type="button" className={c('add-main')} aria-label={`Add ${a.name} to the video`} onClick={() => props.onAdd(a)}>
                    {poster ? <img src={poster} alt="" /> : <span className={c('loading')} />}
                  </button>
                  <time>{a.kind === 'video' ? clock(a.duration).slice(0, -2) : 'Photo'}</time>
                  <div className={c('corner')}>
                    <button type="button" aria-label={`Put ${a.name} on top`} title="Put on top of the video" onClick={() => props.onOverlay(a)}><Icon icon={Layers} /></button>
                  </div>
                </div>
                <span>{a.name}</span>
              </div>
            )
          })}
        </div>
        <p className={c('note')} style={{ marginTop: 16 }}>
          {assets.length ? 'Tap a clip to add it to the end. The layers button puts it on top of what’s playing.' : 'Add files here, or drop them anywhere on the editor. They stay on this device.'}
        </p>
      </>
    )
  }

  if (tool === 'text') {
    return (
      <>
        <p className={c('note')} style={{ margin: '6px 0 14px' }}>Pick a style. It lands at the playhead, then drag it on the preview.</p>
        <StyleTiles current={null} onPick={props.onText} />
        <div className={c('label-row')}><h3>Stickers</h3></div>
        <div className={c('stickers')}>
          {STICKERS.map(s => <button type="button" key={s} onClick={() => props.onSticker(s)} aria-label={`Add ${s}`}>{s}</button>)}
        </div>
      </>
    )
  }

  if (tool === 'captions') {
    return (
      <>
        <div className={c('stack')}>
          <label className={c('field')}>Spoken language
            <select value={language} onChange={e => setLanguage(e.target.value)} disabled={!!busy.captions}>
              {LANGUAGES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </label>
          <button type="button" className={c('primary block')} disabled={!!busy.captions || !project.video.length} onClick={() => props.onCaptions(language)}>
            <Icon icon={Captions} />{busy.captions ?? 'Caption my video'}
          </button>
          {props.captionError && <p className={c('error')} role="alert">{props.captionError}</p>}
          <p className={c('note')}>Listens to your clips and voiceover. Each line lands on the text track, so you can fix a word or its timing.</p>
        </div>
        {project.text.length > 0 && (
          <>
            <div className={c('label-row')}><h3>Style for all text</h3></div>
            <StyleTiles current={project.text.every(t => t.style === project.text[0].style) ? project.text[0].style : null} onPick={props.onAllCaptionStyle} />
          </>
        )}
      </>
    )
  }

  if (tool === 'audio') {
    return (
      <>
        <audio ref={preview} onEnded={() => setPlaying(null)} hidden />
        <input ref={audioInput} type="file" accept="audio/*" hidden onChange={e => { pick(e.target.files); e.target.value = '' }} />
        <button type="button" className={c('primary block')} style={{ marginTop: 4 }} onClick={() => audioInput.current?.click()}>
          <Icon icon={Upload} />{busy.importing ? 'Adding…' : 'Upload voiceover or sound'}
        </button>
        <p className={c('note')} style={{ marginTop: 10 }}>Record on your phone or computer, add the file here, then choose Voice or Music.</p>
        {sounds.length > 0 && (
          <>
            <div className={c('label-row')}><h3>Your sounds</h3></div>
            <div className={c('stack')}>
              {sounds.map(a => (
                <div key={a.id} className={c('row-item')}>
                  <span className={c('art')}><Icon icon={AudioLines} /></span>
                  <span><b>{a.name}</b><small>{clock(a.duration)}</small></span>
                  <span className={c('row-actions')}>
                    <button type="button" className={c('text-btn')} onClick={() => props.onUseSound(a, 'voice')}>Voice</button>
                    <button type="button" className={c('text-btn')} onClick={() => props.onUseSound(a, 'music')}>Music</button>
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <div className={c('label-row')}><h3>Free music</h3></div>
        <div className={c('stack')}>
          {MUSIC_LIBRARY.map(m => {
            const used = project.music.some(x => x.mediaId === m.id)
            return (
              <div key={m.id} className={c('row-item')}>
                <button type="button" className={c('art')} aria-label={`${playing === m.id ? 'Stop' : 'Listen to'} ${m.name}`} onClick={() => listen(m.id, m.url)}><Icon icon={playing === m.id ? Pause : Play} /></button>
                <span><b>{m.name}</b><small>Free to use</small></span>
                <IconButton icon={used ? Check : Plus} label={used ? `Remove ${m.name}` : `Use ${m.name}`} on={used} onClick={() => props.onMusic(m.id)} />
              </div>
            )
          })}
        </div>
      </>
    )
  }

  if (tool === 'transitions') {
    const target = props.transition
    if (!target) return <p className={c('note')} style={{ marginTop: 6 }}>Add a second clip, then choose how one leads into the next.</p>
    return (
      <>
        <p className={c('note')} style={{ margin: '6px 0 14px' }}>How “{target.name}” leads into the next clip.</p>
        <TransitionTiles current={target.current} from={target.from} to={target.to} onPick={props.onTransition} />
        {target.current !== 'none' && (
          <div style={{ marginTop: 18 }}>
            <Slider label="Length" value={target.length} min={0.2} max={1.2} step={0.05} unit="s" onChange={v => props.onTransitionChange({ transitionLength: v })} />
            {TRANSITIONS.find(t => t.id === target.current)?.sound !== 'none' && <Switch label="Sound effect" on={target.sound} onChange={v => props.onTransitionChange({ transitionSound: v })} />}
            <div className={c('stack')} style={{ marginTop: 10 }}>
              <button type="button" className={c('secondary block')} onClick={props.onTransitionPlay}><Icon icon={Play} />Play it</button>
              <button type="button" className={c('secondary block')} onClick={props.onTransitionAll}>Use on every cut</button>
            </div>
          </div>
        )}
      </>
    )
  }

  if (tool === 'outro') {
    const outro = project.outro
    if (!outro) {
      if (!props.outroReady) return <p className={c('note')} style={{ marginTop: 6 }}>Loading your brand…</p>
      // Removed by undo or a fresh start: offer it again rather than forcing it back.
      return (
        <div className={c('stack')} style={{ marginTop: 4 }}>
          <button type="button" className={c('primary block')} onClick={props.onAddOutro}><Icon icon={Plus} />Add outro</button>
          <p className={c('note')}>A {END_CARD_SECONDS}s card with your brand, after the video.</p>
        </div>
      )
    }
    const p = outro.props
    return (
      <div className={c('stack')}>
        <Switch label={`Add a ${END_CARD_SECONDS}s outro`} on={outro.enabled} onChange={enabled => props.onOutro({ enabled })} />
        <div className={c('outro-preview', !outro.enabled && 'dim')}>
          <EndCardPreview props={{ ...p, logoUrl: outro.showLogo ? outro.logoUrl : null }} aspect={project.aspect} />
        </div>
        <label className={c('field')}>Product
          <select value={outro.productId ?? ''} onChange={e => props.onOutroProduct(e.target.value)}>
            <option value="">No picture</option>
            {props.outroProducts.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className={c('field')}>Brand name<input value={p.brandName} maxLength={40} onChange={e => props.onOutroProps({ brandName: e.target.value })} /></label>
        {outro.logoUrl && <Switch label="Show my logo instead of the name" on={outro.showLogo} onChange={showLogo => props.onOutro({ showLogo })} />}
        <label className={c('field')}>Headline<textarea rows={2} value={p.headline} maxLength={70} onChange={e => props.onOutroProps({ headline: e.target.value })} /></label>
        <label className={c('field')}>Offer, if you have one<input value={p.offer} maxLength={40} onChange={e => props.onOutroProps({ offer: e.target.value })} /></label>
        <label className={c('field')}>Button<input value={p.cta} maxLength={24} onChange={e => props.onOutroProps({ cta: e.target.value })} /></label>
        <div className={c('pills')}>
          {CTA_SUGGESTIONS[p.imageKind === 'screenshot' ? 'app' : 'physical'].map(x => <button type="button" key={x} className={c(p.cta === x && 'on')} onClick={() => props.onOutroProps({ cta: x })}>{x}</button>)}
        </div>
        <label className={c('field')}>Website<input value={p.website} maxLength={40} placeholder="yourbrand.com" onChange={e => props.onOutroProps({ website: e.target.value })} onBlur={e => props.onOutroProps({ website: displayWebsite(e.target.value) })} /></label>
        <div className={c('field')}>Colour
          <div className={c('swatches')}>
            {Array.from(new Set([p.accent.toUpperCase(), ...ACCENT_SWATCHES])).map(hex => <button type="button" key={hex} aria-label={hex} className={c(p.accent.toUpperCase() === hex && 'on')} style={{ background: hex }} onClick={() => props.onOutroProps({ accent: hex })} />)}
            <input type="color" aria-label="Custom colour" value={p.accent} onChange={e => props.onOutroProps({ accent: e.target.value.toUpperCase() })} />
          </div>
        </div>
        <Segmented label="Background" options={['dark', 'light'] as const} value={p.theme} format={v => (v === 'dark' ? 'Dark' : 'Light')} onChange={theme => props.onOutroProps({ theme })} />
      </div>
    )
  }

  return (
    <div className={c('stack')}>
      <label className={c('field')}>What should change?
        <textarea rows={4} value={instruction} placeholder="Cut the last 2 seconds and make the first line bigger" onChange={e => setInstruction(e.target.value)} />
      </label>
      <button type="button" className={c('primary block')} disabled={busy.ai || !instruction.trim() || !project.video.length} onClick={() => { props.onAi(instruction); setInstruction('') }}>
        <Icon icon={Sparkles} />{busy.ai ? 'Editing…' : 'Apply edit'}
      </button>
      {AI_EXAMPLES.map(x => <button type="button" key={x} className={c('secondary suggestion')} onClick={() => setInstruction(x)}>{x}</button>)}
      <p className={c('note')}>Every change it makes can be undone.</p>
    </div>
  )
}
