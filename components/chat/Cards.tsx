'use client'

// The cards Sicnorp shows in the chat. Each one is a small tool: it shows what
// will be made and its real cost, and only spends credits when the user
// presses its button. The calls are the same ones the tool pages make, so
// results land in the Library exactly as before.
//
// Run state (stage, frames, video url, library id) is written back onto the
// card via ctx.update, so it is saved with the chat and survives a reload: a
// render still going when you come back picks up polling where it left off.

import { shortName } from '@/components/ProductMenu'
import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Card } from '@/lib/sicnorp'
import type { Workspace, WsCreator, WsProduct } from '@/lib/sicnorp-workspace'
import { ugcPackageCost, SEEDANCE_CR_PER_SECOND } from '@/lib/ugc-pricing'
import { getSupabase } from '@/lib/auth'
import { canAccessMagi } from '@/lib/pov-access'
import { ELEVENLABS_VOICES } from '@/lib/elevenlabs'
import { NB_PRO_IMAGE_CR, SCENE_CREATE_CR, CREATOR_CREATE_CR, CREATOR_CREATE_NB2_CR } from '@/lib/image-pricing'
import { BRAND_FIELDS, CREATOR_TRAITS, MAX_PRODUCTS, type BrandField } from '@/lib/sicnorp'
import { AdTeardown } from '@/components/AdTeardown'
import { daysLive } from '@/lib/watchlist'
import { SicnorpMark } from './SicnorpMark'
import { SpyScanCard } from './SpyCard'

import { cleanOnScreen } from '@/lib/on-screen-text'
import { editorLink } from '@/lib/video-url'

export interface ProductImage { base64: string; mimeType: string; preview: string }

export interface CardCtx {
  product: string | null
  productImage: ProductImage | null
  update: (patch: Partial<Card>) => void
  say: (text: string, command?: string) => void
  note: (text: string, suggestions?: string[]) => void
  token: () => Promise<string | null>
  refreshCredits: () => void
  fresh: boolean
  /** The account: products, creators, scenes, latest ads (null while loading). */
  ws: Workspace | null
  reloadWs: () => void
}

export const IC = {
  check: 'M5 12l5 5 9-10',
  phone: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 17h2',
  image: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 15l5-5 4 4 3-3 6 6',
  video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM22 8l-6 4 6 4z',
  voice: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM5 10a7 7 0 0 0 14 0M12 19v3',
  text: 'M4 6h16M4 12h10M4 18h7',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  plan: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h18M8 2v4M16 2v4',
  spy: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  copy: 'M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15V5a2 2 0 0 1 2-2h10',
  dl: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  redo: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  cut: 'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0',
}
export const Svg = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
)

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

// A saved product's photo, read in the browser and sent like an attached one.
async function urlToBase64(url: string): Promise<{ base64: string; mimeType: string }> {
  const r = await fetch(url)
  if (!r.ok) throw new Error('photo fetch failed')
  const blob = await r.blob()
  const dataUrl: string = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(blob) })
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType: blob.type || 'image/jpeg' }
}

/* ── Which products are in it ──────────────────────────────────────────── */

type WithProducts = { productId?: string; moreProductIds?: string[]; productsPicked?: boolean }

/** The products on a card, main one first. A photo attached to the chat is the
 *  main product until the user picks on the card. */
function productsOf(card: WithProducts, ctx: CardCtx) {
  const find = (id?: string) => ctx.ws?.products.find(p => p.id === id)
  const attached = !card.productsPicked && ctx.productImage ? ctx.productImage : null
  const more = (card.moreProductIds ?? []).map(find).filter((p): p is WsProduct => !!p?.photo)
  const first = attached ? undefined : find(card.productId)
  // A main product without a photo can't stand next to others.
  const saved = [...(first && (first.photo || !more.length) ? [first] : []), ...more]
  return { attached, saved, main: attached ? undefined : saved[0], more: attached ? saved : saved.slice(1) }
}

function ProductPicker({ card, ctx, onPick }: { card: WithProducts; ctx: CardCtx; onPick: (patch: WithProducts, main?: WsProduct) => void }) {
  const { attached, saved } = productsOf(card, ctx)
  const ids = saved.filter(p => p.photo).map(p => p.id)
  const count = ids.length + (attached ? 1 : 0)
  const set = (next: string[], keepPhoto: boolean) => {
    if (keepPhoto) onPick({ productId: card.productId, moreProductIds: next.length ? next : undefined, productsPicked: undefined })
    else onPick({ productId: next[0], moreProductIds: next.length > 1 ? next.slice(1) : undefined, productsPicked: true }, ctx.ws?.products.find(p => p.id === next[0]))
  }
  return (
    <div className="sx-prods">
      <div className="sx-prods-g">
        {attached ? (
          <button type="button" className="on" aria-pressed disabled={!ids.length} title={ids.length ? 'Leave out' : 'Pick another product first'} onClick={() => set(ids, false)}>
            <span><img src={attached.preview} alt="" />{/* eslint-disable-line @next/next/no-img-element */}<b>1</b></span><em>Your photo</em>
          </button>
        ) : null}
        {ctx.ws?.products.map(p => {
          const at = ids.indexOf(p.id)
          const on = at >= 0
          const off = !p.photo || (on ? count === 1 : count >= MAX_PRODUCTS)
          return (
            <button key={p.id} type="button" className={on ? 'on' : ''} aria-pressed={on} disabled={off}
              title={!p.photo ? `${p.name}: add a photo in Products first` : p.name}
              onClick={() => set(on ? ids.filter(x => x !== p.id) : [...ids, p.id], !!attached)}>
              <span>{p.photo ? <img src={p.photo} alt="" loading="lazy" /> : null}{/* eslint-disable-line @next/next/no-img-element */}{on ? <b>{at + 1 + (attached ? 1 : 0)}</b> : null}</span>
              <em>{shortName(p.name)}</em>
            </button>
          )
        })}
      </div>
      <p>{`Pick up to ${MAX_PRODUCTS}. Number 1 comes first.`} <Link className="sx-lnk" href="/generate/products">Add a product</Link></p>
    </div>
  )
}

/** The account's own AI creators, by portrait. */
function CreatorPicker({ ctx, value, none, onPick }: { ctx: CardCtx; value?: string; none: string; onPick: (c?: WsCreator) => void }) {
  return (
    <div className="sx-prods">
      <div className="sx-prods-g">
        <button type="button" className={value ? '' : 'on'} aria-pressed={!value} onClick={() => onPick(undefined)}>
          <span className="sx-none"><Svg d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" /></span><em>{none}</em>
        </button>
        {ctx.ws?.creators.map(c => (
          <button key={c.id} type="button" className={value === c.id ? 'on' : ''} aria-pressed={value === c.id} title={[c.name, c.niche].filter(Boolean).join(' · ')} onClick={() => onPick(c)}>
            <span className="sx-face">{c.portrait ? <img src={c.portrait} alt="" loading="lazy" /> : null}{/* eslint-disable-line @next/next/no-img-element */}</span>
            <em>{c.name}</em>
          </button>
        ))}
      </div>
      <p><Link className="sx-lnk" href="/influencers">Create a creator</Link></p>
    </div>
  )
}

function ProductThumbs({ card, ctx }: { card: WithProducts; ctx: CardCtx }) {
  const { attached, saved } = productsOf(card, ctx)
  const pics = [...(attached ? [attached.preview] : []), ...saved.map(p => p.photo).filter((u): u is string => !!u)]
  // eslint-disable-next-line @next/next/no-img-element
  return pics.length ? <span className="sx-thumbs">{pics.map((u, i) => <img key={i} src={u} alt="" />)}</span> : null
}

export async function api<T>(ctx: CardCtx, url: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const token = await ctx.token()
  if (!token) throw new Error('Please sign in again.')
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: unknown = {}
  try { data = text ? JSON.parse(text) : {} } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (data as { error?: string }).error
    if (res.status === 402) throw new Error(msg || 'Not enough credits for this one.')
    throw new Error(msg || `Something went wrong (${res.status}). Nothing was charged.`)
  }
  return data as T
}

export function Head({ icon, title, tag, progress }: { icon: string; title: string; tag?: string; progress?: number }) {
  return (
    <div className="sx-ch sx-st">
      <span className="sx-ico"><Svg d={icon} /></span>{title}
      {tag ? <span className="sx-tag">{tag}</span> : null}
      {progress !== undefined ? <span className="sx-bar" style={{ width: `${progress}%` }} /> : null}
    </div>
  )
}

export function Step({ state, label, meta }: { state: 'todo' | 'run' | 'done'; label: string; meta?: string }) {
  return (
    <div className={`sx-step ${state === 'todo' ? '' : state}`}>
      <span className="sx-dot">{state === 'done' ? <Svg d={IC.check} /> : null}</span>{label}<em>{meta}</em>
    </div>
  )
}

function Media({ src, sq, label, children }: { src: string; sq?: boolean; label?: string; children?: React.ReactNode }) {
  const [ready, setReady] = useState(false)
  const isVideo = /\.(mp4|mov|webm)(\?|#|$)/i.test(src)
  return (
    <div className={`sx-fr${sq ? ' sq' : ''}${ready ? ' in' : ' sk'}`}>
      {isVideo
        ? <video src={src} muted playsInline preload="metadata" onLoadedData={() => setReady(true)} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={src} alt="" onLoad={() => setReady(true)} />}
      {label ? <b>{label}</b> : null}
      {children ? <div className="ov">{children}</div> : null}
    </div>
  )
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="sx-btn ghost act" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400) }).catch(() => {}) }}>
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

/* ── Quick choices ─────────────────────────────────────────────────────── */

function Questions({ card, ctx }: { card: Extract<Card, { type: 'questions' }>; ctx: CardCtx }) {
  const [sel, setSel] = useState<Record<string, string>>(card.answered ?? {})
  const done = !!card.answered
  const all = card.questions.every(q => sel[q.id])
  const submit = (answers: Record<string, string>) => {
    setSel(answers)
    ctx.update({ answered: answers })
    ctx.say(card.questions.map(q => answers[q.id]).filter(Boolean).join(' · '))
  }
  const picks = () => Object.fromEntries(card.questions.map(q => [q.id, sel[q.id] || (q.options.find(o => o.recommended) ?? q.options[0]).label]))
  return (
    <div className="sx-card">
      <div className="sx-cb">
        {card.questions.map((q, qi) => (
          <div className="sx-q sx-st" style={{ '--i': qi } as React.CSSProperties} key={q.id}>
            <label>{q.label}</label>
            <div className="sx-opts">
              {q.options.map(o => (
                <button key={o.label} disabled={done} className={`sx-opt${sel[q.id] === o.label ? ' on' : ''}`} onClick={() => setSel(s => ({ ...s, [q.id]: o.label }))}>
                  <span className="sx-ck"><Svg d={IC.check} /></span>{o.label}{o.recommended ? <span className="sx-pick">my pick</span> : null}
                </button>
              ))}
            </div>
          </div>
        ))}
        {card.tip ? <div className="sx-tip sx-st" style={{ '--i': 3 } as React.CSSProperties}><Svg d={IC.bulb} /><span>{card.tip}</span></div> : null}
      </div>
      {!done ? (
        <div className="sx-cf sx-st" style={{ '--i': 4 } as React.CSSProperties}>
          <button className="sx-btn pri" disabled={!all} onClick={() => submit(sel)}>Show the plan</button>
          <button className="sx-lnk" onClick={() => submit(picks())}>Go with your picks <span>→</span></button>
        </div>
      ) : null}
    </div>
  )
}

/* ── UGC video ad: plan → frames → pick → animate → render ─────────────── */

const AD_RES = '1080p' as const
type AdEngine = 'seedance-2' | 'magi-2'
const ENGINE_LABEL: Record<AdEngine, string> = { 'seedance-2': 'Seedance 2.0', 'magi-2': 'MAGI-2' }

// Whether this account may pick MAGI-2 (admin-only until it's opened up).
function useMagiAccess(): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return
    supabase.auth.getSession().then((res: { data: { session: { user?: { email?: string | null } } | null } }) => {
      setOk(canAccessMagi(res.data.session?.user?.email ?? null))
    })
  }, [])
  return ok
}

interface AnimateRes { contentId?: string | null; components?: { video?: { videoUrl?: string } }; creditDeducted?: number }
interface ActiveRes { renders?: { id: string; status: string; videoUrl?: string }[] }

function AdPlan({ card, ctx }: { card: Extract<Card, { type: 'ad-plan' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const magiOk = useMagiAccess()
  const ps2 = card.look === 'ps2' && magiOk   // the PS2 video needs MAGI-2's references
  const engine: AdEngine = (ps2 || card.engine === 'magi-2') && magiOk ? 'magi-2' : 'seedance-2'
  const cost = ugcPackageCost(card.duration, AD_RES, engine)
  const beatsRef = useRef<HTMLUListElement>(null)
  const [busy, setBusy] = useState(false)
  const male = /\b(man|male|guy|homme)\b/i.test(card.creator) && !/woman/i.test(card.creator)

  // Read the beats back from the page, so edits typed into them are kept.
  const readBeats = () => {
    const lis = beatsRef.current ? [...beatsRef.current.querySelectorAll('li')] : []
    if (!lis.length) return card.beats
    return card.beats.map((b, i) => ({ ...b, line: (lis[i]?.querySelector('[data-line]') as HTMLElement | null)?.innerText.trim() || b.line }))
  }
  // Tagged like every other script, so the video keeps each line in its moment.
  const script = (beats = card.beats) => beats.filter(b => b.line.trim())
    .map(b => `[${b.time}]\n(${b.action})\n"${b.line.trim().replace(/^["“]|["”]$/g, '')}"`).join('\n\n')
  const direction = (beats = card.beats) => [
    `Creator: ${card.creator}. It is the person in the picture, even if an action below says he or she.`, card.scene ? `Scene: ${card.scene}.` : '', card.angle ? `Angle: ${card.angle}.` : '',
    ...beats.map(b => `${b.time}: ${b.action}`),
    card.onScreen ? 'No text, captions or subtitles in the picture: they are added afterwards.' : '',
  ].filter(Boolean).join('\n')

  // Rewrites one line of on-screen text; emptied, it goes.
  const setLine = (i: number, words: string) => {
    const o = card.onScreen
    if (!o || o.lines[i]?.text === words.trim()) return
    ctx.update({ onScreen: cleanOnScreen({ ...o, lines: o.lines.map((l, n) => (n === i ? { ...l, text: words } : l)) }, card.duration) ?? undefined })
  }

  const creatorRow = card.creatorId ? ctx.ws?.creators.find(c => c.id === card.creatorId) : undefined
  const sceneRow = card.sceneId ? ctx.ws?.scenes.find(x => x.id === card.sceneId) : undefined
  const prods = productsOf(card, ctx)
  // The attached photo is named by the card; saved products by their own name.
  const names = [prods.main && (card.productsPicked || prods.more.length) ? prods.main.name : card.productName, ...prods.more.map(p => p.name)]
  const [swap, setSwap] = useState(false)
  // Until a frame is animated, the cast and products can change; frames already
  // made show the old choice, so they go.
  const editable = stage === 'idle' || stage === 'error' || (stage === 'pick' && !busy)
  const redoFrames = stage === 'pick' ? { stage: 'idle' as const, frames: undefined, picked: undefined, sheetUrl: undefined, error: undefined } : {}
  const setCreator = (c?: WsCreator) => {
    if (c?.id === card.creatorId) return
    // The actions may name the old creator.
    const old = creatorRow?.name.trim()
    const to = c ? c.name.trim().split(/\s+/)[0] : 'The creator'
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rename = (t: string) => old
      ? t.replace(new RegExp(`(?<![\\p{L}])(?:${esc(old)}|${esc(old.split(/\s+/)[0])})(?![\\p{L}])`, 'gu'), to) : t
    ctx.update({ ...redoFrames, creatorId: c?.id, creator: c?.name ?? 'A new face that fits', beats: readBeats().map(b => ({ ...b, action: rename(b.action) })) })
  }
  const [picking, setPicking] = useState(false)
  // True once the choice no longer matches what the script was written for.
  const [changed, setChanged] = useState(false)

  // The photo the user attached wins; otherwise the saved product's own photo.
  const productBits = async () => {
    let img = prods.attached ? { base64: prods.attached.base64, mimeType: prods.attached.mimeType } : null
    if (!img && prods.main?.photo) img = await urlToBase64(prods.main.photo).catch(() => null)
    if (!img && prods.more.length) throw new Error(`The photo of ${names[0]} could not be loaded. Nothing was charged; try again.`)
    return {
      productName: names[0],
      productDescription: card.productDescription || names[0],
      productImageBase64: img?.base64,
      productImageMimeType: img?.mimeType,
      moreProductIds: prods.more.length ? prods.more.map(p => p.id) : undefined,
    }
  }

  async function makeFrames() {
    const beats = readBeats()
    ctx.update({ beats, stage: 'frames', error: undefined, frames: undefined, picked: undefined, sheetUrl: undefined })
    setBusy(true)
    try {
      const data = await api<{ frames?: unknown[]; sheetUrl?: string }>(ctx, '/api/ugc/hero-frames', {
        ...(await productBits()),
        influencerId: card.creatorId,
        sceneId: card.sceneId,
        avatarGender: male ? 'Male' : 'Female',
        aspectId: 'portrait',
        videoDirection: direction(beats),
        script: script(beats),
        resolution: AD_RES,
        engine,
        ...(ps2 ? { look: 'ps2', scene: card.scene, persona: card.creatorId ? undefined : `${card.creator}, ${male ? 'a man' : 'a woman'}` } : {}),
      })
      const frames = (data.frames ?? []).map(f => typeof f === 'string' ? f : (f as { url?: string })?.url).filter((u): u is string => !!u)
      if (!frames.length) throw new Error('No frames came back. Nothing was charged; try again.')
      ctx.update({ beats, stage: 'pick', frames, sheetUrl: data.sheetUrl })
      // One PS2 picture still waits for a click: the sheet has to be on the card first.
      if (frames.length === 1 && !ps2) void animate(frames[0], beats)
    } catch (e) {
      ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Frames failed' })
    } finally { setBusy(false) }
  }

  async function animate(frame: string, beats = card.beats) {
    ctx.update({ stage: 'animating', picked: frame, error: undefined })
    setBusy(true)
    try {
      const data = await api<AnimateRes>(ctx, '/api/ugc/animate', {
        ...(await productBits()),
        selectedFrameUrl: frame,
        script: script(beats),
        ugcType: 'image-with-voiceover',
        duration: card.duration,
        benefits: card.productDescription,
        callToAction: 'Shop now',
        avatarGender: male ? 'Male' : 'Female',
        customInstructions: direction(beats),
        videoDirection: direction(beats),
        language: 'English',
        aspect: 'portrait',
        resolution: AD_RES,
        engine,
        voiceId: engine === 'magi-2' ? card.voiceId : undefined,
        onScreen: card.onScreen,
        ...(ps2 ? { look: 'ps2', sheetUrl: card.sheetUrl, scene: card.scene } : {}),
      })
      ctx.refreshCredits()
      const url = data.components?.video?.videoUrl
      if (url) { ctx.update({ stage: 'done', videoUrl: url, contentId: data.contentId ?? undefined, creditsUsed: data.creditDeducted }); finished() }
      else ctx.update({ stage: 'rendering', contentId: data.contentId ?? undefined, creditsUsed: data.creditDeducted })
    } catch (e) {
      ctx.update({ stage: 'pick', error: e instanceof Error ? e.message : 'Video failed' })
    } finally { setBusy(false) }
  }

  function finished() {
    ctx.note(
      `It's ready, and it's in your Library.${card.onScreen ? ' **Open it with its text**: the words are already placed, so check them and export. My advice: **post that version first**' : ' My advice: **post this one as is first**'}, then change one thing at a time so you know what worked. I'd start with the hook, because that's what decides if people keep watching.`,
      ['3 hooks to test against this one', 'Captions for TikTok and Instagram', 'Product photos for the shop page', 'When should I post this?'],
    )
  }

  // Follow the render until it finishes (also after a reload).
  useEffect(() => {
    if (stage !== 'rendering' || !card.contentId) return
    let stop = false
    ;(async () => {
      for (let i = 0; i < 120 && !stop; i++) {
        await wait(i === 0 ? 4000 : 10000)
        if (stop) return
        try {
          await api(ctx, '/api/ugc/renders/reconcile', {}).catch(() => null)
          const data = await api<ActiveRes>(ctx, '/api/ugc/renders/active')
          const r = data.renders?.find(x => x.id === card.contentId)
          if (r?.status === 'completed' && r.videoUrl) { if (!stop) { ctx.update({ stage: 'done', videoUrl: r.videoUrl }); finished() } return }
          if (r?.status === 'failed') { ctx.update({ stage: 'error', error: 'The render failed. Your credits were refunded.' }); ctx.refreshCredits(); return }
        } catch { /* keep polling */ }
      }
    })()
    return () => { stop = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, card.contentId])

  // A request that was cut off by leaving the page can't be resumed.
  useEffect(() => {
    if (!busy && !ctx.fresh && (stage === 'frames' || stage === 'animating')) {
      ctx.update({ stage: stage === 'frames' ? 'idle' : 'pick', error: stage === 'animating' ? 'This was interrupted. If the video had started, it will show up in your Library.' : 'This was interrupted. Nothing was charged.' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const running = stage !== 'idle' && stage !== 'error'
  const progress = { idle: 0, frames: 18, pick: 40, animating: 55, rendering: 78, done: 100, error: 0 }[stage]
  const mood = stage === 'done' ? 'happy' : stage === 'pick' ? 'idle' : 'work'
  const status = {
    frames: ps2 ? ['Building your game scene', 'The character, the place, then two pictures with three shots each.'] : ['Making your frames', 'Two starting frames, so you can pick the best one.'],
    pick: ps2 ? ['Pick a picture', 'The video cuts between its three shots. Pictures are free.'] : ['Pick a frame', 'Choose the one that looks most real. Frames are free.'],
    animating: ['Starting the video', 'Sending your frame and script.'],
    rendering: ['Animating and adding the voice', 'Usually about 2 to 4 minutes. You can keep chatting.'],
    done: ['All done', 'Script, frames, video.'],
    error: ['', ''], idle: ['', ''],
  }[stage]

  return (
    <div className="sx-card">
      <Head icon={IC.phone} title={card.variant ? `Video ad · ${card.variant}` : 'UGC video ad'} tag={`${card.duration}s · 9:16`} progress={running ? progress : undefined} />
      {stage !== 'done' ? (
        <>
          <dl className="sx-spec">
            <dt className="sx-st" style={{ '--i': 1 } as React.CSSProperties}>{names.length > 1 ? 'Products' : 'Product'}</dt>
            <dd className="sx-st sx-cast" style={{ '--i': 1 } as React.CSSProperties}>
              <ProductThumbs card={card} ctx={ctx} />
              <span title={names.join(', ')}>{names.length > 1 ? names.map(shortName).join(', ') : names[0]}</span>
              {ctx.ws && ctx.ws.products.length > 0 && editable ? (
                <button type="button" className="sx-lnk" aria-expanded={picking} onClick={() => setPicking(v => !v)}>{picking ? 'Done' : names.length > 1 ? 'Change' : 'Add or change'}</button>
              ) : null}
            </dd>
            {picking && ctx.ws && editable ? (
              <dd style={{ gridColumn: '1 / -1', padding: 0 }}>
                <ProductPicker card={card} ctx={ctx} onPick={(patch, main) => {
                  setChanged(true)
                  ctx.update({ ...redoFrames, ...patch, ...(main && main.id !== prods.main?.id ? { productName: main.name, productDescription: main.description } : {}) })
                }} />
              </dd>
            ) : null}
            {changed && editable ? (
              <dd className="sx-note" style={{ gridColumn: '1 / -1' }}>
                The script was written before you changed the products. <button type="button" className="sx-lnk" onClick={() => {
                  setPicking(false); setChanged(false)
                  ctx.say(`Rewrite ad${card.variant ? ` ${card.variant}` : ''} to show ${names.length > 1 ? `these products, in this order: ${names.join(', ')}` : names[0]}. Keep the creator, scene and length.`)
                }}>Ask Sicnorp to rewrite it</button>
              </dd>
            ) : null}
            <dt className="sx-st" style={{ '--i': 2 } as React.CSSProperties}>Creator</dt>
            <dd className="sx-st sx-cast" style={{ '--i': 2 } as React.CSSProperties}>
              {creatorRow?.portrait ? <img src={creatorRow.portrait} alt="" /> : null /* eslint-disable-line @next/next/no-img-element */}
              <span>{card.creator}{!sceneRow && card.scene ? `, ${card.scene}` : ''}</span>
              {ctx.ws && ctx.ws.creators.length > 0 && editable ? (
                <button type="button" className="sx-lnk" aria-expanded={swap} onClick={() => setSwap(v => !v)}>{swap ? 'Done' : 'Change'}</button>
              ) : null}
            </dd>
            {swap && ctx.ws && editable ? (
              <dd style={{ gridColumn: '1 / -1', padding: 0 }}>
                <CreatorPicker ctx={ctx} value={card.creatorId} none="New face" onPick={setCreator} />
              </dd>
            ) : null}
            {sceneRow ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Scene</dt>
              <dd className="sx-st sx-cast" style={{ '--i': 3 } as React.CSSProperties}>
                {sceneRow.image ? <img src={sceneRow.image} alt="" className="sq" /> : null /* eslint-disable-line @next/next/no-img-element */}
                <span>{sceneRow.name}</span>
              </dd>
            </> : null}
            {card.angle ? <><dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Angle</dt><dd className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>{card.angle}</dd></> : null}
            {card.onScreen ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Text</dt>
              <dd className="sx-st sx-ost" style={{ '--i': 3 } as React.CSSProperties}>
                {card.onScreen.lines.map((l, i) => (
                  <div key={`${i}-${l.text}`}>
                    <span contentEditable={!running} suppressContentEditableWarning spellCheck aria-label="Text on screen" onBlur={e => setLine(i, e.currentTarget.innerText)}>{l.text}</span>
                    <small>{l.from}–{l.to}s</small>
                    {!running ? <button type="button" className="sx-lnk" aria-label={`Remove “${l.text}”`} onClick={() => setLine(i, '')}>Remove</button> : null}
                  </div>
                ))}
                {card.onScreen.subtitles ? (
                  <div>
                    <span>Subtitles</span><small>as they speak</small>
                    {!running ? <button type="button" className="sx-lnk" aria-label="Remove subtitles" onClick={() => ctx.update({ onScreen: cleanOnScreen({ lines: card.onScreen?.lines }, card.duration) ?? undefined })}>Remove</button> : null}
                  </div>
                ) : null}
              </dd>
            </> : null}
            {magiOk ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Look</dt>
              <dd className="sx-st sx-eng" style={{ '--i': 3 } as React.CSSProperties}>
                {([undefined, 'ps2'] as const).map(l => (
                  <button key={l ?? 'real'} type="button" className={(ps2 ? 'ps2' : undefined) === l ? 'on' : ''} aria-pressed={(ps2 ? 'ps2' : undefined) === l} disabled={!editable}
                    onClick={() => { if ((ps2 ? 'ps2' : undefined) !== l) ctx.update({ ...redoFrames, beats: readBeats(), look: l }) }}>
                    {l ? 'PS2 game' : 'Real life'}
                  </button>
                ))}
              </dd>
            </> : null}
            {magiOk ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Engine</dt>
              <dd className="sx-st sx-eng" style={{ '--i': 3 } as React.CSSProperties}>
                {(ps2 ? ['magi-2'] as const : ['seedance-2', 'magi-2'] as const).map(e => (
                  <button key={e} type="button" className={engine === e ? 'on' : ''} disabled={running}
                    onClick={() => ctx.update({ engine: e })}>
                    {ENGINE_LABEL[e]} <small>{ugcPackageCost(card.duration, AD_RES, e)} cr</small>
                  </button>
                ))}
              </dd>
            </> : null}
            {engine === 'magi-2' ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Voice</dt>
              <dd className="sx-st sx-eng" style={{ '--i': 3 } as React.CSSProperties}>
                <button type="button" className={card.voiceId ? '' : 'on'} aria-pressed={!card.voiceId} disabled={running} onClick={() => ctx.update({ voiceId: undefined })}>MAGI&apos;s own</button>
                {ELEVENLABS_VOICES.map(v => (
                  <button key={v.id} type="button" className={card.voiceId === v.id ? 'on' : ''} aria-pressed={card.voiceId === v.id} title={`ElevenLabs. ${v.description}`} disabled={running}
                    onClick={() => ctx.update({ voiceId: v.id })}>
                    {v.name} <small>{v.accent}</small>
                  </button>
                ))}
                {card.voiceId ? <small style={{ flexBasis: '100%', color: 'var(--ink-mute)' }}>ElevenLabs voice. The face and product can change a little more than with MAGI&apos;s own.</small> : null}
              </dd>
            </> : null}
          </dl>
          <ul className="sx-beats" ref={beatsRef}>
            {card.beats.map((b, i) => (
              <li key={i} className="sx-st" style={{ '--i': 4 + i } as React.CSSProperties}>
                <span>{b.time}</span>
                <div>
                  {b.action ? <span className="act">{b.action}</span> : null}
                  <span data-line contentEditable={!running} suppressContentEditableWarning spellCheck>{b.line}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {running ? (
        <div className="sx-cb" style={{ borderTop: stage === 'done' ? 0 : '1px solid var(--border)' }}>
          <div className="sx-work">
            <SicnorpMark size={40} mood={mood} />
            <div key={stage}><b>{status[0]}</b>{status[1]}</div>
          </div>
          {stage !== 'done' ? (
            <div className="sx-steps">
              <Step state="done" label="Script" meta="done" />
              <Step state={stage === 'frames' ? 'run' : 'done'} label="Starting frames" meta={stage === 'frames' ? (ps2 ? '~1 min' : '~30 s') : 'done'} />
              <Step state={stage === 'animating' || stage === 'rendering' ? 'run' : 'todo'} label="Animate and voice" meta={stage === 'rendering' ? '~3 min' : ''} />
            </div>
          ) : null}
          {stage === 'frames' ? <div className={`sx-grid two${ps2 ? ' wide' : ''}`} style={{ marginTop: 14 }}><div className="sx-fr sk" /><div className="sx-fr sk" /></div> : null}
          {(stage === 'pick' || stage === 'animating' || stage === 'rendering') && card.frames?.length ? (
            <div className={`sx-grid two${ps2 ? ' wide' : ''}`} style={{ marginTop: 14 }}>
              {card.frames.map((f, i) => stage === 'pick' ? (
                <button key={f} className="sx-fr" onClick={() => animate(f)} disabled={busy} aria-label={`Use frame ${i + 1}`}>
                  <MediaInner src={f} label={`${i + 1}`} />
                </button>
              ) : (
                <div key={f} className={`sx-fr in${card.picked === f ? ' picked' : ''}`} style={{ opacity: card.picked === f ? 1 : .35, transition: 'opacity .4s' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f} alt="" /><b>{i + 1}</b>
                </div>
              ))}
            </div>
          ) : null}
          {stage === 'done' && card.videoUrl ? (
            <div className="sx-vid" style={{ border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
              <div className="player"><video src={card.videoUrl} controls playsInline autoPlay muted loop /></div>
              <div className="side">
                <div className="t">{card.productName}{card.angle ? ` · ${card.angle}` : ''}</div>
                <div className="sx-note">{card.duration}s · 9:16 · {card.creator}{card.creditsUsed ? ` · ${card.creditsUsed} credits used` : ''}</div>
                <div className="row" style={{ marginTop: 6 }}>
                  <a className="sx-btn pri" href={card.videoUrl} download target="_blank" rel="noreferrer"><Svg d={IC.dl} />Download</a>
                  <Link className="sx-btn" href={editorLink(card.videoUrl, card.contentId)}><Svg d={IC.cut} />{card.onScreen ? 'Open with text' : 'Open in editor'}</Link>
                </div>
                <div className="row">
                  <button className="sx-btn" onClick={() => ctx.say('Captions for TikTok and Instagram for this ad', 'social')}>Captions</button>
                  <button className="sx-btn" onClick={() => ctx.say('Make a second version with a different hook')}><Svg d={IC.redo} />New version</button>
                </div>
                <div className="sx-ok"><Svg d={IC.check} />Saved to Library</div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {card.error ? <div className="sx-cb sx-err" style={{ borderTop: '1px solid var(--border)', paddingTop: 12, paddingBottom: 12 }}>{card.error}</div> : null}

      {stage === 'idle' || stage === 'error' ? (
        <div className="sx-cf sx-st" style={{ '--i': 9 } as React.CSSProperties}>
          <button className="sx-btn pri" onClick={makeFrames} disabled={busy}>Make it <small>{cost} cr</small></button>
          <button className="sx-btn ghost" onClick={() => ctx.say('Change something in this plan: ')}>Change something</button>
          <Link className="sx-lnk" href="/generate/ugc">Open in UGC builder <span>→</span></Link>
        </div>
      ) : stage === 'pick' ? (
        <div className="sx-cf">
          <span className="sx-note">Click a frame to animate it. That&apos;s when the {cost} credits are used.</span>
          <button className="sx-btn ghost" style={{ marginLeft: 'auto' }} onClick={makeFrames} disabled={busy}><Svg d={IC.redo} />New frames</button>
        </div>
      ) : null}
    </div>
  )
}

function MediaInner({ src, label }: { src: string; label?: string }) {
  const [ready, setReady] = useState(false)
  return (
    <span className={`sx-fr${ready ? ' in' : ' sk'}`} style={{ position: 'absolute', inset: 0, borderRadius: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" onLoad={() => setReady(true)} />
      {label ? <b>{label}</b> : null}
    </span>
  )
}

/* ── Photos ────────────────────────────────────────────────────────────── */

const PHOTO_CR = NB_PRO_IMAGE_CR // premium image at 2K, same as content/generate/image

function Photos({ card, ctx }: { card: Extract<Card, { type: 'photos' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const [prompt, setPrompt] = useState(card.prompt)
  const cost = card.count * PHOTO_CR
  const prods = productsOf(card, ctx)
  const [picking, setPicking] = useState(false)
  const [casting, setCasting] = useState(false)
  const creator = card.creatorId ? ctx.ws?.creators.find(c => c.id === card.creatorId) : undefined
  const names = [...(prods.attached ? ['your photo'] : []), ...prods.saved.filter(p => p.photo).map(p => p.name)]
  async function make() {
    ctx.update({ prompt, typed: card.typed || prompt.trim() !== card.prompt.trim() || undefined, stage: 'frames', error: undefined })
    try {
      const data = await api<{ images?: string[]; creditDeducted?: number }>(ctx, '/api/content/generate/image', {
        prompt, ratio: card.ratio, quantity: card.count, style: 'realistic',
        // Sicnorp already wrote the prompt; only words typed over it need reading.
        understand: prompt.trim() !== card.prompt.trim() || card.typed || undefined,
        influencerId: creator?.id,
        creatorRequired: !!creator || undefined,
        studioProductId: prods.main?.photo ? prods.main.id : undefined,
        moreProductIds: prods.more.length ? prods.more.map(p => p.id) : undefined,
        userRefImages: prods.attached ? [{ base64: prods.attached.base64, mimeType: prods.attached.mimeType }] : undefined,
      })
      ctx.refreshCredits()
      ctx.update({ stage: 'done', urls: data.images ?? [], creditsUsed: data.creditDeducted })
    } catch (e) { ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Photos failed' }) }
  }
  useEffect(() => {
    if (!ctx.fresh && stage === 'frames') ctx.update({ stage: 'idle', error: 'This was interrupted. Check your Library before trying again.' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const sq = card.ratio === '1:1'
  return (
    <div className="sx-card">
      <Head icon={IC.image} title="Product photos" tag={`${card.count} · ${card.ratio}`} progress={stage === 'frames' ? 50 : stage === 'done' ? 100 : undefined} />
      <div className="sx-cb">
        {stage === 'idle' || stage === 'error' ? (
          <textarea className="sx-st" value={prompt} onChange={e => setPrompt(e.target.value)} rows={3}
            style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', font: 'inherit', fontSize: 13.5, lineHeight: 1.55, background: 'var(--bg)', color: 'var(--ink)', resize: 'vertical' }} />
        ) : <p className="sx-note" style={{ margin: '0 0 12px' }}>{card.prompt}</p>}
        {stage === 'frames' ? <div className="sx-grid">{Array.from({ length: card.count }).map((_, i) => <div key={i} className={`sx-fr sk${sq ? ' sq' : ''}`} />)}</div> : null}
        {stage === 'done' && card.urls?.length ? (
          <div className="sx-grid">
            {card.urls.map((u, i) => (
              <Media key={u} src={u} sq={sq} label={`${i + 1}`}>
                <a href={u} download target="_blank" rel="noreferrer">Download</a>
              </Media>
            ))}
          </div>
        ) : null}
        {card.error ? <p className="sx-err" style={{ margin: '10px 0 0' }}>{card.error}</p> : null}
        {stage === 'idle' || stage === 'error' ? (
          <div className="sx-cast" style={{ marginTop: 10 }}>
            <ProductThumbs card={card} ctx={ctx} />
            <span className="sx-note">{names.length ? `Uses ${names.map(shortName).join(', ')}` : 'No product photo'}</span>
            {ctx.ws?.products.some(p => p.photo) ? <button type="button" className="sx-lnk" aria-expanded={picking} onClick={() => { setPicking(v => !v); setCasting(false) }}>{picking ? 'Done' : names.length ? 'Add or change' : 'Pick products'}</button> : null}
          </div>
        ) : null}
        {(stage === 'idle' || stage === 'error') && ctx.ws?.creators.length ? (
          <div className="sx-cast" style={{ marginTop: 8 }}>
            {creator?.portrait ? <img src={creator.portrait} alt="" /> : null /* eslint-disable-line @next/next/no-img-element */}
            <span className="sx-note">{creator ? `With ${creator.name}` : 'No creator in the photo'}</span>
            <button type="button" className="sx-lnk" aria-expanded={casting} onClick={() => { setCasting(v => !v); setPicking(false) }}>{casting ? 'Done' : creator ? 'Change' : 'Add a creator'}</button>
          </div>
        ) : null}
        {casting && (stage === 'idle' || stage === 'error') ? <div style={{ margin: '10px -16px 0' }}><CreatorPicker ctx={ctx} value={card.creatorId} none="Nobody" onPick={c => ctx.update({ creatorId: c?.id, typed: true })} /></div> : null}
        {picking && (stage === 'idle' || stage === 'error') ? <div style={{ margin: '10px -16px 0' }}><ProductPicker card={card} ctx={ctx} onPick={patch => ctx.update({ ...patch, typed: true })} /></div> : null}
      </div>
      {stage === 'idle' || stage === 'error' ? (
        <div className="sx-cf">
          <button className="sx-btn pri" onClick={make}>Make photos <small>{cost} cr</small></button>
          <Link className="sx-lnk" href="/generate/image">Open in Photos tool <span>→</span></Link>
        </div>
      ) : stage === 'done' ? (
        <div className="sx-cf">
          <span className="sx-ok" style={{ marginTop: 0 }}><Svg d={IC.check} />Saved to Library</span>
          <button className="sx-btn ghost" style={{ marginLeft: 'auto' }} onClick={() => ctx.update({ stage: 'idle', urls: undefined })}><Svg d={IC.redo} />Make more</button>
        </div>
      ) : null}
    </div>
  )
}

/* ── Video clip (no creator) ───────────────────────────────────────────── */

function Clip({ card, ctx }: { card: Extract<Card, { type: 'clip' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const [prompt, setPrompt] = useState(card.prompt)
  const cost = Math.max(1, Math.ceil(card.duration * SEEDANCE_CR_PER_SECOND['720p']))
  async function make() {
    ctx.update({ prompt, stage: 'animating', error: undefined })
    try {
      const data = await api<{ predictionId: string; contentId?: string; creditDeducted?: number }>(ctx, '/api/video/generate', {
        prompt, duration: card.duration, resolution: '720p', aspect: 'portrait', model: 'seedance-2',
        referenceImages: ctx.productImage ? [{ base64: ctx.productImage.base64, mimeType: ctx.productImage.mimeType }] : undefined,
      })
      ctx.refreshCredits()
      ctx.update({ stage: 'rendering', predictionId: data.predictionId, contentId: data.contentId ?? undefined, creditsUsed: data.creditDeducted })
    } catch (e) { ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Clip failed' }) }
  }
  useEffect(() => {
    if (stage !== 'rendering' || !card.predictionId) return
    let stop = false
    ;(async () => {
      for (let i = 0; i < 120 && !stop; i++) {
        await wait(6000)
        if (stop) return
        try {
          const res = await fetch(`/api/ugc/video-status?videoId=${encodeURIComponent(card.predictionId!)}&provider=seedance`)
          const v = (await res.json())?.video
          if (v?.status === 'completed' || v?.status === 'failed') {
            if (card.contentId) await api(ctx, '/api/video/complete', { contentId: card.contentId, videoUrl: v.videoUrl, status: v.status, error: v.error }).catch(() => null)
            if (!stop) ctx.update(v.status === 'completed' ? { stage: 'done', videoUrl: v.videoUrl } : { stage: 'error', error: v.error || 'The clip failed.' })
            return
          }
        } catch { /* keep polling */ }
      }
    })()
    return () => { stop = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, card.predictionId])
  return (
    <div className="sx-card">
      <Head icon={IC.video} title="Video clip" tag={`${card.duration}s · 9:16`} progress={stage === 'rendering' ? 60 : stage === 'done' ? 100 : undefined} />
      <div className="sx-cb">
        {stage === 'idle' || stage === 'error' ? (
          <textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={3}
            style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', font: 'inherit', fontSize: 13.5, lineHeight: 1.55, background: 'var(--bg)', color: 'var(--ink)', resize: 'vertical' }} />
        ) : stage !== 'done' ? (
          <div className="sx-work" style={{ borderBottom: 0, marginBottom: 0 }}><SicnorpMark size={40} mood="work" /><div><b>Rendering your clip</b>Usually 1 to 3 minutes.</div></div>
        ) : null}
        {stage === 'done' && card.videoUrl ? (
          <div style={{ maxWidth: 240 }}><div className="sx-fr in"><video src={card.videoUrl} controls playsInline autoPlay muted loop /></div></div>
        ) : null}
        {card.error ? <p className="sx-err" style={{ margin: '10px 0 0' }}>{card.error}</p> : null}
      </div>
      {stage === 'idle' || stage === 'error' ? (
        <div className="sx-cf">
          <button className="sx-btn pri" onClick={make}>Make it <small>{cost} cr</small></button>
          <Link className="sx-lnk" href="/generate/video">Open in Video tool <span>→</span></Link>
        </div>
      ) : stage === 'done' && card.videoUrl ? (
        <div className="sx-cf"><a className="sx-btn pri" href={card.videoUrl} download target="_blank" rel="noreferrer"><Svg d={IC.dl} />Download</a><span className="sx-ok" style={{ marginTop: 0, marginLeft: 'auto' }}><Svg d={IC.check} />Saved to Library</span></div>
      ) : null}
    </div>
  )
}

/* ── Voiceover ─────────────────────────────────────────────────────────── */

const VOICES = ['Rachel', 'Sarah', 'Hope', 'Aria', 'Drew', 'Paul', 'James']

function Voice({ card, ctx }: { card: Extract<Card, { type: 'voice' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const [text, setText] = useState(card.text)
  const [voice, setVoice] = useState(card.voiceId)
  const cost = Math.max(5, Math.ceil(text.length / 80))
  async function make() {
    ctx.update({ text, voiceId: voice, stage: 'animating', error: undefined })
    try {
      const data = await api<{ audioUrl: string; creditDeducted?: number }>(ctx, '/api/voiceover', { text, voiceId: voice })
      ctx.refreshCredits()
      ctx.update({ stage: 'done', audioUrl: data.audioUrl, creditsUsed: data.creditDeducted })
    } catch (e) { ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Voiceover failed' }) }
  }
  const editing = stage === 'idle' || stage === 'error'
  return (
    <div className="sx-card">
      <Head icon={IC.voice} title="Voiceover" tag={voice} progress={stage === 'animating' ? 55 : stage === 'done' ? 100 : undefined} />
      <div className="sx-cb">
        {editing ? (
          <>
            <textarea value={text} onChange={e => setText(e.target.value)} rows={4}
              style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', font: 'inherit', fontSize: 13.5, lineHeight: 1.55, background: 'var(--bg)', color: 'var(--ink)', resize: 'vertical' }} />
            <div className="sx-opts" style={{ marginTop: 10 }}>
              {VOICES.map(v => <button key={v} className={`sx-opt${voice === v ? ' on' : ''}`} onClick={() => setVoice(v)}><span className="sx-ck"><Svg d={IC.check} /></span>{v}</button>)}
            </div>
          </>
        ) : <p className="sx-note" style={{ margin: 0 }}>{card.text}</p>}
        {stage === 'done' && card.audioUrl ? <audio src={card.audioUrl} controls style={{ width: '100%', marginTop: 12 }} /> : null}
        {card.error ? <p className="sx-err" style={{ margin: '10px 0 0' }}>{card.error}</p> : null}
      </div>
      {editing ? (
        <div className="sx-cf"><button className="sx-btn pri" onClick={make} disabled={!text.trim()}>Make voiceover <small>{cost} cr</small></button><Link className="sx-lnk" href="/generate/voice">Open in Voice tool <span>→</span></Link></div>
      ) : stage === 'done' && card.audioUrl ? (
        <div className="sx-cf"><a className="sx-btn" href={card.audioUrl} download target="_blank" rel="noreferrer"><Svg d={IC.dl} />Download</a></div>
      ) : null}
    </div>
  )
}

/* ── Hooks and captions (free, written by Sicnorp) ─────────────────────── */

function Hooks({ card, ctx }: { card: Extract<Card, { type: 'hooks' }>; ctx: CardCtx }) {
  return (
    <div className="sx-card">
      <Head icon={IC.text} title={`${card.hooks.length} hooks`} tag="free" />
      <ol className="sx-list">
        {card.hooks.map((h, i) => (
          <li key={i} className="sx-st" style={{ '--i': i + 1 } as React.CSSProperties}>
            <span className="lbl">{h.label}</span>
            <span className="txt">{h.line}</span>
            <Copy text={h.line} />
            <button className="sx-btn ghost act" onClick={() => ctx.say(`Make the video ad with this hook: "${h.line}"`, 'ugc')}>Use</button>
          </li>
        ))}
      </ol>
      <div className="sx-cf"><button className="sx-btn" onClick={() => ctx.say('3 more hooks, different angles', 'hooks')}><Svg d={IC.redo} />More hooks</button><span className="sx-note" style={{ marginLeft: 'auto' }}>&ldquo;Use&rdquo; plans a video ad with that opening</span></div>
    </div>
  )
}

function Captions({ card }: { card: Extract<Card, { type: 'captions' }> }) {
  return (
    <div className="sx-card">
      <Head icon={IC.chat} title="Captions" tag="free" />
      <div className="sx-cb">
        {card.posts.map((p, i) => (
          <div key={i} className="sx-post sx-st" style={{ '--i': i + 1 } as React.CSSProperties}>
            <small>{p.platform}</small>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><p style={{ flex: 1 }}>{p.text}</p><Copy text={p.text} /></div>
          </div>
        ))}
      </div>
      <div className="sx-cf"><Link className="sx-btn" href="/planner">Plan the posts</Link></div>
    </div>
  )
}

/* ── Campaign plan ─────────────────────────────────────────────────────── */

function Campaign({ card, ctx }: { card: Extract<Card, { type: 'campaign' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  async function plan() {
    ctx.update({ stage: 'animating', error: undefined })
    try {
      const data = await api<{ id: string; shots: { hook?: string; format_label?: string }[] }>(ctx, '/api/campaigns/plan-lite', { brief: card.brief })
      ctx.update({ stage: 'done', campaignId: data.id, shots: (data.shots ?? []).map(s => ({ title: s.hook ?? '', format: s.format_label ?? '' })) })
    } catch (e) { ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Planning failed' }) }
  }
  return (
    <div className="sx-card">
      <Head icon={IC.plan} title="Campaign" tag={stage === 'done' ? `${card.shots?.length ?? 0} ads` : 'free to plan'} progress={stage === 'animating' ? 55 : stage === 'done' ? 100 : undefined} />
      {stage === 'done' && card.shots ? (
        <ol className="sx-list">
          {card.shots.map((s, i) => <li key={i} className="sx-st" style={{ '--i': i + 1 } as React.CSSProperties}><span className="lbl">{s.format}</span><span className="txt">{s.title}</span></li>)}
        </ol>
      ) : (
        <div className="sx-cb">
          <p className="sx-note" style={{ margin: 0 }}>{card.brief}</p>
          {stage === 'animating' ? <div className="sx-work" style={{ borderBottom: 0, margin: '12px 0 0' }}><SicnorpMark size={36} mood="work" /><div><b>Planning your month</b>About 20 seconds.</div></div> : null}
          {card.error ? <p className="sx-err" style={{ margin: '10px 0 0' }}>{card.error}</p> : null}
        </div>
      )}
      <div className="sx-cf">
        {stage === 'done' && card.campaignId
          ? <Link className="sx-btn pri" href={`/campaigns/${card.campaignId}`}>Open the campaign</Link>
          : <button className="sx-btn pri" onClick={plan} disabled={stage === 'animating'}>Plan it</button>}
        <Link className="sx-lnk" href="/campaigns">All campaigns <span>→</span></Link>
      </div>
    </div>
  )
}

/* ── Spy ───────────────────────────────────────────────────────────────── */

interface WatchedAd { id: string; competitor: string; thumb_url: string | null; first_seen_at: string; died_at: string | null; teardown: { hook?: string; videoPrompt?: string } | null }

function Spy({ ctx }: { ctx: CardCtx }) {
  const [ads, setAds] = useState<WatchedAd[] | null>(null)
  useEffect(() => {
    api<{ ads?: WatchedAd[] }>(ctx, '/api/watchlist')
      .then(d => setAds((d.ads ?? []).filter(a => !a.died_at).sort((a, b) => daysLive(b.first_seen_at) - daysLive(a.first_seen_at)).slice(0, 5)))
      .catch(() => setAds([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="sx-card">
      <Head icon={IC.spy} title="Ads that keep running" tag={ads ? `${ads.length} live` : undefined} />
      {ads === null ? <div className="sx-cb"><div className="sx-fr sk" style={{ aspectRatio: 'auto', height: 60 }} /></div>
        : ads.length === 0 ? (
          <div className="sx-cb sx-note">You&apos;re not watching any competitor ads yet. Add a few on the Spy page; the ones that stay live for weeks are the ones worth copying.</div>
        ) : (
          <ul className="sx-list">
            {ads.map((a, i) => (
              <li key={a.id} className="sx-st" style={{ '--i': i + 1 } as React.CSSProperties}>
                <div className="sx-spyrow" style={{ flex: 1 }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {a.thumb_url ? <img src={a.thumb_url} alt="" /> : <span style={{ width: 44, height: 60, borderRadius: 7, background: 'var(--surface-2)' }} />}
                  <div><b style={{ fontWeight: 500, fontSize: 13.5 }}>{a.competitor}</b><div className="sx-note">{daysLive(a.first_seen_at)} days live{a.teardown?.hook ? ` · “${a.teardown.hook.slice(0, 70)}”` : ''}</div></div>
                </div>
                <button className="sx-btn ghost act" onClick={() => ctx.say(`Remake ${a.competitor}'s ad for my product. It has been live ${daysLive(a.first_seen_at)} days.${a.teardown?.hook ? ` Their hook: "${a.teardown.hook}".` : ''}${a.teardown?.videoPrompt ? ` What happens: ${a.teardown.videoPrompt.slice(0, 600)}` : ''}`, 'ugc')}>Remake</button>
              </li>
            ))}
          </ul>
        )}
      <div className="sx-cf"><Link className="sx-btn" href="/watchlist">Open Spy</Link></div>
    </div>
  )
}

/* ── Card switch ───────────────────────────────────────────────────────── */


/* ── New AI creator: options → portraits → pick → saved ──────────────── */

interface CreatorDraft { identity: unknown; candidates: { url: string; vibe: string }[]; referenceUrls?: string[]; model?: string }
interface CreatorRow { id: string; name: string; handle?: string | null; portrait_url?: string | null }
type CreatorCardT = Extract<Card, { type: 'creator' }>

/** One row of chips. Single-pick rows toggle; multi-pick rows add up to `max`. */
function TraitRow({ label, options, value, onChange, max }: {
  label: string; options: readonly string[]; value: string | string[] | undefined
  onChange: (v: string | string[] | undefined) => void; max?: number
}) {
  const multi = Array.isArray(value) || max !== undefined
  const on = (o: string) => (multi ? ((value as string[] | undefined) ?? []).includes(o) : value === o)
  function toggle(o: string) {
    if (!multi) return onChange(value === o ? undefined : o)
    const cur = (value as string[] | undefined) ?? []
    onChange(cur.includes(o) ? cur.filter(x => x !== o) : cur.length < (max ?? 3) ? [...cur, o] : cur)
  }
  return (
    <div className="sx-trait">
      <span>{label}{multi ? <small> up to {max ?? 3}</small> : null}</span>
      <div>{options.map(o => <button key={o} type="button" className={on(o) ? 'on' : ''} onClick={() => toggle(o)}>{o}</button>)}</div>
    </div>
  )
}

function CreatorCard({ card, ctx }: { card: CreatorCardT; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const model = card.model ?? 'pro'
  const free = !!ctx.ws?.freeCreator
  const cost = model === 'nb2' ? CREATOR_CREATE_NB2_CR : CREATOR_CREATE_CR
  const [busy, setBusy] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [ask, setAsk] = useState('')
  const set = (patch: Partial<CreatorCardT>) => ctx.update(patch)

  async function make() {
    setBusy(true); setSel(null)
    set({ stage: 'making', error: undefined, editing: false })
    try {
      const data = await api<CreatorDraft>(ctx, '/api/influencers', {
        name: card.name, gender: card.gender, ageRange: card.ageRange, styles: card.styles,
        hairColor: card.hairColor, eyeColor: card.eyeColor, hairstyle: card.hairstyle, faceFeatures: card.features ?? [],
        description: card.description, model,
      })
      if (!data.candidates?.length) throw new Error('No portraits came back. Nothing was charged.')
      ctx.refreshCredits(); ctx.reloadWs()
      set({ stage: 'pick', candidates: data.candidates, draft: data, creditsUsed: free ? 0 : cost })
    } catch (e) {
      set({ stage: 'error', error: e instanceof Error ? e.message : 'Could not create the creator' })
    } finally { setBusy(false) }
  }

  async function keep(url: string) {
    const draft = card.draft as CreatorDraft | undefined
    if (!draft) return
    setBusy(true)
    set({ stage: 'saving', error: undefined })
    try {
      const data = await api<{ influencer?: CreatorRow }>(ctx, '/api/influencers/finalize', {
        identity: draft.identity, chosenUrl: url,
        unusedUrls: (card.candidates ?? []).map(c => c.url).filter(u => u !== url),
        referenceUrls: draft.referenceUrls ?? [], model: draft.model,
      })
      const row = data.influencer
      if (!row?.id) throw new Error('The creator could not be saved.')
      const nm = row.name || card.name
      set({ stage: 'done', creatorId: row.id, portrait: row.portrait_url ?? url, handle: row.handle ?? null, name: nm, draft: undefined })
      ctx.reloadWs()
      ctx.note(`**${nm}** is saved to your creators. They keep the same face in every ad, and I'll cast them when an ad fits their audience.`, [`Make an ad with ${nm}`, 'Give them a scene'])
    } catch (e) {
      set({ stage: 'pick', error: e instanceof Error ? e.message : 'Could not save' })
    } finally { setBusy(false) }
  }

  function sendChange() {
    const t = ask.trim()
    if (!t) return
    setAsk(''); set({ editing: false })
    ctx.say(`Change ${card.name}: ${t}`)
  }

  const editable = stage === 'idle' || stage === 'error'
  const tag = stage === 'done' ? card.handle ?? 'saved' : `${card.gender} · ${card.ageRange}`

  return (
    <div className="sx-card">
      <Head icon={IC.user} title={stage === 'done' ? card.name : `New AI creator · ${card.name}`} tag={tag} />

      {stage === 'done' && card.portrait ? (
        <div className="sx-cb sx-made">
          <Media src={card.portrait} sq />
          <div><b>{card.name}</b><span>{card.description}</span></div>
        </div>
      ) : stage === 'pick' || stage === 'saving' ? (
        <div className="sx-cb">
          <div className="sx-mini sx-st">Pick the face. This one stays the same in every ad.</div>
          <div className={`sx-grid4 n${(card.candidates ?? []).length}`}>
            {(card.candidates ?? []).map((c, i) => (
              <button key={c.url} type="button" className={`sx-pickf${sel === c.url ? ' on' : ''}`} style={{ '--i': i } as React.CSSProperties} disabled={busy} onClick={() => setSel(c.url)}>
                <Media src={c.url} sq label={c.vibe ? c.vibe.slice(0, 28) : undefined} />
              </button>
            ))}
          </div>
        </div>
      ) : editable ? (
        <div className="sx-cb sx-traits">
          {card.why ? <div className="sx-tip sx-st" style={{ marginTop: 0, marginBottom: 12 }}><Svg d={IC.bulb} /><span>{card.why}</span></div> : null}
          <label className="sx-trait">
            <span>Name</span>
            <input className="sx-in" value={card.name} maxLength={40} onChange={e => set({ name: e.target.value })} />
          </label>
          <TraitRow label="Gender" options={CREATOR_TRAITS.gender} value={card.gender} onChange={v => set({ gender: (v as string) || card.gender })} />
          <TraitRow label="Age" options={CREATOR_TRAITS.ageRange} value={card.ageRange} onChange={v => set({ ageRange: (v as string) || card.ageRange })} />
          <TraitRow label="Style" options={CREATOR_TRAITS.styles} value={card.styles} max={3} onChange={v => set({ styles: v as string[] })} />
          {more ? (
            <>
              <TraitRow label="Hair colour" options={CREATOR_TRAITS.hairColor} value={card.hairColor} onChange={v => set({ hairColor: v as string | undefined })} />
              <TraitRow label="Hairstyle" options={CREATOR_TRAITS.hairstyle} value={card.hairstyle} onChange={v => set({ hairstyle: v as string | undefined })} />
              <TraitRow label="Eyes" options={CREATOR_TRAITS.eyeColor} value={card.eyeColor} onChange={v => set({ eyeColor: v as string | undefined })} />
              <TraitRow label="Features" options={CREATOR_TRAITS.features} value={card.features ?? []} max={3} onChange={v => set({ features: v as string[] })} />
            </>
          ) : (
            <button type="button" className="sx-lnk sx-more" onClick={() => setMore(true)}>
              Hair, eyes and features{[card.hairColor, card.hairstyle, card.eyeColor, ...(card.features ?? [])].filter(Boolean).length ? `: ${[card.hairColor, card.hairstyle, card.eyeColor, ...(card.features ?? [])].filter(Boolean).join(', ')}` : ''} <span>→</span>
            </button>
          )}
          <label className="sx-trait">
            <span>Look</span>
            <textarea className="sx-in" rows={3} value={card.description} maxLength={900} onChange={e => set({ description: e.target.value })} />
          </label>
          <div className="sx-trait">
            <span>Model</span>
            <div>
              <button type="button" className={model === 'pro' ? 'on' : ''} onClick={() => set({ model: 'pro' })}>Best 2K <small>{free ? 'free' : `${CREATOR_CREATE_CR} cr`}</small></button>
              <button type="button" className={model === 'nb2' ? 'on' : ''} onClick={() => set({ model: 'nb2' })}>Fast 1K <small>{free ? 'free' : `${CREATOR_CREATE_NB2_CR} cr`}</small></button>
            </div>
          </div>
        </div>
      ) : null}

      {card.error ? <div className="sx-err">{card.error}</div> : null}
      {stage === 'making' ? <div className="sx-cb"><div className="sx-work"><SicnorpMark size={40} mood="work" /><div><b>Casting {card.name}</b>Writing who they are, then shooting the portraits. About a minute.</div></div></div> : null}

      {card.editing && (editable || stage === 'pick') ? (
        <div className="sx-cb sx-ask">
          <input className="sx-in" autoFocus value={ask} placeholder={`What should change about ${card.name}? e.g. "older, curly hair, more relaxed"`}
            onChange={e => setAsk(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') sendChange(); if (e.key === 'Escape') set({ editing: false }) }} />
          <button className="sx-btn pri" onClick={sendChange} disabled={!ask.trim()}>Send</button>
        </div>
      ) : null}

      {editable ? (
        <div className="sx-cf">
          <button className="sx-btn pri" onClick={make} disabled={busy || !card.name.trim() || card.description.trim().length < 10}>Create {card.name || 'creator'} <small>{free ? 'free' : `${cost} cr`}</small></button>
          <button className="sx-lnk" onClick={() => set({ editing: !card.editing })}>Ask Sicnorp to change it</button>
        </div>
      ) : stage === 'pick' || stage === 'saving' ? (
        <div className="sx-cf">
          <button className="sx-btn pri" onClick={() => sel && keep(sel)} disabled={!sel || busy}>{stage === 'saving' ? 'Saving…' : 'Keep this one'}</button>
          <button className="sx-lnk" disabled={busy} onClick={() => set({ stage: 'idle', candidates: undefined, draft: undefined })}>None of these, change the options</button>
        </div>
      ) : stage === 'done' ? (
        <div className="sx-cf">
          <button className="sx-btn pri" onClick={() => ctx.say(`Make a video ad with ${card.name}`, 'ugc')}>Make an ad with {card.name}</button>
          <Link className="sx-lnk" href="/influencers">See all creators <span>→</span></Link>
        </div>
      ) : null}
    </div>
  )
}

/* ── New scene ─────────────────────────────────────────────────────────── */

function SceneCard({ card, ctx }: { card: Extract<Card, { type: 'scene' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const [busy, setBusy] = useState(false)
  async function make() {
    setBusy(true)
    ctx.update({ stage: 'rendering', error: undefined })
    try {
      const data = await api<{ scene?: { id: string; name: string; hero_image_url?: string }; creditsCharged?: number }>(ctx, '/api/scenes', { description: card.name ? `${card.name}. ${card.description}` : card.description })
      if (!data.scene?.id) throw new Error('The scene could not be saved.')
      ctx.refreshCredits(); ctx.reloadWs()
      ctx.update({ stage: 'done', sceneId: data.scene.id, name: data.scene.name, image: data.scene.hero_image_url, creditsUsed: data.creditsCharged })
    } catch (e) {
      ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Could not create the scene' })
    } finally { setBusy(false) }
  }
  return (
    <div className="sx-card">
      <Head icon={IC.image} title={stage === 'done' && card.name ? card.name : 'New scene'} tag={stage === 'done' ? 'saved' : undefined} />
      {stage === 'done' && card.image ? (
        <div className="sx-cb"><Media src={card.image} /></div>
      ) : (
        <div className="sx-cb"><p className="sx-pr sx-st">{card.name ? <b>{card.name}. </b> : null}{card.description}</p></div>
      )}
      {card.error ? <div className="sx-err">{card.error}</div> : null}
      {stage === 'rendering' ? <div className="sx-cb"><div className="sx-work"><SicnorpMark size={40} mood="work" /><div><b>Building the set</b>Writing the brief, then shooting the place. Under a minute.</div></div></div> : null}
      <div className="sx-cf">
        {stage === 'done'
          ? <button className="sx-btn pri" onClick={() => ctx.say(`Make a video ad in the ${card.name ?? 'new'} scene`, 'ugc')}>Shoot an ad here</button>
          : <button className="sx-btn pri" onClick={make} disabled={busy || stage === 'rendering'}>Create scene <small>{SCENE_CREATE_CR} cr</small></button>}
      </div>
    </div>
  )
}

/* ── Brand profile update ──────────────────────────────────────────────── */

function BrandCard({ card, ctx }: { card: Extract<Card, { type: 'brand' }>; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const before = ctx.ws?.brand
  const was: Partial<Record<BrandField, string | undefined>> = {
    company_name: before?.companyName, description: before?.description, target_audience: before?.targetAudience,
    customer_pain_points: before?.customerPainPoints, unique_value_prop: before?.uniqueValueProp, tone_of_voice: before?.toneOfVoice,
  }
  const listRef = useRef<HTMLDListElement>(null)
  async function save() {
    // Edits typed into the values are kept.
    const fields: Partial<Record<BrandField, string>> = { ...card.fields }
    listRef.current?.querySelectorAll<HTMLElement>('[data-field]').forEach(el => { fields[el.dataset.field as BrandField] = el.innerText.trim() })
    ctx.update({ stage: 'saving', fields, error: undefined })
    try {
      await api(ctx, '/api/chat/sicnorp/brand', { fields })
      ctx.update({ stage: 'done' }); ctx.reloadWs()
    } catch (e) { ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Could not save' }) }
  }
  const keys = (Object.keys(BRAND_FIELDS) as BrandField[]).filter(k => card.fields[k])
  return (
    <div className="sx-card">
      <Head icon={IC.text} title="Brand profile" tag={stage === 'done' ? 'saved' : 'free'} />
      <dl className="sx-spec" ref={listRef}>
        {keys.map((k, i) => (
          <React.Fragment key={k}>
            <dt className="sx-st" style={{ '--i': i } as React.CSSProperties}>{BRAND_FIELDS[k]}</dt>
            <dd className="sx-st" style={{ '--i': i } as React.CSSProperties}>
              <span data-field={k} contentEditable={stage === 'idle' || stage === 'error'} suppressContentEditableWarning spellCheck>{card.fields[k]}</span>
              {was[k] && was[k] !== card.fields[k] && stage !== 'done' ? <s className="sx-was">{was[k]}</s> : null}
            </dd>
          </React.Fragment>
        ))}
      </dl>
      {card.reason && stage !== 'done' ? <div className="sx-cb"><div className="sx-tip"><Svg d={IC.bulb} /><span>{card.reason}</span></div></div> : null}
      {card.error ? <div className="sx-err">{card.error}</div> : null}
      <div className="sx-cf">
        {stage === 'done'
          ? <span className="sx-mini">Saved. Every ad, hook and caption now uses this.</span>
          : <button className="sx-btn pri" onClick={save} disabled={stage === 'saving'}>{stage === 'saving' ? 'Saving…' : 'Save to my brand'}</button>}
        <Link className="sx-lnk" href="/settings/brand">Full brand kit <span>→</span></Link>
      </div>
    </div>
  )
}

/* ── What Sicnorp noted ────────────────────────────────────────────────── */

// A quiet line, not a card: the note is already saved, Undo takes it back.
function MemoryNote({ card, ctx }: { card: Extract<Card, { type: 'memory' }>; ctx: CardCtx }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function undo(i: number) {
    const n = card.changes[i]
    setBusy(true); setError('')
    try {
      const token = await ctx.token()
      const [method, body] = n.forgot ? ['POST', { kind: n.kind, text: n.text }] : n.was ? ['PATCH', { id: n.id, text: n.was }] : ['DELETE', { id: n.id }]
      const r = await fetch('/api/memory', { method: method as string, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
      // 404 on a delete: it was already removed on the Memory page.
      if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Error((await r.json().catch(() => ({}))).error || 'Could not undo that.')
      ctx.update({ changes: card.changes.map((c, j) => j === i ? { ...c, undone: true } : c) })
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not undo that.') } finally { setBusy(false) }
  }
  return (
    <div className="sx-mem">
      {card.changes.map((n, i) => (
        <div key={`${n.id}${i}`} className={n.undone ? 'off' : undefined}>
          <Link href="/memory">{n.forgot ? 'Forgot' : n.was ? 'Updated' : 'Noted'}</Link>
          <span>{n.text}</span>
          {n.undone ? <em>Undone</em> : <button onClick={() => undo(i)} disabled={busy}>Undo</button>}
        </div>
      ))}
      {error ? <div className="sx-err" role="alert">{error}</div> : null}
    </div>
  )
}

/* ── Latest ads ────────────────────────────────────────────────────────── */

function AdsCard({ card, ctx }: { card: Extract<Card, { type: 'ads' }>; ctx: CardCtx }) {
  const ads = ctx.ws?.ads ?? []
  return (
    <div className="sx-card">
      <Head icon={IC.video} title="Your latest ads" tag={ads.length ? `${ads.length}` : undefined} />
      {card.note ? <div className="sx-cb sx-mini">{card.note}</div> : null}
      {!ctx.ws ? <div className="sx-cb sx-mini">Loading…</div> : !ads.length ? (
        <div className="sx-cb sx-mini">No video ads yet. Your first one is a message away.</div>
      ) : (
        <ul className="sx-ads">
          {ads.slice(0, 6).map((a, i) => (
            <li key={a.id} className="sx-st" style={{ '--i': i } as React.CSSProperties}>
              {a.videoUrl && a.status === 'completed'
                ? <video src={a.videoUrl} muted playsInline preload="metadata" onMouseEnter={e => { void (e.target as HTMLVideoElement).play().catch(() => {}) }} onMouseLeave={e => (e.target as HTMLVideoElement).pause()} />
                : a.frame ? <img src={a.frame} alt="" /> : <i />}{/* eslint-disable-line @next/next/no-img-element */}
              <div>
                <b>{a.product}</b>
                <span>{a.at.slice(0, 10)}{a.duration ? ` · ${a.duration}s` : ''}{a.status !== 'completed' ? ` · ${a.status}` : ''}</span>
                {a.script ? <em>“{a.script.slice(0, 110)}{a.script.length > 110 ? '…' : ''}”</em> : null}
              </div>
              <div className="sx-ad-acts">
                <button className="sx-btn ghost act" onClick={() => ctx.say(`Remake my ${a.product} ad from ${a.at.slice(0, 10)} with a different hook. Its script was: "${a.script ?? ''}"`, 'ugc')}>Remake</button>
                <button className="sx-btn ghost act" onClick={() => ctx.say(`Write captions for my ${a.product} ad. Script: "${a.script ?? ''}"`, 'social')}>Captions</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="sx-cf"><Link className="sx-lnk" href="/library">Open the Library <span>→</span></Link></div>
    </div>
  )
}

export function CardView({ card, ctx }: { card: Card; ctx: CardCtx }) {
  const ref = useRef<HTMLDivElement>(null)
  // Fresh cards rise in with their rows one after another; old ones just show.
  useEffect(() => {
    if (!ref.current || ctx.fresh) return
    ref.current.querySelectorAll('.sx-card, .sx-st').forEach(el => (el as HTMLElement).style.animation = 'none')
  }, [ctx.fresh])
  let inner: React.ReactNode = null
  switch (card.type) {
    case 'questions': inner = <Questions card={card} ctx={ctx} />; break
    case 'ad-plan': inner = <AdPlan card={card} ctx={ctx} />; break
    case 'photos': inner = <Photos card={card} ctx={ctx} />; break
    case 'clip': inner = <Clip card={card} ctx={ctx} />; break
    case 'voice': inner = <Voice card={card} ctx={ctx} />; break
    case 'hooks': inner = <Hooks card={card} ctx={ctx} />; break
    case 'captions': inner = <Captions card={card} />; break
    case 'campaign': inner = <Campaign card={card} ctx={ctx} />; break
    case 'creator': inner = <CreatorCard card={card} ctx={ctx} />; break
    case 'scene': inner = <SceneCard card={card} ctx={ctx} />; break
    case 'brand': inner = <BrandCard card={card} ctx={ctx} />; break
    case 'memory': inner = <MemoryNote card={card} ctx={ctx} />; break
    case 'ads': inner = <AdsCard card={card} ctx={ctx} />; break
    case 'spy': inner = <Spy ctx={ctx} />; break
    case 'spy-scan': inner = <SpyScanCard card={card} ctx={ctx} />; break
    case 'teardown': inner = (
      <div className="sx-card">
        <Head icon={IC.copy} title="Copy an ad" tag="free" />
        <div className="sx-tear"><AdTeardown /></div>
      </div>
    ); break
    case 'open': inner = (
      <div className="sx-card">
        <Head icon={IC.ext} title={card.label} />
        {card.sub ? <div className="sx-cb sx-note">{card.sub}</div> : null}
        <div className="sx-cf"><Link className="sx-btn pri" href={card.href}>Open {card.label}</Link></div>
      </div>
    ); break
    case 'error': inner = <div className="sx-card"><div className="sx-cb sx-err">{card.message}</div></div>; break
  }
  return <div ref={ref}>{inner}</div>
}
