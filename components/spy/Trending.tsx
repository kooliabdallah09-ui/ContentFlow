'use client'

// Spy > Trending: search a niche, get the TikToks and Meta ads that are
// winning right now, ranked, with the patterns behind them and a teardown
// per video. Uses the .spy-* styles defined in app/watchlist/page.tsx.
//
// One paid call (/api/spy/scan, SPY_SCAN_CR credits) streams the plan, each
// platform, the patterns and the breakdown of #1 as they land. Other
// breakdowns are /api/spy/teardown, SPY_BREAKDOWN_CR each.
// The last scan is kept in localStorage: reopening it is free.

import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { showError, showSuccess } from '@/lib/notifications'
import { useCredits } from '@/lib/useCredits'
import { SPY_BREAKDOWN_CR, SPY_SCAN_CR } from '@/lib/spy/pricing'
import type { ScanEvent } from '@/lib/spy/scan'
import { mixPlatforms } from '@/lib/spy/score'
import type { SpyPatterns, SpyPlan, SpyPlatform, SpyProduct, SpyRanked, SpyTeardown } from '@/lib/spy/types'

type Filter = 'all' | SpyPlatform
type Step = { state: 'idle' | 'loading' | 'done' | 'error'; count?: number; dropped?: number; error?: string }

interface Saved {
  keywords: string
  country: string
  platforms: SpyPlatform[]
  productId: string | null
  plan: SpyPlan | null
  results: SpyRanked[]
  patterns: SpyPatterns | null
  tds: Record<string, SpyTeardown>
  createdAt: string
  query?: string // what was actually searched (the form may have changed since)
}

interface Product { id: string; name: string; category: string | null; description: string | null }

const STORE_KEY = 'imalaya:spy:last:v2'
const COUNTRIES = ['FR', 'US', 'GB', 'DE', 'ES', 'IT', 'BE', 'CA']
const IDLE: Step = { state: 'idle' }

const fmt = (v: number | null | undefined) =>
  v == null ? '—' : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K` : String(Math.round(v))

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
}

function statLine(r: SpyRanked): string {
  if (r.item.platform === 'meta') {
    const d = r.signals.daysRunning
    const v = r.item.ad?.variants
    const b = r.signals.brandAds
    return [d != null ? `${d}d running` : null, b && b > 1 ? `${b} ads live` : v && v > 1 ? `${v} versions` : null].filter(Boolean).join(' · ') || 'Meta ad'
  }
  return `${fmt(r.item.metrics.views)} views · ${fmt(r.signals.viewsPerHour)}/h`
}

function stats(r: SpyRanked): Array<[string, string, string?]> {
  if (r.item.platform === 'meta') {
    return [
      ['Running', r.signals.daysRunning != null ? `${r.signals.daysRunning} days` : '—', 'Brands stop paying for ads that don\'t sell'],
      (r.signals.brandAds ?? 1) > 1
        ? ['Brand ads', String(r.signals.brandAds), 'Ads this brand runs for these searches: it is scaling what works']
        : ['Versions', r.item.ad?.variants != null ? String(r.item.ad.variants) : '—', 'Copies of this ad running at once: the brand is scaling it'],
      ['Status', r.item.ad?.active ? 'Live' : 'Stopped'],
    ]
  }
  return [
    ['Views / hour', fmt(r.signals.viewsPerHour), r.signals.measured ? 'Measured between two scans' : 'Average since posting'],
    r.item.platform === 'instagram'
      ? ['Views', fmt(r.item.metrics.views), 'Instagram search does not give follower counts']
      : ['Vs followers', r.signals.outlier != null ? `${r.signals.outlier >= 10 ? Math.round(r.signals.outlier) : r.signals.outlier.toFixed(1)}×` : '—', 'Views divided by the creator\'s followers'],
    ['Engagement', r.signals.engagement != null ? `${(r.signals.engagement * 100).toFixed(1)}%` : '—', 'Likes, comments, shares and saves per view'],
  ]
}

function Thumb({ r }: { r: SpyRanked }) {
  const [bad, setBad] = useState(false)
  if (!r.item.thumb || bad) return <span className="spy-noimg">{r.item.author.slice(0, 1).toUpperCase()}</span>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={r.item.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
}

const PLATFORM_LABEL: Record<SpyPlatform, string> = { tiktok: 'TikTok', instagram: 'Instagram Reel', meta: 'Meta ad' }
const PLATFORM_NAME: Record<SpyPlatform, string> = { tiktok: 'TikTok', instagram: 'Reels', meta: 'Meta ads' }
const ALL_PLATFORMS: SpyPlatform[] = ['tiktok', 'instagram', 'meta']

export default function Trending({ token, onRemake }: {
  token: () => Promise<string | null>
  onRemake: (td: SpyTeardown) => void
}) {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [keywords, setKeywords] = useState('')
  const [platforms, setPlatforms] = useState<SpyPlatform[]>(ALL_PLATFORMS)
  const [country, setCountry] = useState('FR')
  const [products, setProducts] = useState<Product[]>([])
  const [productId, setProductId] = useState<string | null>(null)
  const [plan, setPlan] = useState<SpyPlan | null>(null)
  const [planStep, setPlanStep] = useState<Step>(IDLE)
  const [steps, setSteps] = useState<Record<SpyPlatform, Step>>({ tiktok: IDLE, instagram: IDLE, meta: IDLE })
  const [results, setResults] = useState<SpyRanked[]>([])
  const [patterns, setPatterns] = useState<SpyPatterns | null>(null)
  const [patternStep, setPatternStep] = useState<Step>(IDLE)
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [tds, setTds] = useState<Record<string, SpyTeardown | 'loading' | 'error'>>({})
  const [saving, setSaving] = useState(false)
  const inflight = useRef(new Set<string>())
  const lastQuery = useRef('')          // what the scan on screen searched
  const tdProduct = useRef<string | null>(null) // product the breakdowns were made for
  const { refresh: refreshCredits } = useCredits()

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const t = await token()
    if (!t) throw new Error('Sign in again')
    const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, ...(init?.headers ?? {}) } })
    const data = await res.json().catch(() => ({}))
    return { res, data }
  }, [token])

  const product: SpyProduct | null = (() => {
    const p = products.find(x => x.id === productId)
    return p ? { name: p.name, category: p.category, description: p.description } : null
  })()

  // Restore the last scan + check access + load products, once.
  useEffect(() => {
    void (async () => {
      try {
        const { res } = await api('/api/spy/scan')
        setAllowed(res.ok)
        if (!res.ok) return
      } catch { setAllowed(false); return }
      try {
        const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as Saved | null
        if (saved?.results?.length) {
          setKeywords(saved.keywords); setCountry(saved.country); setPlatforms(saved.platforms)
          setProductId(saved.productId); setPlan(saved.plan); setResults(saved.results)
          setPatterns(saved.patterns); setTds(saved.tds ?? {}); setCreatedAt(saved.createdAt)
          tdProduct.current = saved.productId
          lastQuery.current = saved.query ?? ''
        }
      } catch { /* corrupted: ignore */ }
      try {
        const { res, data } = await api('/api/products-studio')
        if (res.ok) setProducts((data.products ?? []).map((p: Product) => ({ id: p.id, name: p.name, category: p.category, description: p.description })))
      } catch { /* products are optional */ }
    })()
  }, [api])

  // Persist whenever the visible scan changes (teardowns included, not in-flight ones).
  useEffect(() => {
    if (!results.length || !createdAt) return
    const done: Record<string, SpyTeardown> = {}
    for (const r of results) { const v = tds[r.item.key]; if (typeof v === 'object') done[r.item.key] = v }
    const saved: Saved = { keywords, country, platforms, productId, plan, results, patterns, tds: done, createdAt, query: lastQuery.current }
    try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)) } catch { /* quota: ignore */ }
  }, [results, patterns, tds, createdAt]) // eslint-disable-line react-hooks/exhaustive-deps

  const runTeardown = useCallback(async (r: SpyRanked, p: SpyProduct | null) => {
    const k = r.item.key
    if (inflight.current.has(k)) return
    inflight.current.add(k)
    setTds(prev => ({ ...prev, [k]: 'loading' }))
    try {
      const { res, data } = await api('/api/spy/teardown', { method: 'POST', body: JSON.stringify({ result: { ...r, teardown: undefined }, product: p }) })
      if (!res.ok) throw new Error(data.error || 'Failed')
      setTds(prev => ({ ...prev, [k]: data.teardown }))
    } catch (e) {
      setTds(prev => ({ ...prev, [k]: 'error' }))
      showError('Breakdown failed', e instanceof Error ? e.message : 'Try again')
    } finally {
      inflight.current.delete(k)
      refreshCredits()
    }
  }, [api, refreshCredits])

  const searching = planStep.state === 'loading' || ALL_PLATFORMS.some(p => steps[p].state === 'loading')
  const running = searching || patternStep.state === 'loading'

  async function run(force = false) {
    const kw = keywords.split(',').map(s => s.trim()).filter(Boolean)
    if (!kw.length) { showError('Type a keyword', 'For example: skincare, serum'); return }
    if (!platforms.length) { showError('Pick a platform', 'TikTok, Reels or Meta ads'); return }
    const query = JSON.stringify([kw, country, [...platforms].sort(), productId])
    // Pressing Find again on the scan already shown would pay for the same thing.
    const same = !!createdAt && results.length > 0 && Date.now() - Date.parse(createdAt) < 6 * 3_600_000
      && query === lastQuery.current
    if (same && !force) { showSuccess('This scan is already up to date', 'Press Rescan to pay for a fresh one'); return }

    const t = await token()
    if (!t) { showError('Sign in again'); return }
    setPlanStep({ state: 'loading' })
    let res: Response
    try {
      res = await fetch('/api/spy/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ keywords: kw, platforms, country, product, force }),
      })
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || 'Try again')
    } catch (e) {
      // Nothing was charged: leave the previous scan on screen.
      setPlanStep(IDLE)
      showError('Could not start the scan', e instanceof Error ? e.message : 'Try again')
      return
    }
    refreshCredits()

    // Paid breakdowns survive a rescan when they were made for the same product.
    const kept: Record<string, SpyTeardown> = {}
    if (tdProduct.current === productId) for (const [k, v] of Object.entries(tds)) if (typeof v === 'object') kept[k] = v
    tdProduct.current = productId
    lastQuery.current = query
    setOpenKey(null); setResults([]); setCreatedAt(null); setPatterns(null); setPatternStep(IDLE); setTds(kept); setFilter('all')
    setSteps({ tiktok: IDLE, instagram: IDLE, meta: IDLE })

    let all: SpyRanked[] = []
    let firstAt: string | null = null
    let left = platforms.length
    let finished = false
    // Also saved from here, so leaving the page mid-scan doesn't lose a paid scan.
    let pats: SpyPatterns | null = null
    const keep = () => {
      if (!all.length || !firstAt) return
      const done: Record<string, SpyTeardown> = {}
      for (const r of all) if (kept[r.item.key]) done[r.item.key] = kept[r.item.key]
      const saved: Saved = { keywords, country, platforms, productId, plan: planNow, results: all, patterns: pats, tds: done, createdAt: firstAt, query }
      try { localStorage.setItem(STORE_KEY, JSON.stringify(saved)) } catch { /* quota: ignore */ }
    }
    let planNow: SpyPlan | null = null
    const landed = () => {
      left--
      if (left || !all.length) return
      setPatternStep({ state: 'loading' })
      setTds(prev => ({ ...prev, [all[0].item.key]: typeof prev[all[0].item.key] === 'object' ? prev[all[0].item.key] : 'loading' }))
    }
    const on = (e: ScanEvent | { type: 'failed'; error: string }) => {
      if (e.type === 'plan') {
        planNow = e.plan
        setPlan(e.plan); setPlanStep({ state: 'done' })
        setSteps(s => ({ ...s, ...Object.fromEntries(platforms.map(p => [p, { state: 'loading' }])) }))
      } else if (e.type === 'platform') {
        all = mixPlatforms([...all, ...e.results])
        firstAt ??= e.createdAt
        setResults(all); setCreatedAt(firstAt)
        const saved: Record<string, SpyTeardown> = {}
        for (const r of e.results) if (r.teardown) saved[r.item.key] = r.teardown
        for (const [k, v] of Object.entries(saved)) kept[k] ??= v
        keep()
        setTds(prev => ({ ...saved, ...prev }))
        setSteps(s => ({ ...s, [e.platform]: { state: 'done', count: e.results.length, dropped: e.source?.dropped } }))
        landed()
      } else if (e.type === 'platformError') {
        setSteps(s => ({ ...s, [e.platform]: { state: 'error', error: e.error } }))
        landed()
      } else if (e.type === 'patterns') {
        pats = e.patterns; keep()
        setPatterns(e.patterns); setPatternStep({ state: e.patterns ? 'done' : 'error' })
      } else if (e.type === 'breakdown') {
        if (e.teardown) { kept[e.key] = e.teardown; keep() }
        setTds(prev => e.teardown ? { ...prev, [e.key]: e.teardown } : typeof prev[e.key] === 'object' ? prev : { ...prev, [e.key]: 'error' })
      } else if (e.type === 'done') {
        finished = true
        if (e.refunded >= e.charged) showError('Nothing found', 'Your credits were given back. Try a broader word.')
        else if (e.refunded) showSuccess(`${e.refunded} credits given back`, 'Part of the scan didn\'t work')
      } else {
        finished = true
        showError('Scan failed', e.error)
      }
    }

    try {
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        buf += done ? dec.decode() : dec.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) if (line) on(JSON.parse(line))
        if (done) break
      }
    } catch (e) {
      console.error('[spy] stream', e)
    }
    if (!finished) showError('The connection dropped', 'You may be missing part of this scan')
    // Nothing may stay spinning once the scan is over.
    const stop = (st: Step): Step => st.state === 'loading' ? { state: 'error', error: 'stopped' } : st
    setPlanStep(stop)
    setSteps(s => ({ tiktok: stop(s.tiktok), instagram: stop(s.instagram), meta: stop(s.meta) }))
    setPatternStep(stop)
    setTds(prev => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, v === 'loading' && !inflight.current.has(k) ? 'error' : v])))
    refreshCredits()
  }

  // Closing the tab mid-scan would lose what was just paid for.
  useEffect(() => {
    if (!running) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [running])

  async function watch(r: SpyRanked, td: SpyTeardown) {
    setSaving(true)
    try {
      const { res, data } = await api('/api/watchlist', {
        method: 'POST',
        body: JSON.stringify({ competitor: r.item.author, platform: r.item.platform === 'instagram' ? 'other' : r.item.platform, sourceUrl: r.item.url, thumbUrl: r.item.thumb, teardown: td }),
      })
      if (!res.ok) throw new Error(data.error || 'Failed')
      showSuccess('Added to your watchlist')
    } catch (e) {
      showError('Could not save', e instanceof Error ? e.message : 'Try again')
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!openKey) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenKey(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openKey])

  if (allowed === null) return <div className="spy-grid">{[0, 1, 2, 3, 4].map(i => <div key={i} className="spy-media spy-skel" />)}</div>
  if (!allowed) return <div className="spy-empty"><h2>Coming soon</h2><p>Trending finds the TikToks and ads that are taking off in your niche.</p></div>

  const scan = results.length ? { results, patterns } : null
  const list = results.filter(r => filter === 'all' || r.item.platform === filter)
  const top = list[0]
  const rest = list.slice(1)
  const open = results.find(r => r.item.key === openKey) ?? null
  const openTd = open ? tds[open.item.key] : undefined
  const count = (p: SpyPlatform) => results.filter(r => r.item.platform === p).length
  const byKey = new Map(results.map(r => [r.item.key, r]))
  const toggle = (p: SpyPlatform) => setPlatforms(ps => ps.includes(p) ? ps.filter(x => x !== p) : [...ps, p])
  const showSteps = running || planStep.state === 'error' || ALL_PLATFORMS.some(p => steps[p].state === 'error')

  return (
    <>
      <form className="spt-search" onSubmit={e => { e.preventDefault(); void run() }}>
        <input
          value={keywords}
          onChange={e => setKeywords(e.target.value)}
          placeholder="Your niche, e.g. skincare, serum (up to 3)"
          aria-label="Keywords"
          disabled={running}
        />
        <div className="spt-opts">
          {ALL_PLATFORMS.map(p => (
            <button type="button" key={p} className={platforms.includes(p) ? 'on' : ''} aria-pressed={platforms.includes(p)} onClick={() => toggle(p)} disabled={running}>
              {PLATFORM_NAME[p]}
            </button>
          ))}
          <select value={country} onChange={e => setCountry(e.target.value)} aria-label="Country for Meta ads" disabled={running}>
            {COUNTRIES.map(c => <option key={c}>{c}</option>)}
          </select>
          <button type="submit" className="spy-btn" disabled={running}>{running ? 'Searching…' : `Find trends · ${SPY_SCAN_CR} credits`}</button>
        </div>
      </form>
      <div className="spt-for">
        {products.length > 0 && (
          <label>
            For
            <select value={productId ?? ''} onChange={e => setProductId(e.target.value || null)} disabled={running} aria-label="Tailor advice to a product">
              <option value="">any product</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {plan && (
          <span className="spt-plan" title="What the last search looked at">
            {plan.hashtags.map(h => <span key={h}>#{h}</span>)}
            {[...new Set([...plan.reelSearches, ...plan.metaTerms])].map(t => <span key={t}>“{t}”</span>)}
          </span>
        )}
      </div>

      {showSteps && (
        <ol className="spt-steps" aria-live="polite">
          <li className={planStep.state}>Picking what to search{planStep.state === 'error' ? `: ${planStep.error}` : ''}</li>
          {platforms.map(pf => {
            const st = steps[pf]
            return (
              <li key={pf} className={st.state}>
                {PLATFORM_NAME[pf]}
                {st.state === 'loading' && ' · searching, up to 2 min'}
                {st.state === 'done' && ` · ${st.count} found${st.dropped ? `, ${st.dropped} off-topic removed` : ''}`}
                {st.state === 'error' && ` · didn't answer: ${st.error}`}
              </li>
            )
          })}
        </ol>
      )}

      {!scan && searching ? (
        <div className="spy-grid">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="spy-media spy-skel" />)}</div>
      ) : !scan ? (
        <div className="spy-empty">
          <h2>Find what&apos;s working in your niche</h2>
          <p>Type a few words about what you sell. You get the TikToks and Reels growing fastest and the ads brands keep paying for, and why the best one works. A scan costs {SPY_SCAN_CR} credits, with the top breakdown included. Each extra breakdown is {SPY_BREAKDOWN_CR}.</p>
        </div>
      ) : (
        <>
          <div className="spt-meta">
            <span>
              {ALL_PLATFORMS.filter(p => count(p) > 0).map(p => `${count(p)} ${PLATFORM_NAME[p]}`).join(' · ')}
              {createdAt && ` · found ${ago(createdAt)}`}
            </span>
            {!running && <button type="button" onClick={() => run(true)}>Rescan · {SPY_SCAN_CR} credits</button>}
          </div>

          {patternStep.state === 'loading' && (
            <section className="spy-card spt-patterns"><h2>What&apos;s working</h2><div className="spt-loading"><span className="spy-skel" /><span className="spy-skel" /><p>Reading the top results…</p></div></section>
          )}
          {patterns && (
            <section className="spy-card spt-patterns">
              <h2>What&apos;s working</h2>
              <p className="spt-sum">{patterns.summary}</p>
              <div className="spt-pgrid">
                {patterns.patterns.map((p, i) => (
                  <div key={i} className="spt-pat">
                    <b>{p.name}</b>
                    <p>{p.what}</p>
                    <p className="spt-how">{p.howToUse}</p>
                    {p.examples.length > 0 && (
                      <div className="spt-ex">
                        {p.examples.map(k => byKey.get(k)).filter((r): r is SpyRanked => !!r).map(r => (
                          <button key={r.item.key} type="button" className="spy-media" onClick={() => setOpenKey(r.item.key)} aria-label={`Open ${r.item.author}`}>
                            <Thumb r={r} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {patterns.hooks.length > 0 && (
                <>
                  <h3>Hooks to film</h3>
                  <ul className="spt-hooks">
                    {patterns.hooks.map((h, i) => (
                      <li key={i}><button type="button" title="Copy" onClick={() => { void navigator.clipboard?.writeText(h); showSuccess('Hook copied') }}>“{h}”</button></li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}

          <div className="spy-tabs spt-filter" role="tablist">
            {([['all', 'All', results.length], ...ALL_PLATFORMS.map(p => [p, PLATFORM_NAME[p], count(p)])] as Array<[Filter, string, number]>).map(([f, label, c]) => (
              <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{label} <span>{c}</span></button>
            ))}
          </div>

          {top && (
            <button className="spy-card spy-top" onClick={() => setOpenKey(top.item.key)}>
              <div className="spy-media"><Thumb r={top} /><span className="spy-rank">#1</span></div>
              <div className="spy-top-body">
                <div className="spy-top-who">{top.item.platform !== 'meta' ? '@' : ''}{top.item.author}<span> · {PLATFORM_LABEL[top.item.platform]}</span></div>
                <div className="spy-top-hook">
                  {(() => { const td = tds[top.item.key]; return typeof td === 'object' && td.hook ? `“${td.hook.slice(0, 140)}”` : (top.item.caption.slice(0, 140) || '—') })()}
                </div>
                {top.tags.length > 0 && <div className="spt-tags">{top.tags.map(t => <span key={t}>{t}</span>)}</div>}
                <div className="spy-stats">{stats(top).map(([l, v, h]) => <div key={l} title={h}><small>{l}</small><b>{v}</b></div>)}</div>
                <div className="spy-top-actions">
                  <span className="spy-btn ghost">See breakdown</span>
                </div>
              </div>
            </button>
          )}

          {rest.length > 0 && (
            <div className="spy-grid">
              {rest.map((r, i) => (
                <button key={r.item.key} className="spy-vid" onClick={() => setOpenKey(r.item.key)}>
                  <div className="spy-media">
                    <Thumb r={r} />
                    <span className="spy-rank">#{i + 2}</span>
                    {r.tags[0] && <span className="spt-tag1">{r.tags[0]}</span>}
                  </div>
                  <div className="spy-vt">{r.item.platform !== 'meta' ? '@' : ''}{r.item.author}</div>
                  <div className="spy-vs">{statLine(r)}</div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {open && (
        <div className="spy-scrim" onClick={() => setOpenKey(null)}>
          <aside className="spy-drawer" role="dialog" aria-modal aria-label={`${open.item.author}`} onClick={e => e.stopPropagation()}>
            <div className="spy-d-head">
              <div>
                <b>{open.item.platform !== 'meta' ? '@' : ''}{open.item.author}</b>
                <span>{PLATFORM_LABEL[open.item.platform]} · score {open.score}{open.item.url ? <> · <a href={open.item.url} target="_blank" rel="noreferrer">Original</a></> : null}</span>
              </div>
              <button className="spy-x" aria-label="Close" onClick={() => setOpenKey(null)}><X size={16} /></button>
            </div>

            <div className="spy-d-body">
              <div className="spt-d-top">
                <div className="spy-media spy-d-media"><Thumb r={open} /></div>
                <div className="spt-d-side">
                  {open.tags.length > 0 && <div className="spt-tags">{open.tags.map(t => <span key={t}>{t}</span>)}</div>}
                  {open.item.platform !== 'meta' && (
                    <dl className="spy-dl spt-raw">
                      <dt>Views</dt><dd>{fmt(open.item.metrics.views)}</dd>
                      <dt>Likes</dt><dd>{fmt(open.item.metrics.likes)}</dd>
                      <dt>Shares</dt><dd>{fmt(open.item.metrics.shares)}</dd>
                      {open.item.metrics.saves != null && <><dt>Saves</dt><dd>{fmt(open.item.metrics.saves)}</dd></>}
                      {open.item.authorFollowers != null && <><dt>Followers</dt><dd>{fmt(open.item.authorFollowers)}</dd></>}
                      <dt>Posted</dt><dd>{open.signals.ageHours != null ? `${Math.max(1, Math.round(open.signals.ageHours / 24))}d ago` : '—'}</dd>
                    </dl>
                  )}
                </div>
              </div>

              <div className="spy-stats">{stats(open).map(([l, v, h]) => <div key={l} title={h}><small>{l}</small><b>{v}</b></div>)}</div>

              {open.item.caption && <p className="spy-d-hint">{open.item.caption.slice(0, 400)}</p>}

              {typeof openTd === 'object' ? (
                <>
                  <h3>Hook</h3>
                  <p className="spy-d-hook">“{openTd.hook}”</p>
                  {openTd.whyItWorks.length > 0 && (<><h3>Why it works</h3><ul className="spt-list">{openTd.whyItWorks.map((w, i) => <li key={i}>{w}</li>)}</ul></>)}
                  {openTd.buyerQuestions?.length > 0 && (<><h3>What buyers ask</h3><ul className="spt-list">{openTd.buyerQuestions.map((w, i) => <li key={i}>{w}</li>)}</ul><p className="spy-d-hint">From the top comments. Answer these in your version.</p></>)}
                  {openTd.scenes?.length > 0 ? (
                    <><h3>Shot by shot</h3><ol className="spt-scenes">{openTd.scenes.map((sc, i) => <li key={i}><span>{sc.t}</span>{sc.shot}</li>)}</ol></>
                  ) : openTd.beats.length > 0 && (<><h3>Script</h3><ol className="spy-beats">{openTd.beats.map((b, i) => <li key={i}>{b}</li>)}</ol></>)}
                  <h3>How it&apos;s made</h3>
                  <dl className="spy-dl">
                    {openTd.angle && <><dt>Angle</dt><dd>{openTd.angle}</dd></>}
                    {openTd.audience && <><dt>For</dt><dd>{openTd.audience}</dd></>}
                    {openTd.character && <><dt>Creator</dt><dd>{openTd.character}</dd></>}
                    {openTd.scene && <><dt>Scene</dt><dd>{openTd.scene}</dd></>}
                    <dt>Pacing</dt><dd>{openTd.pacing}, ~{openTd.cuts} cuts</dd>
                    {openTd.musicMood && <><dt>Music</dt><dd>{openTd.musicMood}</dd></>}
                  </dl>
                  {openTd.remakeIdeas.length > 0 && (<><h3>Remake ideas</h3><ul className="spt-list">{openTd.remakeIdeas.map((w, i) => <li key={i}>{w}</li>)}</ul></>)}
                  {!openTd.deep && !openTd.hadTranscript && <p className="spy-d-hint">Read from the caption and cover only, so the script is an estimate.</p>}
                </>
              ) : openTd === 'loading' ? (
                <div className="spt-loading"><span className="spy-skel" /><span className="spy-skel" /><span className="spy-skel" /><p>{open.item.platform === 'tiktok' ? 'Watching the video and reading the comments… about 30 seconds' : 'Breaking it down…'}</p></div>
              ) : (
                <>
                  <button className="spy-btn ghost wide spt-break" onClick={() => runTeardown(open, product)}>{openTd === 'error' ? 'Try the breakdown again' : 'Break it down'} · {SPY_BREAKDOWN_CR} credits</button>
                  <p className="spy-d-hint">{open.item.platform === 'tiktok' ? 'Watches the video shot by shot and reads the top comments.' : open.item.platform === 'instagram' ? 'Reads the caption, cover and top comments.' : 'Reads the ad copy and video cover.'}</p>
                </>
              )}
            </div>

            <div className="spy-d-foot">
              {typeof openTd === 'object' && (
                <div className="spy-d-check">
                  <button disabled={saving} onClick={() => watch(open, openTd)}>Watch this {open.item.platform === 'meta' ? 'ad' : 'video'}</button>
                </div>
              )}
              <button className="spy-btn wide" disabled={typeof openTd !== 'object'} onClick={() => typeof openTd === 'object' && onRemake(openTd)}>Remake for my product</button>
            </div>
          </aside>
        </div>
      )}

      <style>{`
        .spt-search { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
        .spt-search input { flex: 1 1 280px; min-width: 0; height: 40px; padding: 0 14px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--surface); font: inherit; font-size: 14px; color: var(--ink); outline: none; }
        .spt-search input:focus { border-color: var(--ink); }
        .spt-opts { display: flex; gap: 6px; align-items: center; }
        .spt-opts > button:not(.spy-btn), .spt-opts select { height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 13.5px; color: var(--ink-3); cursor: pointer; }
        .spt-opts > button.on { border-color: var(--ink); color: var(--ink); font-weight: 500; }
        .spt-opts .spy-btn { height: 40px; }
        .spt-opts .spy-btn:disabled { opacity: .6; cursor: wait; }
        .spt-for { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: -6px 0 16px; font-size: 13px; color: var(--ink-mute); }
        .spt-for label { display: flex; align-items: center; gap: 6px; }
        .spt-for select { height: 30px; padding: 0 8px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 13px; color: var(--ink); }
        .spt-plan { display: flex; gap: 6px; flex-wrap: wrap; }
        .spt-plan span { padding: 2px 8px; border-radius: 6px; background: var(--surface-2); color: var(--ink-3); font-size: 12.5px; }
        .spt-steps { list-style: none; margin: 0 0 16px; padding: 12px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); display: flex; flex-direction: column; gap: 6px; font-size: 13.5px; color: var(--ink-3); }
        .spt-steps li { display: flex; align-items: center; gap: 8px; }
        .spt-steps li::before { content: ''; width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--border-strong); flex-shrink: 0; }
        .spt-steps li.loading { color: var(--ink); }
        .spt-steps li.loading::before { border-color: var(--ink); border-right-color: transparent; animation: spt-spin .8s linear infinite; }
        .spt-steps li.done::before { background: var(--ink); border-color: var(--ink); }
        .spt-steps li.error { color: var(--ink); }
        .spt-steps li.error::before { border-color: #c2410c; background: #c2410c; }
        @keyframes spt-spin { to { transform: rotate(360deg); } }
        .spt-scenes { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 10px; }
        .spt-scenes li { display: grid; grid-template-columns: 64px 1fr; gap: 10px; font-size: 13.5px; line-height: 1.5; color: var(--ink-2); }
        .spt-scenes span { font-size: 12px; color: var(--ink-mute); font-variant-numeric: tabular-nums; padding-top: 1px; }
        .spt-meta { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; font-size: 13px; color: var(--ink-mute); }
        .spt-meta button { background: none; border: 0; font: inherit; color: var(--ink-3); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
        .spt-patterns { padding: 20px; margin-bottom: 8px; }
        .spt-patterns h2 { margin: 0; font-size: 15px; font-weight: 600; }
        .spt-patterns h3 { margin: 20px 0 8px; font-size: 13px; font-weight: 600; }
        .spt-sum { margin: 6px 0 16px; font-size: 14px; color: var(--ink-2); line-height: 1.5; max-width: 760px; }
        .spt-pgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
        .spt-pat { padding: 14px; border: 1px solid var(--border); border-radius: 10px; }
        .spt-pat b { font-size: 13.5px; font-weight: 600; }
        .spt-pat p { margin: 6px 0 0; font-size: 13px; line-height: 1.45; color: var(--ink-3); }
        .spt-pat .spt-how { color: var(--ink-2); }
        .spt-ex { display: flex; gap: 6px; margin-top: 10px; }
        .spt-ex .spy-media { width: 38px; border: 0; padding: 0; border-radius: 6px; cursor: pointer; }
        .spt-hooks { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
        .spt-hooks button { background: none; border: 0; padding: 4px 0; font: inherit; font-size: 13.5px; color: var(--ink-2); text-align: left; cursor: pointer; }
        .spt-hooks button:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; }
        .spt-filter { margin-top: 20px; }
        .spt-tags { display: flex; gap: 5px; flex-wrap: wrap; }
        .spt-tags span { font-size: 11.5px; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--border); color: var(--ink-3); }
        .spt-tag1 { position: absolute; bottom: 8px; left: 8px; font-size: 11px; padding: 2px 7px; border-radius: 6px; background: var(--surface); color: var(--ink); }
        .spt-d-top { display: flex; gap: 16px; margin-bottom: 16px; }
        .spt-d-top .spy-d-media { margin: 0; flex-shrink: 0; width: 130px; }
        .spt-d-side { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
        .spt-raw { grid-template-columns: 72px 1fr; font-size: 13px; gap: 4px 10px; }
        .spt-list { margin: 0; padding-left: 18px; font-size: 13.5px; line-height: 1.5; color: var(--ink-2); }
        .spt-list li { margin-bottom: 6px; }
        .spt-loading { margin-top: 22px; display: flex; flex-direction: column; gap: 8px; }
        .spt-loading span { height: 14px; border-radius: 6px; background: var(--surface-2); }
        .spt-loading span:nth-child(2) { width: 80%; } .spt-loading span:nth-child(3) { width: 60%; }
        .spt-loading p { margin: 4px 0 0; font-size: 13px; color: var(--ink-mute); }
        .spt-break { margin-top: 22px; }
        .spy-d-foot .spy-btn:disabled { opacity: .45; cursor: default; }
        @media (max-width: 720px) {
          .spt-opts { flex-wrap: wrap; width: 100%; }
          .spt-opts .spy-btn { flex: 1; }
        }
      `}</style>
    </>
  )
}
