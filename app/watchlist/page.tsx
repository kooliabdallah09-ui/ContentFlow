'use client'

// Spy: competitor ads you are watching, ranked by how long they keep running.
// Brands stop paying for ads that don't work, so days live is the signal.
// Data: /api/watchlist (ads saved from the teardown page, with their stored
// teardown). Route stays /watchlist so old links keep working.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getSupabase } from '@/lib/auth'
import { showError, showSuccess } from '@/lib/notifications'
import { daysLive, daysSinceCheck, verdictFor, needsCheck, VERDICT_LABEL, VERDICT_HINT } from '@/lib/watchlist'
import { X } from 'lucide-react'
import Trending from '@/components/spy/Trending'
import type { SpyTeardown } from '@/lib/spy/types'

interface Teardown {
  hook?: string
  beats?: string[]
  pacing?: string
  cuts?: number
  musicMood?: string
  character?: string
  scene?: string
  captionStyle?: string
  videoPrompt?: string
}

interface WatchedAd {
  id: string
  competitor: string
  platform: string
  source_url: string | null
  teardown: Teardown | null
  thumb_url: string | null
  first_seen_at: string
  last_confirmed_at: string
  died_at: string | null
  check_count: number
}

type Tab = 'running' | 'all' | 'trending'

function fitBox(el: HTMLElement, w: number, h: number) {
  if (w > 0 && h > 0 && el.parentElement) el.parentElement.style.aspectRatio = `${w} / ${h}`
}

function Thumb({ ad }: { ad: WatchedAd }) {
  if (!ad.thumb_url) return <span className="spy-noimg">{ad.competitor.slice(0, 1).toUpperCase()}</span>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={ad.thumb_url} alt="" loading="lazy" onLoad={e => fitBox(e.currentTarget, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export default function SpyPage() {
  const router = useRouter()
  const [ads, setAds] = useState<WatchedAd[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('running')
  const [openId, setOpenId] = useState<string | null>(null)

  const token = useCallback(async () => {
    const supabase = getSupabase()
    if (!supabase) return null
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  }, [])

  const load = useCallback(async () => {
    try {
      const t = await token()
      if (!t) return
      const res = await fetch('/api/watchlist', { headers: { Authorization: `Bearer ${t}` } })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load')
      setAds(data.ads ?? [])
    } catch (err) {
      showError('Could not load Spy', err instanceof Error ? err.message : 'Try again')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { void load() }, [load])
  // /watchlist#trending opens the Trending tab (links from Home and chat).
  useEffect(() => {
    const fromHash = () => { if (window.location.hash === '#trending') setTab('trending') }
    queueMicrotask(fromHash)
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [])

  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenId(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId])

  async function mark(id: string, status: 'live' | 'dead') {
    setBusyId(id)
    try {
      const t = await token()
      if (!t) return
      const res = await fetch(`/api/watchlist/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Update failed')
      await load()
      showSuccess(status === 'dead' ? 'Marked as stopped' : 'Marked as still running')
    } catch (err) {
      showError('Could not update', err instanceof Error ? err.message : 'Try again')
    } finally {
      setBusyId(null)
    }
  }

  async function remove(id: string) {
    setBusyId(id)
    try {
      const t = await token()
      if (!t) return
      await fetch(`/api/watchlist/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } })
      setAds(prev => prev.filter(a => a.id !== id))
      setOpenId(null)
    } finally {
      setBusyId(null)
    }
  }

  // Hand the stored teardown to the ad maker (same handoff as the teardown page).
  function remake(ad: WatchedAd) { remakeFrom(ad.teardown) }
  function remakeFrom(td: Teardown | SpyTeardown | null) {
    try {
      if (td?.videoPrompt) sessionStorage.setItem('chatPrefillTopic', String(td.videoPrompt).slice(0, 1500))
      sessionStorage.setItem('analyzerBreakdown', JSON.stringify(td))
    } catch { /* storage full: ignore */ }
    router.push('/generate/ugc')
  }

  const byDays = (a: WatchedAd, b: WatchedAd) => daysLive(b.first_seen_at, b.died_at) - daysLive(a.first_seen_at, a.died_at)
  const running = ads.filter(a => !a.died_at).sort(byDays)
  const stopped = ads.filter(a => a.died_at).sort(byDays)
  const list = tab === 'running' ? running : [...running, ...stopped]
  const top = tab === 'running' ? running[0] : undefined
  const rest = top ? list.slice(1) : list
  const stale = running.filter(a => needsCheck(a.last_confirmed_at, a.died_at))
  const open = ads.find(a => a.id === openId) ?? null

  return (
    <main className="content spy">
      <div className="spy-head">
        <div>
          <h1>Spy</h1>
          <p>{tab === 'trending' ? 'What is taking off in your niche right now, and why.' : 'Competitor ads, ranked by how long they keep running.'}</p>
        </div>
        <Link href="/generate/teardown" className="spy-btn">Add an ad</Link>
      </div>

      <div className="spy-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'running'} className={tab === 'running' ? 'on' : ''} onClick={() => setTab('running')}>
          Long-running <span>{running.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>
          Watchlist <span>{ads.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'trending'} className={tab === 'trending' ? 'on' : ''} onClick={() => setTab('trending')}>
          Trending
        </button>
      </div>

      {tab === 'trending' ? <Trending token={token} onRemake={(q, product) => router.push(`/chat?${new URLSearchParams({ q, tool: 'ugc', ...(product ? { product } : {}) })}`)} /> : <>
      {stale.length > 0 && (
        <div className="spy-note">
          <b>{plural(stale.length, 'ad')} not checked this week.</b> Open each one and say if it is still running.
        </div>
      )}

      {loading ? (
        <div className="spy-grid">{[0, 1, 2, 3, 4].map(i => <div key={i} className="spy-media spy-skel" />)}</div>
      ) : ads.length === 0 ? (
        <div className="spy-empty">
          <h2>Nothing on watch yet</h2>
          <p>Break down a competitor&apos;s ad, then tap <b>Watch this ad</b>. The clock starts that day.</p>
          <Link href="/generate/teardown" className="spy-btn">Break down an ad</Link>
        </div>
      ) : list.length === 0 ? (
        <div className="spy-empty"><p>None of your ads are still running.</p></div>
      ) : (
        <>
          {top && (
            <button className="spy-card spy-top" onClick={() => setOpenId(top.id)}>
              <div className="spy-media"><Thumb ad={top} /><span className="spy-rank">#1</span></div>
              <div className="spy-top-body">
                <div className="spy-top-who">{top.competitor}{top.platform ? <span> · {top.platform}</span> : null}</div>
                {top.teardown?.hook && <div className="spy-top-hook">“{String(top.teardown.hook).slice(0, 140)}”</div>}
                <div className="spy-stats">
                  <div><small>Running</small><b>{plural(daysLive(top.first_seen_at, top.died_at), 'day')}</b></div>
                  <div><small>Status</small><b title={VERDICT_HINT[verdictFor(top.first_seen_at, top.died_at)]}>{VERDICT_LABEL[verdictFor(top.first_seen_at, top.died_at)]}</b></div>
                  <div><small>Checked</small><b>{daysSinceCheck(top.last_confirmed_at) === 0 ? 'Today' : `${daysSinceCheck(top.last_confirmed_at)}d ago`}</b></div>
                </div>
                <div className="spy-top-actions">
                  <span className="spy-btn" onClick={e => { e.stopPropagation(); remake(top) }}>Remake for my product</span>
                  <span className="spy-btn ghost">See breakdown</span>
                </div>
              </div>
            </button>
          )}

          {rest.length > 0 && (
            <div className="spy-grid">
              {rest.map((ad, i) => {
                const days = daysLive(ad.first_seen_at, ad.died_at)
                return (
                  <button key={ad.id} className={`spy-vid${ad.died_at ? ' dead' : ''}`} onClick={() => setOpenId(ad.id)}>
                    <div className="spy-media">
                      <Thumb ad={ad} />
                      {!ad.died_at && tab === 'running' && <span className="spy-rank">#{i + (top ? 2 : 1)}</span>}
                      {ad.died_at && <span className="spy-rank">Stopped</span>}
                    </div>
                    <div className="spy-vt">{ad.competitor}</div>
                    <div className="spy-vs">{ad.died_at ? `Ran ${days}d` : `${days}d running`} · {VERDICT_LABEL[verdictFor(ad.first_seen_at, ad.died_at)]}</div>
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}

      </>}

      {open && tab !== 'trending' && (
        <div className="spy-scrim" onClick={() => setOpenId(null)}>
          <aside className="spy-drawer" role="dialog" aria-modal aria-label={`${open.competitor} ad`} onClick={e => e.stopPropagation()}>
            <div className="spy-d-head">
              <div>
                <b>{open.competitor}</b>
                <span>{open.platform}{open.source_url ? <> · <a href={open.source_url} target="_blank" rel="noreferrer">Original</a></> : null}</span>
              </div>
              <button className="spy-x" aria-label="Close" onClick={() => setOpenId(null)}><X size={16} /></button>
            </div>

            <div className="spy-d-body">
              {open.thumb_url && <div className="spy-media spy-d-media"><Thumb ad={open} /></div>}
              {open.teardown?.hook && <p className="spy-d-hook">“{open.teardown.hook}”</p>}

              <div className="spy-stats">
                <div><small>{open.died_at ? 'Ran' : 'Running'}</small><b>{plural(daysLive(open.first_seen_at, open.died_at), 'day')}</b></div>
                <div><small>Cuts</small><b>{open.teardown?.cuts ?? '—'}</b></div>
                <div><small>Pacing</small><b>{open.teardown?.pacing || '—'}</b></div>
              </div>
              <p className="spy-d-hint">{VERDICT_HINT[verdictFor(open.first_seen_at, open.died_at)]}</p>

              {!!open.teardown?.beats?.length && (
                <>
                  <h3>Script</h3>
                  <ol className="spy-beats">
                    {open.teardown.beats.map((b, i) => <li key={i}>{b}</li>)}
                  </ol>
                </>
              )}

              {(open.teardown?.character || open.teardown?.scene || open.teardown?.musicMood || open.teardown?.captionStyle) && (
                <>
                  <h3>How it&apos;s made</h3>
                  <dl className="spy-dl">
                    {open.teardown?.character && <><dt>Creator</dt><dd>{open.teardown.character}</dd></>}
                    {open.teardown?.scene && <><dt>Scene</dt><dd>{open.teardown.scene}</dd></>}
                    {open.teardown?.musicMood && <><dt>Music</dt><dd>{open.teardown.musicMood}</dd></>}
                    {open.teardown?.captionStyle && <><dt>Captions</dt><dd>{open.teardown.captionStyle}</dd></>}
                  </dl>
                </>
              )}
            </div>

            <div className="spy-d-foot">
              <div className="spy-d-check">
                {open.died_at ? (
                  <button disabled={busyId === open.id} onClick={() => mark(open.id, 'live')}>Running again</button>
                ) : (
                  <>
                    <button disabled={busyId === open.id} onClick={() => mark(open.id, 'live')}>Still running</button>
                    <button disabled={busyId === open.id} onClick={() => mark(open.id, 'dead')}>Stopped</button>
                  </>
                )}
                <button disabled={busyId === open.id} onClick={() => remove(open.id)}>Remove</button>
              </div>
              <button className="spy-btn wide" onClick={() => remake(open)}>Remake for my product</button>
            </div>
          </aside>
        </div>
      )}

      <style>{`
        .spy { max-width: 1240px; margin: 0 auto; width: 100%; }
        .spy-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
        .spy-head h1 { margin: 0; font-size: 28px; line-height: 1.15; font-weight: 600; letter-spacing: -0.03em; }
        .spy-head p { margin: 6px 0 0; font-size: 15px; color: var(--ink-3); }
        .spy-btn { display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 14px; border-radius: 8px; border: 1px solid var(--ink); background: var(--ink); color: var(--on-ink); font: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer; white-space: nowrap; }
        .spy-btn:hover { opacity: .88; }
        .spy-btn.ghost { background: transparent; color: var(--ink); border-color: var(--border-strong); }
        .spy-btn.ghost:hover { background: var(--hover); opacity: 1; }
        .spy-btn.wide { width: 100%; height: 42px; }

        .spy-tabs { display: flex; gap: 4px; margin: 24px 0 20px; border-bottom: 1px solid var(--border); }
        .spy-tabs button { height: 38px; padding: 0 12px; margin-bottom: -1px; background: none; border: 0; border-bottom: 2px solid transparent; font: inherit; font-size: 13.5px; color: var(--ink-3); cursor: pointer; display: flex; align-items: center; gap: 7px; }
        .spy-tabs button span { font-size: 12px; color: var(--ink-mute); }
        .spy-tabs button:hover { color: var(--ink); }
        .spy-tabs .on { color: var(--ink); font-weight: 500; border-bottom-color: var(--ink); }
        .spy-tabs .off { cursor: default; color: var(--ink-fade); }
        .spy-tabs .off:hover { color: var(--ink-fade); }
        .spy-tabs .off span { padding: 1px 6px; border-radius: 5px; background: var(--surface-2); font-size: 11px; }

        .spy-note { margin-bottom: 20px; padding: 12px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); font-size: 13.5px; color: var(--ink-3); }
        .spy-note b { color: var(--ink); font-weight: 500; }

        .spy-media { position: relative; aspect-ratio: 9 / 16; border-radius: 10px; overflow: hidden; background: var(--surface-2); }
        .spy-media img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; transition: transform .4s ease; }
        .spy-noimg { position: absolute; inset: 0; display: grid; place-items: center; font-size: 28px; font-weight: 600; color: var(--ink-fade); }
        .spy-rank { position: absolute; top: 8px; left: 8px; font-size: 11.5px; padding: 2px 7px; border-radius: 6px; background: var(--surface); color: var(--ink); }
        .spy-skel { animation: spy-pulse 1.4s ease-in-out infinite; }
        @keyframes spy-pulse { 50% { opacity: .55; } }

        .spy-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow-sm); }
        .spy-top { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 28px; padding: 20px; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; margin-bottom: 32px; transition: border-color .15s; }
        .spy-top:hover { border-color: var(--border-strong); }
        .spy-top > .spy-media { align-self: start; }
        .spy-top-body { display: flex; flex-direction: column; gap: 16px; min-width: 0; padding: 4px 0; }
        .spy-top-who { font-size: 13.5px; font-weight: 500; }
        .spy-top-who span { color: var(--ink-mute); font-weight: 400; }
        .spy-top-hook { font-size: 22px; line-height: 1.3; font-weight: 600; letter-spacing: -0.02em; text-wrap: balance; }
        .spy-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: 10px; }
        .spy-stats > div { padding: 10px 14px; border-left: 1px solid var(--border); min-width: 0; }
        .spy-stats > div:first-child { border-left: 0; }
        .spy-stats small { display: block; font-size: 12px; color: var(--ink-mute); }
        .spy-stats b { display: block; margin-top: 2px; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .spy-top-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; }

        .spy-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 20px 16px; align-items: start; }
        .spy-vid { display: block; min-width: 0; padding: 0; background: none; border: 0; text-align: left; font: inherit; color: inherit; cursor: pointer; }
        .spy-vid:hover .spy-media img { transform: scale(1.03); }
        .spy-vid.dead .spy-media { opacity: .6; }
        .spy-vt { margin-top: 10px; font-size: 13.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .spy-vs { margin-top: 1px; font-size: 12.5px; color: var(--ink-mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

        .spy-empty { padding: 48px 24px; border: 1px dashed var(--border-strong); border-radius: 12px; text-align: center; }
        .spy-empty h2 { margin: 0 0 6px; font-size: 17px; font-weight: 600; letter-spacing: -0.015em; }
        .spy-empty p { margin: 0 auto; max-width: 420px; font-size: 14px; color: var(--ink-3); line-height: 1.5; }
        .spy-empty .spy-btn { margin-top: 18px; }

        .spy-scrim { position: fixed; inset: 0; z-index: 200; background: rgba(0,0,0,.28); animation: spy-fade .15s ease; }
        @keyframes spy-fade { from { opacity: 0; } }
        .spy-drawer { position: absolute; top: 0; right: 0; bottom: 0; width: min(440px, 100%); background: var(--surface); border-left: 1px solid var(--border); display: flex; flex-direction: column; animation: spy-in .22s cubic-bezier(.2,.8,.2,1); }
        @keyframes spy-in { from { transform: translateX(24px); opacity: 0; } }
        .spy-d-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 20px; border-bottom: 1px solid var(--border); }
        .spy-d-head b { display: block; font-size: 15px; font-weight: 600; }
        .spy-d-head span { font-size: 12.5px; color: var(--ink-mute); }
        .spy-d-head a { color: var(--ink-3); text-decoration: underline; text-underline-offset: 2px; }
        .spy-x { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 8px; border: 0; background: none; color: var(--ink-3); cursor: pointer; }
        .spy-x:hover { background: var(--hover); color: var(--ink); }
        .spy-d-body { flex: 1; overflow-y: auto; padding: 20px; }
        .spy-d-media { width: 150px; margin-bottom: 18px; }
        .spy-d-hook { margin: 0 0 18px; font-size: 19px; line-height: 1.35; font-weight: 600; letter-spacing: -0.02em; }
        .spy-d-hint { margin: 10px 0 0; font-size: 13px; color: var(--ink-mute); }
        .spy-d-body h3 { margin: 26px 0 10px; font-size: 13px; font-weight: 600; }
        .spy-beats { margin: 0; padding: 0; list-style: none; counter-reset: b; }
        .spy-beats li { counter-increment: b; position: relative; padding: 0 0 12px 30px; font-size: 13.5px; line-height: 1.5; color: var(--ink-2); }
        .spy-beats li::before { content: counter(b); position: absolute; left: 0; top: 1px; width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--border-strong); display: grid; place-items: center; font-size: 11px; color: var(--ink-3); }
        .spy-dl { display: grid; grid-template-columns: 84px 1fr; gap: 8px 12px; margin: 0; font-size: 13.5px; }
        .spy-dl dt { color: var(--ink-mute); }
        .spy-dl dd { margin: 0; color: var(--ink-2); }
        .spy-d-foot { padding: 14px 20px 18px; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
        .spy-d-check { display: flex; gap: 6px; }
        .spy-d-check button { flex: 1; height: 34px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 13px; color: var(--ink-2); cursor: pointer; }
        .spy-d-check button:hover { background: var(--hover); color: var(--ink); }
        .spy-d-check button:disabled { opacity: .5; cursor: wait; }
        @media (prefers-reduced-motion: reduce) { .spy-skel, .spy-scrim, .spy-drawer { animation: none; } }

        @media (max-width: 900px) {
          .spy-top { grid-template-columns: 140px minmax(0, 1fr); gap: 20px; }
          .spy-top-hook { font-size: 18px; }
        }
        @media (max-width: 720px) {
          .spy { padding: 20px 16px 120px !important; }
          .spy-head h1 { display: none; }
          .spy-head p { font-size: 14px; }
          .spy-head .spy-btn { height: 34px; padding: 0 12px; }
          .spy-tabs { overflow-x: auto; margin: 18px -16px 16px; padding: 0 16px; }
          .spy-tabs button { flex-shrink: 0; }
          .spy-top { grid-template-columns: 96px minmax(0, 1fr); gap: 14px; padding: 14px; margin-bottom: 24px; }
          .spy-top-hook { font-size: 15px; }
          .spy-top-body { gap: 10px; padding: 0; }
          .spy-top-body .spy-stats, .spy-top-actions .ghost { display: none; }
          .spy-top-actions .spy-btn { width: 100%; }
          .spy-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 12px; }
          .spy-drawer { width: 100%; border-left: 0; }
          .spy-d-foot { padding-bottom: calc(18px + env(safe-area-inset-bottom)); }
        }
      `}</style>
    </main>
  )
}
