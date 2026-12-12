// Spy persistence. Every call fails soft: if migration 026 isn't applied the
// scan still works, just without the cache and growth history.

import type { SupabaseClient } from '@supabase/supabase-js'
import { rank, type Snapshot } from './score'
import type { SpyItem, SpyPatterns, SpyQuery, SpyRanked, SpyScan, SpySourceStatus, SpyPlatform, SpyTeardown } from './types'

export const SCAN_CACHE_HOURS = 6
const MAX_SNAPSHOTS = 20

let missing = false // set once we learn the tables don't exist, to skip pointless calls
const isMissing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205')

function warn(where: string, e: { code?: string; message?: string } | null) {
  if (!e) return
  if (isMissing(e)) { missing = true; return }
  console.warn(`[spy] ${where}:`, e.message)
}

interface ScanRow {
  id: string; query: SpyQuery; results: Array<{ key: string; score: number; tags: SpyRanked['tags']; signals: SpyRanked['signals']; idea?: SpyRanked['idea'] }>
  patterns: SpyPatterns | null; sources: SpyScan['sources']; created_at: string
}

async function hydrate(db: SupabaseClient, row: ScanRow, cached: boolean): Promise<SpyScan | null> {
  const keys = row.results.map(r => r.key)
  if (!keys.length) return { id: row.id, query: row.query, createdAt: row.created_at, cached, results: [], patterns: row.patterns, sources: row.sources ?? {} }
  const { data, error } = await db.from('spy_items').select('key, data, teardown').in('key', keys)
  if (error) { warn('hydrate', error); return null }
  const byKey = new Map((data ?? []).map(d => [d.key as string, d]))
  const results: SpyRanked[] = []
  for (const r of row.results) {
    const d = byKey.get(r.key)
    if (d) results.push({ item: d.data as SpyItem, score: r.score, tags: r.tags, signals: r.signals, idea: r.idea ?? null, teardown: (d.teardown as SpyTeardown) ?? null })
  }
  return { id: row.id, query: row.query, createdAt: row.created_at, cached, results, patterns: row.patterns, sources: row.sources ?? {} }
}

export async function cachedScan(db: SupabaseClient, queryKey: string): Promise<SpyScan | null> {
  if (missing) return null
  const since = new Date(Date.now() - SCAN_CACHE_HOURS * 3_600_000).toISOString()
  const { data, error } = await db.from('spy_scans')
    .select('id, query, results, patterns, sources, created_at')
    .eq('query_key', queryKey).gte('created_at', since)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) { warn('cachedScan', error); return null }
  return data ? hydrate(db, data as ScanRow, true) : null
}

export async function latestScan(db: SupabaseClient, userId: string): Promise<SpyScan | null> {
  if (missing) return null
  const { data, error } = await db.from('spy_scans')
    .select('id, query, results, patterns, sources, created_at')
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) { warn('latestScan', error); return null }
  return data ? hydrate(db, data as ScanRow, true) : null
}

// Last snapshot we hold for each key (for measured growth).
export async function previousSnapshots(db: SupabaseClient, keys: string[]): Promise<Map<string, Snapshot | null>> {
  const map = new Map<string, Snapshot | null>()
  if (missing || !keys.length) return map
  const { data, error } = await db.from('spy_items').select('key, snapshots, teardown').in('key', keys)
  if (error) { warn('previousSnapshots', error); return map }
  for (const d of data ?? []) {
    const snaps = (d.snapshots as Snapshot[]) ?? []
    map.set(d.key as string, snaps[snaps.length - 1] ?? null)
  }
  return map
}

export async function cachedTeardowns(db: SupabaseClient, keys: string[]): Promise<Map<string, SpyTeardown>> {
  const map = new Map<string, SpyTeardown>()
  if (missing || !keys.length) return map
  const { data, error } = await db.from('spy_items').select('key, teardown').in('key', keys).not('teardown', 'is', null)
  if (error) { warn('cachedTeardowns', error); return map }
  for (const d of data ?? []) map.set(d.key as string, d.teardown as SpyTeardown)
  return map
}

// Upsert items and append today's metrics to their history. Two queries total
// (read existing snapshots, then one bulk upsert), whatever the batch size.
export async function saveItems(db: SupabaseClient, items: SpyItem[], now: Date) {
  if (missing || !items.length) return
  const keys = items.map(i => i.key)
  const { data, error } = await db.from('spy_items').select('key, snapshots').in('key', keys)
  if (error) { warn('saveItems read', error); return }
  const prev = new Map((data ?? []).map(d => [d.key as string, (d.snapshots as Snapshot[]) ?? []]))
  const t = now.toISOString()
  const rows = items.map(i => {
    const snaps = prev.get(i.key) ?? []
    const next = i.platform !== 'meta'
      ? [...snaps, { t, views: i.metrics.views, likes: i.metrics.likes, comments: i.metrics.comments, shares: i.metrics.shares }].slice(-MAX_SNAPSHOTS)
      : snaps
    return { key: i.key, platform: i.platform, data: i, snapshots: next, last_seen_at: t }
  })
  // teardown is left out of the row, so an upsert never wipes a cached one.
  const { error: upErr } = await db.from('spy_items').upsert(rows, { onConflict: 'key' })
  warn('saveItems upsert', upErr)
}

export async function saveScan(
  db: SupabaseClient, userId: string, queryKey: string, query: SpyQuery,
  ranked: SpyRanked[], patterns: SpyPatterns | null, sources: Partial<Record<SpyPlatform, SpySourceStatus>>,
): Promise<{ id: string; created_at: string } | null> {
  if (missing) return null
  const { data, error } = await db.from('spy_scans').insert({
    user_id: userId, query_key: queryKey, query, patterns, sources,
    results: ranked.map(r => ({ key: r.item.key, score: r.score, tags: r.tags, signals: r.signals, idea: r.idea ?? null })),
  }).select('id, created_at').single()
  if (error) { warn('saveScan', error); return null }
  return data
}

// One stored video/ad, ranked on its own stored numbers. This is the only
// source for a paid breakdown: its links get fetched by our server, so they
// must never come from the browser. Throws when the database can't answer, so
// the caller can tell "unknown video" from "try again".
export async function getItem(db: SupabaseClient, key: string): Promise<SpyRanked | null> {
  const { data, error } = await db.from('spy_items').select('data, snapshots, last_seen_at').eq('key', key).maybeSingle()
  if (error) throw new Error(`spy_items: ${error.message}`)
  if (!data) return null
  const snaps = (data.snapshots as Snapshot[]) ?? []
  // The newest snapshot is the one `data` holds; growth is against the one before.
  const r = rank([data.data as SpyItem], Date.parse(data.last_seen_at), new Map([[key, snaps[snaps.length - 2] ?? null]]))[0]
  // "Rising" means faster than the rest of a scan; alone, every video would be.
  return { ...r, tags: r.tags.filter(t => t !== 'Rising') }
}

export async function saveTeardown(db: SupabaseClient, key: string, td: SpyTeardown) {
  if (missing) return
  const { error } = await db.from('spy_items').update({ teardown: td, teardown_at: new Date().toISOString() }).eq('key', key)
  warn('saveTeardown', error)
}

export async function getTeardown(db: SupabaseClient, key: string): Promise<SpyTeardown | null> {
  if (missing) return null
  const { data, error } = await db.from('spy_items').select('teardown').eq('key', key).maybeSingle()
  if (error) { warn('getTeardown', error); return null }
  return (data?.teardown as SpyTeardown) ?? null
}
