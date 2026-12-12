'use client'

// The Spy inside the chat. Sicnorp proposes a niche to look at; the user runs
// the scan here and gets the same thing as Spy > Trending: the patterns that
// work, hooks, the best videos and ads, and a breakdown or a remake of any.
//
// Same paid calls as the Spy page (/api/spy/scan and /teardown). The full scan
// is also kept as the page's "last scan", so it can be opened there for free;
// the card itself keeps only the best ones (a chat is saved as one row).

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Card } from '@/lib/sicnorp'
import { SPY_BREAKDOWN_CR, SPY_SCAN_CR } from '@/lib/spy/pricing'
import { mixPlatforms } from '@/lib/spy/score'
import type { SpyPlatform, SpyRanked, SpyTeardown } from '@/lib/spy/types'
import { ago, ALL_PLATFORMS, authorOf, COUNTRIES, loadLastScan, PLATFORM_LABEL, PLATFORM_NAME, readScan, remakeRequest, saveLastScan, scanQuery, statLine, type SavedScan } from '@/lib/spy/view'
import { api, Head, IC, Step, Svg, type CardCtx } from './Cards'

type SpyCardT = Extract<Card, { type: 'spy-scan' }>

const KEEP = 12
const FIRST = 6
const cut = (s: string | null | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s ?? '')

// Scans being read by this tab, even if the user moved to another page of the app.
const LIVE = new Set<string>()

function slim(r: SpyRanked): SpyRanked {
  const i = r.item
  return {
    ...r, teardown: undefined,
    item: {
      ...i, caption: cut(i.caption, 400), hashtags: i.hashtags.slice(0, 8),
      comments: i.comments?.slice(0, 12).map(c => ({ ...c, text: cut(c.text, 200) })),
      ad: i.ad ? { ...i.ad, bodies: i.ad.bodies.slice(0, 2).map(b => cut(b, 600)) } : null,
    },
  }
}

/** What a scan looks like on the card, from the full scan. */
function fromSaved(s: SavedScan): Partial<SpyCardT> {
  const results = s.results.slice(0, KEEP).map(slim)
  const keys = new Set(results.map(r => r.item.key))
  return {
    results, total: s.results.length, patterns: s.patterns, createdAt: s.createdAt,
    tds: Object.fromEntries(Object.entries(s.tds).filter(([k]) => keys.has(k))),
    searched: s.plan ? [...(s.plan.tiktokSearches ? [] : s.plan.hashtags.map(h => `#${h}`)), ...new Set([...(s.plan.tiktokSearches ?? []), ...s.plan.reelSearches, ...s.plan.metaTerms])] : undefined,
  }
}

/** The scan as Sicnorp remembers it: enough to plan an ad from, under ~2,600 characters. */
export function spySummary(c: SpyCardT): string {
  const what = `"${c.keywords.join(', ')}" (${c.country})`
  if (c.stage === 'scanning' && !c.read) return `[[card Spy scan for ${what}: still running, no conclusions yet]]`
  if (!c.results?.length) return `[[card Spy scan for ${what}: ${c.stage === 'error' ? `did not work (${c.error ?? 'no results'})` : 'proposed, not run yet'}]]`
  const pats = (c.patterns?.patterns ?? []).map(p => `${p.name}: ${cut(p.what, 110)} How to use: ${cut(p.howToUse, 130)}`).join(' | ')
  const top = c.results.slice(0, 6).map(r => {
    const td = c.tds?.[r.item.key]
    return `${authorOf(r)} (${PLATFORM_LABEL[r.item.platform]}, ${statLine(r)})${td?.hook ? ` hook: ${cut(td.hook, 110)}` : r.idea?.note ? `: ${cut(r.idea.note, 110)}` : r.item.caption ? `: ${cut(r.item.caption.replace(/\s+/g, ' '), 70)}` : ''}`
  }).join(' | ')
  const s = `Spy scan DONE for ${what}. What works: ${cut(c.patterns?.summary, 280)} Patterns: ${pats}. Top results: ${top}.`
  return `[[card ${cut(s.replace(/\]\]/g, ']'), 2500)}]]`
}

function Thumb({ r }: { r: SpyRanked }) {
  const [bad, setBad] = useState(false)
  if (!r.item.thumb || bad) return <i>{r.item.author.slice(0, 1).toUpperCase()}</i>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={r.item.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
}

export function SpyScanCard({ card, ctx }: { card: SpyCardT; ctx: CardCtx }) {
  const stage = card.stage ?? 'idle'
  const searching = stage === 'scanning' && !card.read
  const usable = stage === 'done' || (stage === 'scanning' && !!card.read)
  const results = card.results ?? []
  const product = card.productId ? ctx.ws?.products.find(p => p.id === card.productId) : undefined
  const [words, setWords] = useState(card.keywords.join(', '))
  const [sel, setSel] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [breaking, setBreaking] = useState<string | null>(null)
  const [tdError, setTdError] = useState<string | null>(null)
  const [last] = useState(loadLastScan)
  const mine = useRef(false)
  const set = (patch: Partial<SpyCardT>) => ctx.update(patch)

  async function scan() {
    const kw = words.split(',').map(s => s.trim()).filter(Boolean).slice(0, 3)
    if (!kw.length || !card.platforms.length || mine.current) return
    mine.current = true
    const { platforms, country } = card
    const productId = card.productId ?? null
    const scanId = `${Date.now()}`
    set({ stage: 'scanning', error: undefined, keywords: kw, scanId, searched: undefined, steps: undefined, results: undefined, patterns: undefined, tds: undefined, refunded: undefined, saved: undefined, read: undefined })
    const fail = (error: string) => { mine.current = false; LIVE.delete(scanId); set({ stage: 'error', error }) }

    const token = await ctx.token()
    if (!token) return fail('Please sign in again.')
    let body: ReadableStream<Uint8Array>
    try {
      const res = await fetch('/api/spy/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ keywords: kw, platforms, country, product: product ? { name: product.name, category: product.type, description: product.description } : null }),
      })
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || 'Could not start the scan. Nothing was charged.')
      body = res.body
    } catch (e) { return fail(e instanceof Error ? e.message : 'Could not start the scan.') }

    LIVE.add(scanId)
    ctx.refreshCredits()
    const full: SavedScan = {
      keywords: kw.join(', '), country, platforms, productId, plan: null, results: [], patterns: null, tds: {},
      createdAt: new Date().toISOString(), query: scanQuery(kw, country, platforms, productId), scanId,
    }
    let steps: NonNullable<SpyCardT['steps']> = {}
    let refunded = 0
    let saved = 0
    let failed: string | null = null
    const show = (extra?: Partial<SpyCardT>) => {
      // Breakdowns bought while this one was finishing were saved there: keep them.
      const s = loadLastScan()
      if (s?.scanId === scanId) full.tds = { ...s.tds, ...full.tds }
      if (full.results.length) saveLastScan(full)
      set({ ...fromSaved(full), steps, ...extra })
    }
    let read = false
    const ready = () => {
      if (read || !full.results.length) return
      read = true
      const best = full.patterns?.patterns[0]
      ctx.note(
        best
          ? `The scan is in. The strongest pattern is **${best.name}**. Pick one to use, open any video to see why it works, or ask me what I'd make from this.`
          : "The scan is in. Open any video to see why it works, or ask me what I'd make from this.",
        ['What would you make from this?', '3 hooks based on this'],
      )
    }
    const ended = await readScan(body, e => {
      if (e.type === 'plan') {
        full.plan = e.plan
        steps = Object.fromEntries(platforms.map(p => [p, { state: 'run' }]))
      } else if (e.type === 'platform') {
        full.results = mixPlatforms([...full.results, ...e.results])
        for (const r of e.results) if (r.teardown) full.tds[r.item.key] = r.teardown
        steps = { ...steps, [e.platform]: { state: 'done', count: e.results.length } }
      } else if (e.type === 'platformError') {
        steps = { ...steps, [e.platform]: { state: 'error' } }
      } else if (e.type === 'patterns') {
        full.patterns = e.patterns
        show({ read: true })
        ready()
        return
      } else if (e.type === 'breakdown') {
        if (e.teardown) full.tds[e.key] = e.teardown
      } else if (e.type === 'done') {
        refunded = e.refunded
        saved = e.saved
      } else {
        failed = e.error
      }
      show()
    })
    LIVE.delete(scanId)
    mine.current = false
    ctx.refreshCredits()
    if (!full.results.length) {
      show({ stage: 'error', error: failed ?? (ended ? 'Nothing found, so your credits were given back. Try a broader word.' : 'The connection dropped before any result came in.') })
      return
    }
    show({ stage: 'done', refunded, saved, error: failed ?? (ended ? undefined : 'The connection dropped, so part of this scan may be missing.') })
    ready()
  }

  // Came back to a chat whose scan was started before leaving: pick the results
  // up from the browser, where the scan keeps writing while this tab is open.
  useEffect(() => {
    if (stage !== 'scanning' || mine.current) return
    const pick = () => {
      const s = loadLastScan()
      const found = s && s.scanId === card.scanId ? s : null
      const running = !!card.scanId && LIVE.has(card.scanId)
      if (!running) ctx.update(found ? { ...fromSaved(found), stage: 'done' } : { stage: 'error', error: 'This scan was interrupted when the page closed.' })
      else if (found && found.results.length !== card.total) ctx.update(fromSaved(found))
    }
    const t = setInterval(pick, 1500)
    return () => clearInterval(t)
  }, [stage, card.scanId, card.total, ctx])

  // Closing the tab mid-scan would lose what was just paid for.
  useEffect(() => {
    if (stage !== 'scanning') return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [stage])

  async function breakDown(r: SpyRanked) {
    const k = r.item.key
    setBreaking(k); setTdError(null)
    try {
      const d = await api<{ teardown: SpyTeardown }>(ctx, '/api/spy/teardown', { result: r, product: product ? { name: product.name, category: product.type, description: product.description } : null })
      ctx.update({ tds: { ...card.tds, [k]: d.teardown } })
      // Paid for: keep it on the Spy page too, when it's showing this scan.
      const s = loadLastScan()
      if (s && s.results.some(x => x.item.key === k)) saveLastScan({ ...s, tds: { ...s.tds, [k]: d.teardown } })
    } catch (e) {
      setTdError(e instanceof Error ? e.message : 'The breakdown failed.')
    } finally {
      setBreaking(null)
      ctx.refreshCredits()
    }
  }

  const forProduct = product ? ` for ${product.name}` : ' for my product'
  const remake = (r: SpyRanked, td: SpyTeardown) => ctx.say(remakeRequest(r, td, product?.name), 'ugc')

  const open = results.find(r => r.item.key === sel)
  const td = open ? card.tds?.[open.item.key] : undefined
  const shown = all ? results : results.slice(0, FIRST)
  const title = stage === 'idle' || stage === 'error' ? 'Spy: what\'s working now' : `Spy: ${card.keywords.join(', ')}`

  return (
    <div className="sx-card">
      <Head icon={IC.spy} title={title} tag={stage === 'done' && card.createdAt ? `${card.total ?? results.length} found · ${ago(card.createdAt)}` : undefined} />

      {stage === 'idle' || stage === 'error' ? (
        <div className="sx-cb sx-traits">
          {card.why ? <div className="sx-tip sx-st" style={{ marginTop: 0 }}><Svg d={IC.bulb} /><span>{card.why}</span></div> : null}
          <label className="sx-trait"><span>Niche</span><input className="sx-in" value={words} maxLength={120} placeholder="t shirts, oversized tee" onChange={e => setWords(e.target.value)} /></label>
          <div className="sx-trait">
            <span>Look at</span>
            <div>{ALL_PLATFORMS.map(p => (
              <button key={p} type="button" aria-pressed={card.platforms.includes(p)} className={card.platforms.includes(p) ? 'on' : ''}
                onClick={() => set({ platforms: card.platforms.includes(p) ? card.platforms.filter(x => x !== p) : [...card.platforms, p] })}>{PLATFORM_NAME[p]}</button>
            ))}</div>
          </div>
          <div className="sx-trait">
            <span>Country</span>
            <div>{COUNTRIES.map(c => <button key={c} type="button" aria-pressed={card.country === c} className={card.country === c ? 'on' : ''} onClick={() => set({ country: c })}>{c}</button>)}</div>
          </div>
        </div>
      ) : null}

      {searching ? (
        <div className="sx-cb">
          <Step state={card.steps ? 'done' : 'run'} label="Choosing what to search" />
          {card.platforms.map((p: SpyPlatform) => {
            const st = card.steps?.[p]
            return <Step key={p} state={st?.state === 'run' ? 'run' : st ? 'done' : 'todo'} label={PLATFORM_NAME[p]} meta={st?.state === 'done' ? `${st.count} found` : st?.state === 'error' ? "didn't answer" : st ? 'searching' : undefined} />
          })}
          <Step state={results.length && card.platforms.every(p => card.steps?.[p] && card.steps[p]?.state !== 'run') ? 'run' : 'todo'} label="Reading why the best ones work" />
        </div>
      ) : null}

      {card.patterns ? (
        <div className="sx-cb sx-spy-pats">
          <p className="sx-pr">{card.patterns.summary}</p>
          {card.patterns.patterns.map((p, i) => (
            <div key={p.name} className="sx-spy-pat sx-st" style={{ '--i': i } as React.CSSProperties}>
              <div><b>{p.name}</b><span>{p.what}</span></div>
              <button className="sx-btn ghost" onClick={() => ctx.say(`Make a video ad${forProduct} with the "${p.name}" pattern. ${cut(p.howToUse, 240)}`, 'ugc')}>Use this</button>
            </div>
          ))}
        </div>
      ) : null}

      {results.length ? (
        <div className="sx-cb">
          <div className="sx-spy-grid">
            {shown.map((r, i) => (
              <button key={r.item.key} type="button" aria-pressed={sel === r.item.key} className={`sx-spy-v${sel === r.item.key ? ' on' : ''}`} onClick={() => { setSel(sel === r.item.key ? null : r.item.key); setTdError(null) }}>
                <div><Thumb r={r} /><em>#{i + 1}</em></div>
                <b>{authorOf(r)}</b>
                <span>{statLine(r)}</span>
              </button>
            ))}
          </div>
          {results.length > FIRST ? <button className="sx-lnk sx-spy-more" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show ${results.length - FIRST} more`}</button> : null}

          {open ? (
            <div className="sx-spy-d">
              <div className="sx-spy-dh">
                <b>{authorOf(open)}</b>
                <span>{PLATFORM_LABEL[open.item.platform]}{open.tags.length ? ` · ${open.tags.join(' · ')}` : ''}</span>
                {open.item.url ? <a className="sx-lnk" href={open.item.url} target="_blank" rel="noreferrer">Watch it <span>→</span></a> : null}
              </div>
              {td ? (
                <>
                  <p className="sx-spy-hook">“{td.hook}”</p>
                  {td.whyItWorks.length ? <><h4>Why it works</h4><ul>{td.whyItWorks.map(w => <li key={w}>{w}</li>)}</ul></> : null}
                  {td.buyerQuestions?.length ? <><h4>What buyers ask</h4><ul>{td.buyerQuestions.map(w => <li key={w}>{w}</li>)}</ul></> : null}
                  {td.onScreen ? <><h4>Text on screen</h4><ul>{td.onScreen.lines.map(l => <li key={`${l.from}${l.text}`}>“{l.text}”</li>)}{td.onScreen.subtitles ? <li>Subtitles of what is said</li> : null}</ul></> : null}
                  {td.remakeIdeas.length ? <><h4>Ideas for you</h4><ul>{td.remakeIdeas.map(w => <li key={w}>{w}</li>)}</ul></> : null}
                  <button className="sx-btn pri" onClick={() => remake(open, td)}>Make my version</button>
                </>
              ) : stage === 'scanning' && open === results[0] ? (
                <p className="sx-mini">Breaking this one down now, it&apos;s included in the scan. It can take another minute.</p>
              ) : (
                <>
                  {open.item.caption ? <p className="sx-mini">{cut(open.item.caption, 220)}</p> : null}
                  {tdError ? <div className="sx-err">{tdError}</div> : null}
                  <button className="sx-btn" disabled={!!breaking || searching} onClick={() => breakDown(open)}>
                    {breaking === open.item.key ? 'Breaking it down…' : <>Why does it work? <small>{SPY_BREAKDOWN_CR} cr</small></>}
                  </button>
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {card.patterns?.hooks.length ? (
        <div className="sx-cb sx-spy-hooks">
          <h4>Hooks to try</h4>
          <ul>{card.patterns.hooks.map(h => <li key={h}><button type="button" onClick={() => ctx.say(`Make a video ad${forProduct} that opens with: "${cut(h, 200)}"`, 'ugc')}>“{h}”<span>Use</span></button></li>)}</ul>
        </div>
      ) : null}

      {card.error ? <div className="sx-cb sx-err" style={{ paddingTop: stage === 'error' ? 0 : undefined }}>{card.error}</div> : null}
      {stage === 'done' && card.refunded ? <div className="sx-cb sx-mini">{card.refunded} credits were given back, part of the scan didn&apos;t work.</div> : null}
      {stage === 'done' && card.saved ? <div className="sx-cb sx-mini">{card.saved} credits were given back, part of this was already saved from a recent scan.</div> : null}

      <div className="sx-cf">
        {stage === 'idle' || stage === 'error' ? (
          <>
            <button className="sx-btn pri" disabled={!words.trim() || !card.platforms.length} onClick={scan}>Find what&apos;s working <small>{SPY_SCAN_CR} cr</small></button>
            {last ? <button className="sx-lnk" onClick={() => set({ ...fromSaved(last), keywords: last.keywords.split(',').map(s => s.trim()).filter(Boolean), country: last.country, platforms: last.platforms, productId: last.productId ?? card.productId, stage: 'done', error: undefined })}>Open last scan: {cut(last.keywords, 28)}, {ago(last.createdAt)} (free)</button> : null}
          </>
        ) : !usable ? <span className="sx-mini">About a minute. Keep this tab open.</span> : (
          <>
            <button className="sx-btn" onClick={() => ctx.say("What would you make from this?")}>What would you make?</button>
            <Link className="sx-lnk" href="/watchlist#trending">Open the Spy page <span>→</span></Link>
          </>
        )}
      </div>
    </div>
  )
}
