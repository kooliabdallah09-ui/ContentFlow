'use client'

// Home = One box. A single request box with mode tabs; "+" attaches things,
// "/" lists every tool. Go opens a chat with Sicnorp (/chat), the in-app
// marketing expert, who runs the tool as cards in the conversation. The first
// tab is just talking to him; the other tabs start with that tool. Workspace tools picked with "/"
// (editor, library, planner...) open their own page.
// Below the box: what's rendering, recent ads, and Spy ads to remake.

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/auth'
import { DriveConnectBanner } from '@/components/DriveConnectBanner'
import { CREATE_OPTIONS } from '@/lib/create-options'
import { openAllTools } from '@/lib/tools'
import { useVisibleTools, ToolIcon } from '@/components/AllTools'
import { ProductMenu, shortName } from '@/components/ProductMenu'
import type { WsProduct } from '@/lib/sicnorp-workspace'
import { SicnorpMark } from '@/components/chat/SicnorpMark'
import { daysLive, verdictFor, VERDICT_LABEL } from '@/lib/watchlist'

interface LibraryItem {
  id: string
  content_type: string
  storage_url: string
  metadata: { productName?: string; video?: string; image?: string } | null
  created_at: string
  status: string
}

interface WatchedAd {
  id: string
  competitor: string
  platform: string | null
  thumb_url: string | null
  first_seen_at: string
  died_at: string | null
  teardown: { hook?: string; videoPrompt?: string } | null
}

const ICON_PRODUCT = 'M20.6 9L12 2 3.4 9 12 22z'

type Mode = 'ask' | 'ad' | 'img' | 'copy' | 'spy' | 'plan'

const ICON = {
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  phone: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 17h2',
  image: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 15l5-5 4 4 3-3 6 6',
  copy: 'M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM5 15V5a2 2 0 0 1 2-2h10',
  spy: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  plan: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h18',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM22 8l-6 4 6 4z',
  brand: 'M12 22a10 10 0 1 1 10-10c0 2.2-1.6 3.5-3.5 3.5H16a2 2 0 0 0-1.4 3.4A2 2 0 0 1 12 22z',
  plus: 'M12 5v14M5 12h14',
  up: 'M12 19V5M5 12l7-7 7 7',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
}

// The chat tool each tab starts with. 'ask' has none: Sicnorp talks first.
const MODE_TOOL: Record<Mode, string | null> = { ask: null, ad: 'ugc', img: 'image', copy: 'teardown', spy: 'spy', plan: 'campaign' }

const MODES: { id: Mode; label: string; icon: string; placeholder: string; go: string }[] = [
  { id: 'ask', label: 'Marketing expert', icon: ICON.chat, placeholder: 'Say hi, ask what to do next, or paste a product link', go: 'Send to Sicnorp' },
  { id: 'ad', label: 'Video ad', icon: ICON.phone, placeholder: 'Paste a product link, or describe the ad you want', go: 'Make it' },
  { id: 'img', label: 'Photos', icon: ICON.image, placeholder: 'Describe the shot: linen set on a beige background, morning light', go: 'Make photos' },
  { id: 'copy', label: 'Copy an ad', icon: ICON.copy, placeholder: 'Say which ad you want to copy. You’ll drop the video in the chat.', go: 'Continue' },
  { id: 'spy', label: 'Find ideas', icon: ICON.spy, placeholder: 'Ask what’s working in your niche, e.g. oversized tees', go: 'Find ideas' },
  { id: 'plan', label: 'Plan', icon: ICON.plan, placeholder: 'Plan a month of posts, e.g. 3 a week for my linen set', go: 'Plan it' },
]

const COST: Record<Mode, string | undefined> = {
  ask: 'free',
  ad: CREATE_OPTIONS.find(o => o.href === '/generate/ugc')?.cost,
  img: CREATE_OPTIONS.find(o => o.href === '/generate/image')?.cost,
  copy: 'free',
  spy: undefined, // the card in the chat shows the price
  plan: CREATE_OPTIONS.find(o => o.href === '/campaigns')?.cost,
}

const DEMO = 'https://hqtlrfpzgrflbnkxxvhm.supabase.co/storage/v1/object/public/ugc-assets/demo/'

function timeAgo(iso: string) {
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (secs < 60) return 'just now'
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
  if (secs < 172800) return 'yesterday'
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// The box starts at 9:16 and takes the media's real shape once it loads.
function fitBox(el: HTMLElement, w: number, h: number) {
  if (w > 0 && h > 0 && el.parentElement) el.parentElement.style.aspectRatio = `${w} / ${h}`
}

function Thumb({ src: raw, poster }: { src?: string | null; poster?: string | null }) {
  const src = raw || poster || ''
  if (!src || !/^(https?:|data:)/.test(src)) return null
  if (/\.(mp4|mov|webm)(\?|$)/i.test(src)) {
    return <video src={`${src}#t=0.5`} muted loop playsInline preload="metadata" onLoadedMetadata={e => fitBox(e.currentTarget, e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" onLoad={e => fitBox(e.currentTarget, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} onError={e => { e.currentTarget.style.display = 'none' }} />
}

const focusBox = () => { if (typeof document !== 'undefined') (document.getElementById('ob-q') as HTMLTextAreaElement | null)?.focus() }

// The view from the peaks: pink dawn light on snowy summits above blue ridges.
// The sky is extended upward so it fills the whole hero. It fades into the
// page at the bottom and is darkened in dark mode.
function SummitView() {
  return (
    <div className="ob-scene" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/summit-dawn-tall.jpg" alt="" fetchPriority="high" />
    </div>
  )
}


export default function HomePage() {
  const router = useRouter()
  const tools = useVisibleTools()
  const [mode, setMode] = useState<Mode>('ask')
  const [text, setText] = useState('')
  const [product, setProduct] = useState<string | null>(null)
  const [products, setProducts] = useState<WsProduct[] | null>(null)
  const [pickOpen, setPickOpen] = useState(false)
  const [plusOpen, setPlusOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [joy, setJoy] = useState(false)
  const [recent, setRecent] = useState<LibraryItem[]>([])
  const [rendering, setRendering] = useState<LibraryItem[]>([])
  const [spy, setSpy] = useState<WatchedAd[]>([])
  const [loading, setLoading] = useState(true)
  const current = MODES.find(m => m.id === mode)!

  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return
    supabase.auth.getSession().then(async ({ data }: { data: { session: { access_token?: string } | null } }) => {
      const token = data.session?.access_token
      if (!token) { setLoading(false); return }
      const headers = { Authorization: `Bearer ${token}` }
      // The saved products, for the product button in the box.
      fetch('/api/chat/sicnorp/workspace', { headers }).then(r => r.json())
        .then((d: { products?: WsProduct[] }) => setProducts(d.products ?? [])).catch(() => setProducts([]))
      const [libRes, watchRes] = await Promise.allSettled([fetch('/api/library', { headers }), fetch('/api/watchlist', { headers })])
      if (libRes.status === 'fulfilled' && libRes.value.ok) {
        const { items } = await libRes.value.json() as { items?: LibraryItem[] }
        const all = items || []
        const cutoff = Date.now() - 3 * 3_600_000
        setRendering(all.filter(i => i.status === 'generating' && new Date(i.created_at).getTime() > cutoff).slice(0, 3))
        const done = all.filter(i => i.status === 'completed' || i.status === 'ready')
        setRecent(done.slice(0, 5))
        const last = all.find(i => i.metadata?.productName)?.metadata?.productName
        if (last) setProduct(p => p ?? last)
      }
      if (watchRes.status === 'fulfilled' && watchRes.value.ok) {
        const { ads } = await watchRes.value.json() as { ads?: WatchedAd[] }
        setSpy((ads || []).filter(a => !a.died_at).sort((a, b) => daysLive(b.first_seen_at) - daysLive(a.first_seen_at)).slice(0, 5))
      }
      setLoading(false)
    })
  }, [])

  // "/" at the start of the box lists tools, filtered by what follows.
  const slashOpen = text.startsWith('/')
  const slashList = useMemo(() => {
    if (!slashOpen) return []
    const term = text.slice(1).trim().toLowerCase()
    return tools.filter(t => !term || `${t.id} ${t.label}`.toLowerCase().includes(term)).slice(0, 6)
  }, [slashOpen, text, tools])

  // Everything typed here opens a chat with Sicnorp, the marketing expert,
  // where the tool runs as cards. Workspace tools picked with "/" (editor,
  // library, planner...) still open their own page.
  function chat(params: Record<string, string | null | undefined>) {
    const q = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => { if (v) q.set(k, v.slice(0, 1500)) })
    if (product && !q.has('product')) q.set('product', product)
    router.push(`/chat?${q.toString()}`)
  }
  const CHAT_IDS = new Set(['ugc', 'image', 'video', 'voice', 'hooks', 'social', 'teardown', 'spy', 'campaign', 'ask'])

  function remake(ad: WatchedAd) {
    const hook = ad.teardown?.hook ? ` Their hook: "${ad.teardown.hook}".` : ''
    const what = ad.teardown?.videoPrompt ? ` What happens: ${String(ad.teardown.videoPrompt).slice(0, 600)}` : ''
    chat({ q: `Remake ${ad.competitor}'s ad for my product. It has been live ${daysLive(ad.first_seen_at)} days.${hook}${what}`, tool: 'ugc' })
  }

  function go() {
    if (slashOpen) {
      const t = slashList[hi]
      if (!t) return
      if (CHAT_IDS.has(t.id)) chat({ tool: t.id })
      else router.push(t.href)
      return
    }
    const raw = text.trim()
    if (!raw && mode === 'ad' && !product) { focusBox(); return }
    chat({ q: raw || null, tool: MODE_TOOL[mode] })
  }

  const suggestions: { label: string; run: () => void }[] = []
  if (spy[0]) suggestions.push({ label: `Remake ${spy[0].competitor}’s ${daysLive(spy[0].first_seen_at)}-day ad`, run: () => remake(spy[0]) })
  if (product) {
    suggestions.push({ label: `3 hooks for ${product}`, run: () => chat({ q: `3 different hooks for ${product}`, tool: 'hooks' }) })
    suggestions.push({ label: `${product} on a clean background`, run: () => chat({ q: `${product} on a clean beige background, soft morning light`, tool: 'image' }) })
  } else {
    suggestions.push({ label: 'I have a product link', run: () => { setMode('ad'); setText(''); focusBox() } })
    suggestions.push({ label: 'Copy a competitor’s ad', run: () => setMode('copy') })
  }
  suggestions.push({ label: 'What’s working in my niche?', run: () => chat({ tool: 'spy' }) })

  const canCreators = tools.some(t => t.id === 'creators')
  const attach = [
    { label: 'One of your products', sub: 'Pick from what you saved', icon: ICON_PRODUCT, run: () => setPickOpen(true) },
    { label: 'Product link', sub: 'Shopify, TikTok Shop, Amazon', icon: ICON.link, run: () => { setMode('ad'); setText('https://'); focusBox() } },
    { label: 'Product photos', sub: 'Make photos from your shots', icon: ICON.image, run: () => chat({ tool: 'image' }) },
    { label: 'A competitor’s video', sub: 'We break it down and remake it', icon: ICON.video, run: () => chat({ tool: 'teardown' }) },
    ...(canCreators ? [{ label: 'A creator', sub: 'Your saved AI faces', icon: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0', run: () => router.push('/influencers') }] : []),
    { label: 'Brand kit', sub: 'Logo, colours, voice', icon: ICON.brand, run: () => router.push('/settings/brand') },
  ]

  // Click Sicnorp: he hops, and the box is ready to talk to him.
  function pokeSicnorp() {
    setMode('ask'); setJoy(true); focusBox()
    setTimeout(() => setJoy(false), 600)
  }

  const showFeed = rendering.length > 0 || recent.length > 0
  const cost = COST[mode]

  return (
    <main className="content ob">
      <section className="ob-hero">
        <SummitView />
        {(rendering.length > 0 || spy[0]) && (
          <div className="ob-strip">
            {rendering.length > 0 && <Link href="/library" className="ob-pill"><span className="ob-live" /><b>{rendering.length} rendering</b></Link>}
            {spy[0] && <Link href="/watchlist" className="ob-pill">Spy: <b>{spy[0].competitor} ad at {daysLive(spy[0].first_seen_at)} days</b></Link>}
          </div>
        )}

        <h1>What do you want to make?</h1>
        <p>Talk it through with Sicnorp, or go straight to a tool.</p>

        <div className="ob-modes-wrap">
          <button type="button" className="ob-sic" onClick={pokeSicnorp} aria-label="Talk to Sicnorp, your marketing expert" title="Sicnorp, your marketing expert">
            <SicnorpMark size={42} mood={joy ? 'happy' : mode === 'ask' && text.trim() && !slashOpen ? 'think' : 'idle'} />
          </button>
          <div className="ob-modes" role="tablist" aria-label="What are you making">
            {MODES.map(m => (
              <button key={m.id} role="tab" aria-selected={mode === m.id} className={mode === m.id ? 'on' : ''}
                onClick={() => { setMode(m.id); if (text.startsWith('/')) setText(''); focusBox() }}>
                <ToolIcon d={m.icon} size={15} />{m.label}
              </button>
            ))}
          </div>
        </div>

        <form className="ob-box" onSubmit={e => { e.preventDefault(); go() }}>
          <textarea
            id="ob-q"
            value={text}
            onChange={e => { setText(e.target.value); setHi(0) }}
            onKeyDown={e => {
              if (slashOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault(); setHi(h => (h + (e.key === 'ArrowDown' ? 1 : -1) + slashList.length) % Math.max(1, slashList.length)); return
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go() }
              if (e.key === 'Escape' && slashOpen) setText('')
            }}
            placeholder={current.placeholder}
            aria-label="Your request"
            rows={3}
          />
          <div className="ob-foot">
            <div className="ob-plus-wrap">
              <button type="button" className="ob-ib" aria-label="Add to your request" aria-expanded={plusOpen} onClick={() => setPlusOpen(o => !o)}>
                <ToolIcon d={ICON.plus} />
              </button>
              {plusOpen && (
                <>
                  <div className="ob-click-away" onClick={() => setPlusOpen(false)} />
                  <div className="ob-pop ob-attach" role="menu">
                    <div className="ob-pop-l">Add to your request</div>
                    {attach.map(a => (
                      <button type="button" key={a.label} role="menuitem" className="ob-row" onClick={() => { setPlusOpen(false); a.run() }}>
                        <i><ToolIcon d={a.icon} /></i><span><b>{a.label}</b><small>{a.sub}</small></span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="ob-plus-wrap">
              <span className="ob-chip ob-prod">
                <button type="button" className="ob-pick" aria-haspopup="dialog" aria-expanded={pickOpen} title={product ? `${product}. Click to change.` : undefined} onClick={() => setPickOpen(o => !o)}>
                  <ToolIcon d={ICON_PRODUCT} size={14} /><b>{product ? shortName(product) : 'Choose a product'}</b><ToolIcon d="M6 9l6 6 6-6" size={12} />
                </button>
                {product && <button type="button" aria-label={`Remove ${product}`} onClick={() => setProduct(null)}>✕</button>}
              </span>
              {pickOpen && <ProductMenu products={products} value={product} onPick={setProduct} onClose={() => setPickOpen(false)} />}
            </div>
            {mode === 'ad' && <span className="ob-chip ob-hide-s">Format <b>9:16</b></span>}
            <span className="ob-sp" />
            {cost && <span className="ob-cost">{cost === 'free' ? 'Free' : cost.replace(' cr', ' credits')}</span>}
            <button type="submit" className="ob-send" aria-label={current.go} title={current.go}><ToolIcon d={ICON.up} /></button>
          </div>

          {slashOpen && (
            <div className="ob-pop ob-slash" role="listbox">
              <div className="ob-pop-l">Tools · ↑↓ to move, Enter to open</div>
              {slashList.map((t, i) => (
                <Link key={t.id} href={t.href} role="option" aria-selected={i === hi} className={`ob-row${i === hi ? ' hi' : ''}`} onMouseEnter={() => setHi(i)}>
                  <i><ToolIcon d={t.icon} /></i><span><b>/{t.id}</b> <small>{t.label}</small></span>
                </Link>
              ))}
              {!slashList.length && <div className="ob-none">No tool called “{text.slice(1)}”</div>}
              <button type="button" className="ob-row" onClick={() => { setText(''); openAllTools() }}>
                <i><ToolIcon d={ICON.grid} /></i><span><b>All tools</b> <small>{tools.length} tools</small></span>
              </button>
            </div>
          )}
        </form>

        <div className="ob-hints">
          {suggestions.slice(0, 4).map(s => <button type="button" key={s.label} onClick={s.run}>{s.label}</button>)}
        </div>
        <div className="ob-under">
          <span>Type <kbd>/</kbd> for a tool</span>
          <button type="button" onClick={openAllTools}>See all {tools.length} tools</button>
        </div>
      </section>

      <div className="ob-feed">
        <DriveConnectBanner />

        {showFeed && (
          <>
            <div className="ob-sec"><h2>Pick up where you left off</h2><Link href="/library">Library</Link></div>
            <div className="ob-cont">
              {rendering.map(r => (
                <Link key={r.id} href="/library" className="ob-ccard">
                  <div className="ob-media"><Thumb src={r.metadata?.video || r.storage_url} poster={r.metadata?.image} /></div>
                  <div className="ob-cbody"><small>Rendering · started {timeAgo(r.created_at)}</small><b>{r.metadata?.productName || 'Your ad'}</b><div className="ob-prog"><i /></div></div>
                </Link>
              ))}
              {recent.slice(0, Math.max(0, 3 - rendering.length)).map(r => (
                <Link key={r.id} href="/library" className="ob-ccard">
                  <div className="ob-media"><Thumb src={r.metadata?.video || r.storage_url} poster={r.metadata?.image} /></div>
                  <div className="ob-cbody"><small>Finished {timeAgo(r.created_at)}</small><b>{r.metadata?.productName || r.content_type || 'Untitled'}</b></div>
                </Link>
              ))}
            </div>
          </>
        )}

        <div className="ob-sec"><h2>Working right now</h2><Link href="/watchlist">Open Spy</Link></div>
        {spy.length > 0 ? (
          <div className="ob-vids">
            {spy.map(ad => {
              const days = daysLive(ad.first_seen_at)
              return (
                <button key={ad.id} type="button" className="ob-vid" onClick={() => remake(ad)}>
                  <div className="ob-media"><Thumb src={ad.thumb_url} /><span className="ob-tag">{days} days</span><span className="ob-use">Remake for me</span></div>
                  <b>{ad.competitor}</b><small>{VERDICT_LABEL[verdictFor(ad.first_seen_at, ad.died_at)]}</small>
                </button>
              )
            })}
          </div>
        ) : !loading && (
          <div className="ob-empty">
            <div className="ob-media ob-empty-media"><video src={`${DEMO}ugc-1.mp4`} muted autoPlay loop playsInline /></div>
            <div>
              <b>Copy what already works</b>
              <p>Break down a competitor’s ad and add it to Spy. Ads that keep running show up here, ready to remake for your product.</p>
              <Link href="/generate/teardown">Break down an ad</Link>
            </div>
          </div>
        )}
      </div>

      <style>{`
        .ob { max-width: none !important; margin: 0; width: 100%; padding-top: 0 !important; overflow-x: clip; }
        .ob-feed { max-width: 1120px; margin-left: auto; margin-right: auto; }
        .ob-strip { position: absolute; top: 16px; left: 40px; right: 40px; z-index: 1; display: flex; gap: 8px; flex-wrap: wrap; }
        .ob-pill { height: 30px; padding: 0 11px; border-radius: 99px; border: 1px solid var(--border); background: var(--surface); display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--ink-3); white-space: nowrap; }
        .ob-pill b { color: var(--ink); font-weight: 500; }
        .ob-pill:hover { border-color: var(--border-strong); }
        .ob-live { width: 7px; height: 7px; border-radius: 50%; background: var(--good); animation: ob-pulse 1.6s infinite; }
        @keyframes ob-pulse { 50% { opacity: .35; } }

        .ob-hero { position: relative; isolation: isolate; display: flex; flex-direction: column; align-items: center; margin: 0 -40px; padding: calc(9vh + 42px) 40px 260px; min-height: 820px; }
        .ob-hero > :not(.ob-scene) { position: relative; z-index: 1; }
        .ob-hero > .ob-strip { position: absolute; }
        .ob-scene { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; container-type: inline-size; -webkit-mask-image: linear-gradient(to bottom, #000 86%, transparent); mask-image: linear-gradient(to bottom, #000 86%, transparent); }
        /* The summit sits 50% of the image width down, so this keeps it at 540px on any screen width. */
        .ob-scene img { position: absolute; left: 50%; transform: translateX(-50%); width: max(100%, 1200px); max-width: none; height: auto; top: min(-60px, calc(540px - 50cqw)); display: block; }
        .ob-scene::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to bottom, color-mix(in srgb, var(--bg) 72%, transparent) 0%, color-mix(in srgb, var(--bg) 40%, transparent) 24%, transparent 42%); }
        html[data-theme="dark"] .ob-scene::after { background: color-mix(in srgb, var(--bg) 45%, transparent); }
        .ob-hero h1 { margin: 0; font-size: 34px; line-height: 1.15; font-weight: 600; letter-spacing: -0.035em; text-align: center; }
        .ob-hero > p { margin: 8px 0 0; font-size: 15px; color: var(--ink-3); text-align: center; }
        .ob-modes-wrap { max-width: 100%; margin-top: 26px; }
        .ob-modes { display: flex; gap: 4px; padding: 3px; border-radius: 11px; background: var(--surface-2); overflow-x: auto; scrollbar-width: none; }
        .ob-modes button { height: 32px; padding: 0 13px; border-radius: 8px; border: 0; background: none; font: inherit; font-size: 13px; color: var(--ink-3); display: flex; align-items: center; gap: 7px; white-space: nowrap; cursor: pointer; flex: none; }
        .ob-modes button:hover { color: var(--ink); }
        .ob-modes button.on { background: var(--surface); color: var(--ink); font-weight: 500; box-shadow: var(--shadow-sm); }

        .ob-box { position: relative; width: min(720px, 100%); margin-top: 12px; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 16px; box-shadow: var(--shadow-lg); transition: border-color .15s; }
        /* Sicnorp stands on the end of the bar. */
        .ob-sic { position: absolute; right: 14px; bottom: calc(100% - 2px); padding: 0; border: 0; background: none; cursor: pointer; line-height: 0; }
        .ob-box:focus-within { border-color: var(--ink-dim); }
        .ob-box textarea { display: block; width: 100%; min-height: 86px; resize: none; border: 0 !important; outline: 0 !important; box-shadow: none !important; background: transparent; font: inherit; font-size: 15.5px; line-height: 1.5; color: var(--ink); padding: 18px 18px 0; }
        .ob-box textarea::placeholder { color: var(--ink-mute); }
        .ob-foot { display: flex; align-items: center; gap: 6px; padding: 12px; }
        .ob-sp { flex: 1; }
        .ob-ib { width: 34px; height: 34px; border-radius: 9px; border: 1px solid var(--border); background: none; color: var(--ink-3); display: grid; place-items: center; cursor: pointer; }
        .ob-ib:hover, .ob-ib[aria-expanded="true"] { background: var(--hover); color: var(--ink); }
        .ob-chip { height: 34px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--border); font-size: 12.5px; color: var(--ink-3); display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; max-width: 220px; }
        .ob-chip b { color: var(--ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
        .ob-chip button { border: 0; background: none; color: var(--ink-mute); cursor: pointer; font-size: 11px; padding: 0 0 0 2px; }
        .ob-chip button:hover { color: var(--ink); }
        .ob-prod:hover { border-color: var(--border-strong); }
        .ob-chip .ob-pick { display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: 100%; padding: 0; font: inherit; color: var(--ink-3); }
        .ob-pick svg { flex: none; }
        .ob-cost { font-size: 12.5px; color: var(--ink-mute); margin-right: 4px; white-space: nowrap; }
        .ob-send { width: 36px; height: 36px; border-radius: 10px; border: 0; background: var(--ink); color: var(--on-ink); display: grid; place-items: center; cursor: pointer; }
        .ob-send:hover { opacity: .88; }

        .ob-plus-wrap { position: relative; }
        .ob-click-away { position: fixed; inset: 0; z-index: 29; }
        .ob-pop { position: absolute; z-index: 30; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 14px; box-shadow: var(--shadow-lg); padding: 6px; }
        .ob-attach { left: 0; bottom: calc(100% + 8px); width: 300px; }
        .ob-slash { left: 0; right: 0; top: calc(100% + 8px); }
        .ob-pop-l { font-size: 11.5px; color: var(--ink-mute); padding: 8px 10px 4px; }
        .ob-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border-radius: 9px; border: 0; background: none; font: inherit; color: var(--ink); text-align: left; cursor: pointer; }
        .ob-row:hover, .ob-row.hi { background: var(--hover); }
        .ob-row i { width: 30px; height: 30px; border-radius: 8px; background: var(--surface-2); display: grid; place-items: center; flex: none; color: var(--ink-2); }
        .ob-row b { font-weight: 500; font-size: 13.5px; }
        .ob-row small { font-size: 12.5px; color: var(--ink-mute); }
        .ob-attach .ob-row b, .ob-attach .ob-row small { display: block; }
        .ob-none { padding: 8px 10px; font-size: 13px; color: var(--ink-mute); }

        .ob-hints { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 14px; max-width: 760px; }
        .ob-hints button { height: 32px; padding: 0 12px; border-radius: 99px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 13px; color: var(--ink-3); cursor: pointer; white-space: nowrap; }
        .ob-hints button:hover { color: var(--ink); border-color: var(--border-strong); }
        .ob-under { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px 16px; padding: 6px 14px; border-radius: 99px; background: var(--surface); border: 1px solid var(--border); margin-top: 14px; font-size: 12.5px; color: var(--ink-mute); }
        .ob-under kbd { font-family: var(--font-mono); font-size: 11px; border: 1px solid var(--border); border-radius: 4px; padding: 0 4px; }
        .ob-under button { border: 0; background: none; font: inherit; color: var(--ink-3); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--border-strong); cursor: pointer; padding: 0; }
        .ob-under button:hover { color: var(--ink); }

        .ob-feed { margin-top: 8px; }
        .ob-sec { display: flex; align-items: baseline; justify-content: space-between; margin: 36px 0 12px; }
        .ob-sec h2 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.015em; }
        .ob-sec a { font-size: 13px; color: var(--ink-3); }
        .ob-sec a:hover { color: var(--ink); }
        .ob-media { position: relative; aspect-ratio: 9 / 16; overflow: hidden; background: var(--surface-2); }
        .ob-media img, .ob-media video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
        .ob-cont { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
        .ob-ccard { display: flex; gap: 12px; align-items: center; padding: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; color: inherit; }
        .ob-ccard:hover { border-color: var(--border-strong); }
        .ob-ccard .ob-media { width: 44px; border-radius: 7px; flex: none; }
        .ob-cbody { flex: 1; min-width: 0; }
        .ob-cbody small { display: block; font-size: 11.5px; color: var(--ink-mute); }
        .ob-cbody b { display: block; font-size: 13.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ob-prog { height: 4px; border-radius: 4px; background: var(--surface-2); margin-top: 6px; overflow: hidden; }
        .ob-prog i { display: block; height: 100%; width: 40%; background: var(--ink); animation: ob-slide 1.6s ease-in-out infinite alternate; }
        @keyframes ob-slide { to { margin-left: 60%; } }
        .ob-vids { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; align-items: start; }
        .ob-vid { display: block; min-width: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
        .ob-vid .ob-media { border-radius: 10px; }
        .ob-vid b { display: block; margin-top: 8px; font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ob-vid small { font-size: 12px; color: var(--ink-mute); }
        .ob-tag { position: absolute; top: 8px; left: 8px; font-size: 11.5px; padding: 2px 7px; border-radius: 6px; background: var(--surface); color: var(--ink); }
        .ob-use { position: absolute; left: 8px; right: 8px; bottom: 8px; height: 30px; border-radius: 7px; background: var(--surface); color: var(--ink); font-size: 12px; font-weight: 500; display: grid; place-items: center; opacity: 0; transition: opacity .15s; }
        .ob-vid:hover .ob-use, .ob-vid:focus-visible .ob-use { opacity: 1; }
        .ob-empty { display: flex; gap: 18px; align-items: center; padding: 16px; border: 1px dashed var(--border-strong); border-radius: 12px; }
        .ob-empty-media { width: 72px; border-radius: 8px; flex: none; }
        .ob-empty b { display: block; font-size: 14px; font-weight: 600; }
        .ob-empty p { margin: 4px 0 8px; font-size: 13.5px; color: var(--ink-3); max-width: 520px; }
        .ob-empty a { font-size: 13px; font-weight: 500; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
        @media (prefers-reduced-motion: reduce) { .ob-live, .ob-prog i { animation: none; } }

        @media (max-width: 1000px) { .ob-vids { grid-template-columns: repeat(4, minmax(0, 1fr)); } .ob-vids .ob-vid:nth-child(5) { display: none; } }
        @media (max-width: 720px) {
          .ob { padding: 0 16px 120px !important; }
          .ob .ob-hero { margin: 0 -16px; padding: calc(4vh + 40px) 16px 250px !important; min-height: 0; }
          .ob-scene img { position: static; transform: none; width: 100%; height: 100%; object-fit: cover; object-position: 68% 50%; }
          .ob-strip { left: 16px; right: 16px; }
          .ob-hero h1 { font-size: 26px; }
          .ob-hero > p { font-size: 14px; }
          .ob-modes-wrap { width: 100%; margin-top: 48px; }
          .ob-box textarea { font-size: 15px; min-height: 76px; }
          .ob-hide-s, .ob-cost { display: none; }
          .ob-chip { max-width: 160px; }
          .ob-attach { width: min(300px, calc(100vw - 48px)); }
          .ob-hints { flex-wrap: nowrap; overflow-x: auto; justify-content: flex-start; width: calc(100% + 32px); margin-left: -16px; margin-right: -16px; padding: 0 16px 4px; scrollbar-width: none; }
          .ob-hints button { flex: none; }
          .ob-feed { margin-top: 0; }
          .ob-cont { grid-template-columns: 1fr; }
          .ob-vids { display: flex; overflow-x: auto; gap: 12px; margin: 0 -16px; padding: 0 16px 4px; }
          .ob-vids .ob-vid { flex: 0 0 40%; }
          .ob-vids .ob-vid:nth-child(5) { display: block; }
          .ob-use { opacity: 1; }
        }
      `}</style>
    </main>
  )
}
