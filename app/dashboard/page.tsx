'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { DriveConnectBanner } from '@/components/DriveConnectBanner'
import Link from 'next/link'
import { getSupabase } from '@/lib/auth'
import { CREATE_OPTIONS } from '@/lib/create-options'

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
  first_seen_at: string | null
  died_at: string | null
  teardown: { hook?: string } | null
}

const DEMO = 'https://hqtlrfpzgrflbnkxxvhm.supabase.co/storage/v1/object/public/ugc-assets/demo/'
const EXAMPLE_URLS = ['allbirds.com/products/tree-runner', 'gymshark.com/products/crest-hoodie', 'ridge.com/products/wallet', 'yourstore.com/products/best-seller']

function timeAgo(iso: string) {
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (secs < 60) return 'just now'
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
  if (secs < 172800) return 'yesterday'
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function daysBetween(from: string | null, to: string | null) {
  if (!from) return 0
  const end = to ? new Date(to).getTime() : Date.now()
  return Math.max(0, Math.floor((end - new Date(from).getTime()) / 86_400_000))
}

// Example product links type themselves into the empty field.
function TypedExample() {
  const [text, setText] = useState('')
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t = setTimeout(() => setText(EXAMPLE_URLS[0]), 0)
      return () => clearTimeout(t)
    }
    let u = 0, i = 0, deleting = false
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const s = EXAMPLE_URLS[u]
      setText(s.slice(0, i))
      if (!deleting && i < s.length) { i++; timer = setTimeout(tick, 45 + Math.random() * 50) }
      else if (!deleting) { deleting = true; timer = setTimeout(tick, 2200) }
      else if (i > 0) { i--; timer = setTimeout(tick, 18) }
      else { deleting = false; u = (u + 1) % EXAMPLE_URLS.length; timer = setTimeout(tick, 350) }
    }
    timer = setTimeout(tick, 0)
    return () => clearTimeout(timer)
  }, [])
  return <span className="imh-typed">{text}<span className="imh-caret" /></span>
}

// The box starts at 9:16 (what most ads are) and switches to the media's own
// shape once it loads, so a 1:1 or 4:5 ad isn't cropped into the wrong frame.
function fitBox(el: HTMLElement, w: number, h: number) {
  if (w > 0 && h > 0 && el.parentElement) el.parentElement.style.aspectRatio = `${w} / ${h}`
}

function ThumbMedia({ item }: { item: LibraryItem }) {
  const src = item.metadata?.video || item.storage_url
  const isVideo = !!src && /\.(mp4|mov|webm)(\?|$)/i.test(src)
  const img = item.metadata?.image || (!isVideo ? item.storage_url : '')
  if (isVideo) return <video src={`${src}#t=0.5`} muted loop playsInline preload="metadata" onLoadedMetadata={e => fitBox(e.currentTarget, e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />
  if (img && /^https?:\/\//.test(img)) return <img src={img} alt="" loading="lazy" onLoad={e => fitBox(e.currentTarget, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} onError={e => { e.currentTarget.style.display = 'none' }} />
  return null
}

const UGC_COST = CREATE_OPTIONS.find(o => o.href === '/generate/ugc')?.cost ?? ''

export default function DashboardPage() {
  const router = useRouter()
  const [userName, setUserName] = useState('')
  const [recentItems, setRecentItems] = useState<LibraryItem[]>([])
  const [rendering, setRendering] = useState<LibraryItem[]>([])
  const [recentLoading, setRecentLoading] = useState(true)
  const [hooks, setHooks] = useState<WatchedAd[]>([])
  const [url, setUrl] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const hours = new Date().getHours()
  const greeting = hours < 12 ? 'Good morning' : hours < 18 ? 'Good afternoon' : 'Good evening'

  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return

    supabase.auth.getUser().then(({ data }: { data: { user: { user_metadata?: { full_name?: string }; email?: string } | null } }) => {
      const name = data.user?.user_metadata?.full_name || data.user?.email?.split('@')[0]
      if (name) setUserName(name)
    })

    supabase.auth.getSession().then(async ({ data }: { data: { session: { access_token?: string } | null } }) => {
      const token = data.session?.access_token
      if (!token) { setRecentLoading(false); return }
      const headers = { Authorization: `Bearer ${token}` }

      const [libRes, watchRes] = await Promise.allSettled([
        fetch('/api/library', { headers }),
        fetch('/api/watchlist', { headers }),
      ])

      if (libRes.status === 'fulfilled' && libRes.value.ok) {
        const { items } = await libRes.value.json() as { items?: LibraryItem[] }
        const all = items || []
        const recentCutoff = Date.now() - 3 * 3_600_000
        setRendering(all.filter(i => i.status === 'generating' && new Date(i.created_at).getTime() > recentCutoff).slice(0, 4))
        setRecentItems(all.filter(i => i.status === 'completed' || i.status === 'ready').slice(0, 8))
      }
      if (watchRes.status === 'fulfilled' && watchRes.value.ok) {
        const { ads } = await watchRes.value.json() as { ads?: WatchedAd[] }
        setHooks((ads || []).filter(a => !a.died_at && a.teardown?.hook).slice(0, 4))
      }
      setRecentLoading(false)
    })
  }, [])

  const generate = () => {
    const raw = url.trim()
    if (!raw) { inputRef.current?.focus(); return }
    const full = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    router.push(`/generate/ugc?url=${encodeURIComponent(full)}`)
  }

  const first = userName.split(/[\s._-]+/)[0] || ''
  const displayName = first ? first.charAt(0).toUpperCase() + first.slice(1) : ''
  // New user = finished loading and has never made an ad.
  const isNew = !recentLoading && recentItems.length === 0 && rendering.length === 0
  const job = rendering[0]

  return (
    <main className="content imh">
      {isNew ? (
        <>
          <h1 className="imh-h1">Make your first ad</h1>
          <p className="imh-sub">Paste a product link. We handle the rest.</p>
          <ol className="imh-steps" aria-label="How it works">
            <li className="on"><i>1</i><b>Paste a link</b></li>
            <li><i>2</i><b>Pick a hook</b></li>
            <li><i>3</i><b>Get your video</b></li>
          </ol>
        </>
      ) : (
        <h1 className="imh-h1">{greeting}{displayName ? `, ${displayName}` : ''}</h1>
      )}

      <div className="imh-grid">
        <form className="imh-card imh-compose" onSubmit={e => { e.preventDefault(); generate() }}>
          <label htmlFor="imh-url" className="imh-label">Product link</label>
          <div className={`imh-input${focused ? ' focus' : ''}`} onClick={() => inputRef.current?.focus()}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>
            <span className="imh-field">
              <input
                id="imh-url"
                ref={inputRef}
                value={url}
                onChange={e => setUrl(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
              {!url && !focused && <TypedExample />}
              {!url && focused && <span className="imh-typed imh-hint">Shopify, TikTok Shop or Amazon link</span>}
            </span>
          </div>
          <div className="imh-row">
            <span className="imh-chip">Format <b>9:16</b></span>
            <span className="imh-chip">Length <b>10s</b></span>
            <span className="imh-chip">Voice <b>On</b></span>
            <span className="imh-sp" />
            <span className="imh-cost">{UGC_COST.replace(' cr', ' credits')}</span>
            <button type="submit" className="imh-btn">Generate</button>
          </div>
          <div className="imh-alt">
            <span>Or start from</span>
            <Link href="/generate/ugc">A product photo</Link>
            <Link href="/generate/teardown">A competitor&apos;s ad</Link>
            <Link href="/generate/image">Product shots</Link>
          </div>
        </form>

        {job ? (
          <Link href="/library" className="imh-card imh-side">
            <div className="imh-media"><ThumbMedia item={job} /><span className="imh-tag">Rendering</span></div>
            <div className="imh-cap">
              <b>{job.metadata?.productName || 'Your ad'}</b>
              Started {timeAgo(job.created_at)}{rendering.length > 1 ? ` · ${rendering.length - 1} more` : ''}
              <div className="imh-prog"><i /></div>
            </div>
          </Link>
        ) : (
          <div className="imh-card imh-side">
            <div className="imh-media">
              <video src={`${DEMO}ugc-1.mp4`} muted autoPlay loop playsInline onLoadedMetadata={e => fitBox(e.currentTarget, e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />
              <span className="imh-tag">Example</span>
            </div>
            <div className="imh-cap"><b>Made from one link</b>Ready in a few minutes</div>
          </div>
        )}
      </div>

      <DriveConnectBanner />

      <div className="imh-sec">
        <h2>Hooks worth copying</h2>
        <Link href="/watchlist">Open Spy</Link>
      </div>
      {hooks.length > 0 ? (
        <div className="imh-hooks">
          {hooks.map(ad => (
            <div key={ad.id} className="imh-card imh-hook">
              <div className="imh-hook-top">
                <span>{ad.competitor}{ad.platform ? ` · ${ad.platform}` : ''}</span>
                <span className="imh-up">{daysBetween(ad.first_seen_at, ad.died_at)}d live</span>
              </div>
              <p>“{String(ad.teardown?.hook).slice(0, 120)}”</p>
              <Link href={`/generate/ugc?hook=${encodeURIComponent(String(ad.teardown?.hook).slice(0, 300))}`} className="imh-use">Use this hook</Link>
            </div>
          ))}
        </div>
      ) : (
        <div className="imh-empty">
          Save competitor ads in Spy. The hooks that keep running show up here.
          <Link href="/generate/teardown">Break down an ad</Link>
        </div>
      )}

      {!isNew && (
        <>
          <div className="imh-sec">
            <h2>Your ads</h2>
            <Link href="/library">Library</Link>
          </div>
          {recentLoading ? (
            <div className="imh-vids">{[0, 1, 2, 3].map(i => <div key={i} className="imh-media imh-skel" />)}</div>
          ) : (
            <div className="imh-vids">
              {recentItems.map(item => (
                <Link key={item.id} href="/library" className="imh-vid"
                  onMouseEnter={e => e.currentTarget.querySelector('video')?.play().catch(() => {})}
                  onMouseLeave={e => e.currentTarget.querySelector('video')?.pause()}>
                  <div className="imh-media"><ThumbMedia item={item} /></div>
                  <div className="imh-vt">{item.metadata?.productName || item.content_type || 'Untitled'}</div>
                  <div className="imh-vs">{timeAgo(item.created_at)}</div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      <style>{`
        .imh { max-width: 1240px; margin: 0 auto; width: 100%; }
        .imh-h1 { margin: 0; font-size: 28px; line-height: 1.15; font-weight: 600; letter-spacing: -0.03em; }
        .imh-sub { margin: 6px 0 0; font-size: 15px; color: var(--ink-3); }
        .imh-steps { display: flex; gap: 24px; margin: 20px 0 0; padding: 0; list-style: none; font-size: 13px; color: var(--ink-mute); }
        .imh-steps li { display: flex; align-items: center; gap: 8px; }
        .imh-steps i { font-style: normal; width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--border-strong); display: grid; place-items: center; font-size: 11px; }
        .imh-steps b { font-weight: 400; }
        .imh-steps .on { color: var(--ink); }
        .imh-steps .on b { font-weight: 500; }
        .imh-steps .on i { background: var(--ink); color: var(--on-ink); border-color: var(--ink); }

        .imh-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow-sm); }
        .imh-grid { display: grid; grid-template-columns: minmax(0, 1fr) 210px; align-items: start; gap: 20px; margin: 28px 0 16px; }
        .imh-compose { padding: 24px; display: flex; flex-direction: column; }
        .imh-label { font-size: 13px; color: var(--ink-3); font-weight: 500; }
        .imh-input { display: flex; align-items: center; gap: 10px; height: 48px; margin-top: 8px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--bg); cursor: text; transition: border-color .15s, box-shadow .15s; }
        .imh-input.focus { border-color: var(--ink); box-shadow: 0 0 0 3px var(--surface-2); }
        .imh-input svg { color: var(--ink-mute); flex-shrink: 0; }
        .imh-field { position: relative; flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; }
        .imh-field input { position: absolute; inset: 0; width: 100%; background: transparent; border: 0 !important; outline: 0 !important; box-shadow: none !important; padding: 0; color: var(--ink); font: inherit; font-size: 14.5px; }
        .imh-typed { font-size: 14.5px; color: var(--ink-mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
        .imh-hint { color: var(--ink-fade); }
        .imh-caret { display: inline-block; width: 1.5px; height: 17px; background: var(--ink); margin-left: 1px; vertical-align: -3px; animation: imh-blink 1s steps(1) infinite; }
        @keyframes imh-blink { 50% { opacity: 0; } }
        .imh-row { display: flex; align-items: center; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
        .imh-chip { height: 32px; padding: 0 11px; border-radius: 7px; border: 1px solid var(--border); font-size: 13px; color: var(--ink-3); display: flex; align-items: center; gap: 6px; white-space: nowrap; }
        .imh-chip b { color: var(--ink); font-weight: 500; }
        .imh-sp { flex: 1; }
        .imh-cost { font-size: 13px; color: var(--ink-mute); white-space: nowrap; }
        .imh-btn { height: 38px; padding: 0 18px; border-radius: 8px; border: 0; background: var(--ink); color: var(--on-ink); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; white-space: nowrap; }
        .imh-btn:hover { opacity: .88; }
        .imh-alt { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; margin-top: 22px; padding-top: 18px; border-top: 1px solid var(--border); font-size: 13px; color: var(--ink-mute); }
        .imh-alt a { color: var(--ink-2); }
        .imh-alt a:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }

        .imh-side { overflow: hidden; display: flex; flex-direction: column; color: inherit; }
        .imh-media { position: relative; background: var(--surface-2); overflow: hidden; }
        .imh-media video, .imh-media img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
        .imh-media { aspect-ratio: 9 / 16; }
        .imh-side .imh-media { width: 100%; }
        .imh-tag { position: absolute; top: 10px; left: 10px; font-size: 12px; padding: 3px 8px; border-radius: 6px; background: var(--surface); color: var(--ink); }
        .imh-cap { padding: 12px 14px; font-size: 13px; color: var(--ink-3); }
        .imh-cap b { display: block; color: var(--ink); font-weight: 500; }
        .imh-prog { height: 4px; border-radius: 4px; background: var(--surface-2); margin-top: 8px; overflow: hidden; }
        .imh-prog i { display: block; height: 100%; width: 40%; background: var(--ink); border-radius: 4px; animation: imh-slide 1.6s ease-in-out infinite alternate; }
        @keyframes imh-slide { to { margin-left: 60%; } }

        .imh-sec { display: flex; align-items: baseline; justify-content: space-between; margin: 40px 0 14px; }
        .imh-sec h2 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.015em; }
        .imh-sec a { font-size: 13px; color: var(--ink-3); }
        .imh-sec a:hover { color: var(--ink); }

        .imh-hooks { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 16px; }
        .imh-hook { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
        .imh-hook-top { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--ink-mute); }
        .imh-up { color: var(--good); white-space: nowrap; }
        .imh-hook p { margin: 0; flex: 1; font-size: 15px; line-height: 1.4; font-weight: 500; letter-spacing: -0.01em; color: var(--ink); }
        .imh-use { align-self: flex-start; font-size: 13px; font-weight: 500; color: var(--ink); padding: 6px 10px; border-radius: 7px; border: 1px solid var(--border); }
        .imh-use:hover { background: var(--hover); }
        .imh-empty { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; padding: 18px 20px; border: 1px dashed var(--border-strong); border-radius: 12px; font-size: 13.5px; color: var(--ink-3); }
        .imh-empty a { color: var(--ink); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }

        .imh-vids { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 16px; }
        .imh-vid { display: block; min-width: 0; color: inherit; }
        .imh-vids { align-items: start; }
        .imh-vids .imh-media { border-radius: 10px; }
        .imh-vid .imh-media img, .imh-vid .imh-media video { transition: transform .4s ease; }
        .imh-vid:hover .imh-media img, .imh-vid:hover .imh-media video { transform: scale(1.03); }
        .imh-vt { margin-top: 10px; font-size: 13.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .imh-vs { font-size: 12.5px; color: var(--ink-mute); margin-top: 1px; }
        .imh-skel { animation: imh-pulse 1.4s ease-in-out infinite; }
        @keyframes imh-pulse { 50% { opacity: .55; } }
        @media (prefers-reduced-motion: reduce) { .imh-caret, .imh-prog i, .imh-skel { animation: none; } }

        @media (max-width: 1100px) {
          .imh-grid { grid-template-columns: 1fr; }
          .imh-side { flex-direction: row; }
          .imh-side .imh-media { flex: 0 0 90px; width: 90px; }
          .imh-cap { align-self: center; padding: 14px 18px; }
        }
        @media (max-width: 720px) {
          .imh { padding: 20px 16px 120px !important; }
          .imh-h1 { font-size: 24px; }
          .imh-steps { gap: 14px; font-size: 12.5px; }
          .imh-steps li:not(.on) b { display: none; }
          .imh-compose { padding: 18px; }
          .imh-side .imh-media { flex-basis: 72px; width: 72px; }
          .imh-side .imh-tag { top: 6px; left: 6px; font-size: 10.5px; padding: 2px 6px; }
          .imh-sp { display: none; }
          .imh-btn { width: 100%; height: 46px; order: 9; }
          .imh-cost { width: 100%; text-align: center; order: 10; }
          .imh-alt { gap: 8px 14px; }
          .imh-alt > span { flex-basis: 100%; }
          .imh-sec { margin-top: 32px; }
          .imh-hooks { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; margin: 0 -16px; padding: 0 16px 4px; gap: 12px; }
          .imh-hook { flex: 0 0 80%; scroll-snap-align: start; }
          .imh-vids { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
        }
      `}</style>
    </main>
  )
}
