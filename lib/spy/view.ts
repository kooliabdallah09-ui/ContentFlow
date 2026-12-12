// Browser side of the Spy, shared by the Spy page (components/spy/Trending.tsx)
// and the Spy card in Sicnorp's chat (components/chat/SpyCard.tsx): labels,
// number formats, the last scan kept in the browser, and the scan stream.

import { describeOnScreen } from '@/lib/on-screen-text'
import type { ScanEvent } from './scan'
import type { SpyPatterns, SpyPlan, SpyPlatform, SpyRanked, SpyTeardown } from './types'

export const PLATFORM_LABEL: Record<SpyPlatform, string> = { tiktok: 'TikTok', instagram: 'Instagram Reel', meta: 'Meta ad' }
export const PLATFORM_NAME: Record<SpyPlatform, string> = { tiktok: 'TikTok', instagram: 'Reels', meta: 'Meta ads' }
export const ALL_PLATFORMS: SpyPlatform[] = ['tiktok', 'instagram', 'meta']
// Meta ads are opt-in: mostly plain product shots, and over half a scan's cost.
export const DEFAULT_PLATFORMS: SpyPlatform[] = ['tiktok', 'instagram']
export const COUNTRIES = ['FR', 'US', 'GB', 'DE', 'ES', 'IT', 'BE', 'CA']

export const fmt = (v: number | null | undefined) =>
  v == null ? '—' : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}K` : String(Math.round(v))

export const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`
}

export const authorOf = (r: SpyRanked) => `${r.item.platform !== 'meta' ? '@' : ''}${r.item.author}`

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** What "Make my version" asks Sicnorp for, from the chat card and the Spy page. */
export function remakeRequest(r: SpyRanked, td: SpyTeardown, product?: string | null): string {
  return [
    `Make our own version of ${authorOf(r)}'s ${r.item.platform === 'meta' ? 'ad' : 'video'} for ${product || 'my product'}. Keep the idea, not the words.`,
    `Its hook: "${cut(td.hook, 160)}".`,
    td.whyItWorks.length ? `Why it works: ${td.whyItWorks.slice(0, 2).map(w => cut(w, 140)).join(' ')}` : '',
    td.remakeIdeas[0] ? `Idea to try: ${cut(td.remakeIdeas[0], 200).replace(/[.…]?$/, '.')}` : '',
    td.onScreen ? `Redo its on-screen text for us too${r.item.durationSec ? ` (the original is ${Math.round(r.item.durationSec)}s)` : ''}: ${cut(describeOnScreen(td.onScreen, r.item.durationSec), 900)}` : '',
  ].filter(Boolean).join(' ')
}

export function statLine(r: SpyRanked): string {
  if (r.item.platform === 'meta') {
    const d = r.signals.daysRunning
    const v = r.item.ad?.variants
    const b = r.signals.brandAds
    return [d != null ? `${d}d running` : null, b && b > 1 ? `${b} ads live` : v && v > 1 ? `${v} versions` : null].filter(Boolean).join(' · ') || 'Meta ad'
  }
  return `${fmt(r.item.metrics.views)} views · ${fmt(r.signals.viewsPerHour)}/h`
}

/* ── The last scan, kept in the browser: reopening it is free ───────────── */

const STORE_KEY = 'imalaya:spy:last:v2'

export interface SavedScan {
  keywords: string
  country: string
  platforms: SpyPlatform[]
  productId: string | null
  plan: SpyPlan | null
  results: SpyRanked[]
  patterns: SpyPatterns | null
  tds: Record<string, SpyTeardown>
  createdAt: string
  query?: string   // what was actually searched (the form may have changed since)
  scanId?: string  // set by the chat card, to find its own scan again after leaving
}

export const scanQuery = (kw: string[], country: string, platforms: SpyPlatform[], productId: string | null) =>
  JSON.stringify([kw, country, [...platforms].sort(), productId])

export function loadLastScan(): SavedScan | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as SavedScan | null
    return s?.results?.length ? s : null
  } catch { return null }
}

export function saveLastScan(s: SavedScan) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)) } catch { /* quota: ignore */ }
}

/* ── The scan stream: one JSON object per line ──────────────────────────── */

export type StreamEvent = ScanEvent | { type: 'failed'; error: string }

/** Reads a scan to its end. Resolves false when the connection dropped early. */
export async function readScan(body: ReadableStream<Uint8Array>, on: (e: StreamEvent) => void): Promise<boolean> {
  let finished = false
  try {
    const reader = body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    for (;;) {
      const { done, value } = await reader.read()
      buf += done ? dec.decode() : dec.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) if (line) {
        const e = JSON.parse(line) as StreamEvent
        if (e.type === 'done' || e.type === 'failed') finished = true
        on(e)
      }
      if (done) break
    }
  } catch (e) {
    console.error('[spy] stream', e)
  }
  return finished
}
