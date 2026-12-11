'use client'

// The cards Sicnorp shows in the chat. Each one is a small tool: it shows what
// will be made and its real cost, and only spends credits when the user
// presses its button. The calls are the same ones the tool pages make, so
// results land in the Library exactly as before.
//
// Run state (stage, frames, video url, library id) is written back onto the
// card via ctx.update, so it is saved with the chat and survives a reload: a
// render still going when you come back picks up polling where it left off.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Card } from '@/lib/sicnorp'
import { ugcPackageCost, SEEDANCE_CR_PER_SECOND } from '@/lib/ugc-pricing'
import { getSupabase } from '@/lib/auth'
import { canAccessMagi } from '@/lib/pov-access'
import { NB_PRO_IMAGE_CR } from '@/lib/image-pricing'
import { AdTeardown } from '@/components/AdTeardown'
import { daysLive } from '@/lib/watchlist'
import { SicnorpMark } from './SicnorpMark'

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
}
export const Svg = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
)

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function api<T>(ctx: CardCtx, url: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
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

function Head({ icon, title, tag, progress }: { icon: string; title: string; tag?: string; progress?: number }) {
  return (
    <div className="sx-ch sx-st">
      <span className="sx-ico"><Svg d={icon} /></span>{title}
      {tag ? <span className="sx-tag">{tag}</span> : null}
      {progress !== undefined ? <span className="sx-bar" style={{ width: `${progress}%` }} /> : null}
    </div>
  )
}

function Step({ state, label, meta }: { state: 'todo' | 'run' | 'done'; label: string; meta?: string }) {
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
  const engine: AdEngine = card.engine === 'magi-2' && magiOk ? 'magi-2' : 'seedance-2'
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
  const script = (beats = card.beats) => beats.map(b => b.line.replace(/^["“]|["”]$/g, '')).join(' ')
  const direction = (beats = card.beats) => [
    `Creator: ${card.creator}.`, card.scene ? `Scene: ${card.scene}.` : '', card.angle ? `Angle: ${card.angle}.` : '',
    ...beats.map(b => `${b.time}: ${b.action}`),
  ].filter(Boolean).join('\n')

  const productBits = () => ({
    productName: card.productName,
    productDescription: card.productDescription || card.productName,
    productImageBase64: ctx.productImage?.base64,
    productImageMimeType: ctx.productImage?.mimeType,
  })

  async function makeFrames() {
    const beats = readBeats()
    ctx.update({ beats, stage: 'frames', error: undefined, frames: undefined, picked: undefined })
    setBusy(true)
    try {
      const data = await api<{ frames?: unknown[] }>(ctx, '/api/ugc/hero-frames', {
        ...productBits(),
        avatarGender: male ? 'Male' : 'Female',
        aspectId: 'portrait',
        videoDirection: direction(beats),
        script: script(beats),
        resolution: AD_RES,
        engine,
      })
      const frames = (data.frames ?? []).map(f => typeof f === 'string' ? f : (f as { url?: string })?.url).filter((u): u is string => !!u)
      if (!frames.length) throw new Error('No frames came back. Nothing was charged; try again.')
      ctx.update({ beats, stage: 'pick', frames })
      if (frames.length === 1) void animate(frames[0], beats)
    } catch (e) {
      ctx.update({ stage: 'error', error: e instanceof Error ? e.message : 'Frames failed' })
    } finally { setBusy(false) }
  }

  async function animate(frame: string, beats = card.beats) {
    ctx.update({ stage: 'animating', picked: frame, error: undefined })
    setBusy(true)
    try {
      const data = await api<AnimateRes>(ctx, '/api/ugc/animate', {
        ...productBits(),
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
      "It's ready, and it's in your Library. My advice: **post this one as is first**, then change one thing at a time so you know what worked. I'd start with the hook, because that's what decides if people keep watching.",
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
    frames: ['Making your frames', 'Two starting frames, so you can pick the best one.'],
    pick: ['Pick a frame', 'Choose the one that looks most real. Frames are free.'],
    animating: ['Starting the video', 'Sending your frame and script.'],
    rendering: ['Animating and adding the voice', 'Usually about 2 to 4 minutes. You can keep chatting.'],
    done: ['All done', 'Script, frames, video.'],
    error: ['', ''], idle: ['', ''],
  }[stage]

  return (
    <div className="sx-card">
      <Head icon={IC.phone} title="UGC video ad" tag={`${card.duration}s · 9:16`} progress={running ? progress : undefined} />
      {stage !== 'done' ? (
        <>
          <dl className="sx-spec">
            <dt className="sx-st" style={{ '--i': 1 } as React.CSSProperties}>Product</dt><dd className="sx-st" style={{ '--i': 1 } as React.CSSProperties}>{card.productName}</dd>
            <dt className="sx-st" style={{ '--i': 2 } as React.CSSProperties}>Creator</dt><dd className="sx-st" style={{ '--i': 2 } as React.CSSProperties}>{card.creator}{card.scene ? `, ${card.scene}` : ''}</dd>
            {card.angle ? <><dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Angle</dt><dd className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>{card.angle}</dd></> : null}
            {magiOk ? <>
              <dt className="sx-st" style={{ '--i': 3 } as React.CSSProperties}>Engine</dt>
              <dd className="sx-st sx-eng" style={{ '--i': 3 } as React.CSSProperties}>
                {(['seedance-2', 'magi-2'] as const).map(e => (
                  <button key={e} type="button" className={engine === e ? 'on' : ''} disabled={running}
                    onClick={() => ctx.update({ engine: e })}>
                    {ENGINE_LABEL[e]} <small>{ugcPackageCost(card.duration, AD_RES, e)} cr</small>
                  </button>
                ))}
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
              <Step state={stage === 'frames' ? 'run' : 'done'} label="Starting frames" meta={stage === 'frames' ? '~30 s' : 'done'} />
              <Step state={stage === 'animating' || stage === 'rendering' ? 'run' : 'todo'} label="Animate and voice" meta={stage === 'rendering' ? '~3 min' : ''} />
            </div>
          ) : null}
          {stage === 'frames' ? <div className="sx-grid two" style={{ marginTop: 14 }}><div className="sx-fr sk" /><div className="sx-fr sk" /></div> : null}
          {(stage === 'pick' || stage === 'animating' || stage === 'rendering') && card.frames?.length ? (
            <div className="sx-grid two" style={{ marginTop: 14 }}>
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
                  <Link className="sx-btn" href="/editor"><Svg d={IC.cut} />Open in editor</Link>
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
  async function make() {
    ctx.update({ prompt, stage: 'frames', error: undefined })
    try {
      const data = await api<{ images?: string[]; creditDeducted?: number }>(ctx, '/api/content/generate/image', {
        prompt, ratio: card.ratio, quantity: card.count, style: 'realistic',
        userRefImages: ctx.productImage ? [{ base64: ctx.productImage.base64, mimeType: ctx.productImage.mimeType }] : undefined,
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
        {ctx.productImage && (stage === 'idle' || stage === 'error') ? <p className="sx-note" style={{ margin: '10px 0 0' }}>Uses your product photo as the reference.</p> : null}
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
    case 'spy': inner = <Spy ctx={ctx} />; break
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
