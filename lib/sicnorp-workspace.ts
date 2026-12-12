// What Sicnorp knows about the account it's talking to: brand profile, saved
// products, AI creators, scenes, the latest ads and the credit balance.
//
// It's read fresh on every message (a handful of small selects) and goes two
// places: a compact block in Sicnorp's system prompt, with ids so its cards can
// point at a real creator / scene / product, and the chat page (via
// /api/chat/sicnorp/workspace) for the personal suggestions and the pickers
// on the cards.
//
// Server-only: uses the service-role client, always scoped to one user id.

import { videoUrlOf } from '@/lib/video-url'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBrandContext, type BrandContext } from './brand-context'

export interface WsProduct { id: string; name: string; description: string; photo: string | null; type: string | null }
export interface WsCreator { id: string; name: string; handle: string | null; niche: string | null; personality: string | null; portrait: string | null; seed: boolean }
export interface WsScene { id: string; name: string; category: string | null; description: string | null; image: string | null }
export interface WsAd {
  id: string; product: string; status: string; at: string
  engine: string | null; duration: number | null
  script: string | null; frame: string | null; videoUrl: string | null
}
export interface Workspace {
  brand: BrandContext | null
  products: WsProduct[]
  creators: WsCreator[]
  scenes: WsScene[]
  ads: WsAd[]
  credits: number | null
  /** First AI creator is free on this account. */
  freeCreator: boolean
  /** Live Spy scans (admin-only while testing). Set by the routes, which know the email. */
  spy?: boolean
  /** MAGI-2, and the PS2 game look that needs it. Set by the chat route. */
  magi?: boolean
}

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '')
const first = (v: unknown): string | null => (Array.isArray(v) && typeof v[0] === 'string' ? v[0] : null)

export async function loadWorkspace(supabase: SupabaseClient, userId: string): Promise<Workspace> {
  // Each read is optional: a missing table or column just leaves that part empty.
  const safe = async <T>(p: PromiseLike<{ data: T | null }>): Promise<T | null> => {
    try { return (await p).data } catch { return null }
  }
  const [brand, products, creators, scenes, ads, credits] = await Promise.all([
    loadBrandContext(supabase, userId).catch(() => null),
    safe(supabase.from('user_studio_products').select('id, name, description, photo_urls, product_type')
      .eq('user_id', userId).order('last_used_at', { ascending: false, nullsFirst: false }).limit(24)),
    safe(supabase.from('user_influencers').select('id, name, handle, niche, personality, portrait_url, is_seed')
      .eq('user_id', userId).order('last_used_at', { ascending: false, nullsFirst: false }).limit(24)),
    safe(supabase.from('user_scenes').select('id, name, category, description, hero_image_url')
      .eq('user_id', userId).order('last_used_at', { ascending: false, nullsFirst: false }).limit(12)),
    safe(supabase.from('ugc_content').select('id, status, created_at, metadata, storage_url')
      .eq('user_id', userId).eq('content_type', 'video').order('created_at', { ascending: false }).limit(8)),
    safe(supabase.from('user_credits').select('balance, pack_credits, used_free_influencer').eq('user_id', userId).maybeSingle()),
  ])

  type Row = Record<string, unknown>
  const creatorRows = (creators as Row[] | null) ?? []
  const nonSeed = creatorRows.filter(c => !c.is_seed && c.handle !== '@sloanemerc').length
  const cr = credits as Row | null

  return {
    brand,
    products: ((products as Row[] | null) ?? []).map(p => ({
      id: String(p.id), name: clip(p.name, 80) || 'Product', description: clip(p.description, 220),
      photo: first(p.photo_urls), type: (p.product_type as string) || null,
    })),
    creators: creatorRows.map(c => ({
      id: String(c.id), name: clip(c.name, 60) || 'Creator', handle: (c.handle as string) || null,
      niche: clip(c.niche, 80) || null, personality: clip(c.personality, 200) || null,
      portrait: (c.portrait_url as string) || null, seed: !!c.is_seed,
    })),
    scenes: ((scenes as Row[] | null) ?? []).map(s => ({
      id: String(s.id), name: clip(s.name, 60) || 'Scene', category: (s.category as string) || null,
      description: clip(s.description, 200) || null, image: (s.hero_image_url as string) || null,
    })),
    ads: ((ads as Row[] | null) ?? []).map(a => {
      const m = (a.metadata ?? {}) as Row
      const videoUrl = videoUrlOf(a.storage_url) ?? null
      return {
        id: String(a.id), product: clip(m.productName, 80) || 'Untitled', status: String(a.status ?? ''),
        at: String(a.created_at ?? ''), engine: (m.engine as string) || null,
        duration: typeof m.duration === 'number' ? m.duration : null,
        script: clip(m.script, 260) || null, frame: (m.selectedFrameUrl as string) || null, videoUrl,
      }
    }),
    credits: cr ? (Number(cr.balance) || 0) + (Number(cr.pack_credits) || 0) : null,
    freeCreator: nonSeed === 0 && !cr?.used_free_influencer,
  }
}

// "failed" alone read like the ad had flopped: Sicnorp blamed its hook. These
// are render states; we have no results for how an ad performed.
const AD_STATUS: Record<string, string> = {
  completed: 'made (no performance data)', ready: 'made (no performance data)', generating: 'still rendering',
  failed: 'never made: the render hit a technical error, which says nothing about the idea or the hook',
}

/** The account, written for Sicnorp's system prompt. Ids are for tool calls only. */
export function formatWorkspace(ws: Workspace): string {
  const out: string[] = ['THE ACCOUNT YOU ARE WORKING ON (live data; never read ids out loud):']
  const b = ws.brand
  if (b && Object.values(b).some(Boolean)) {
    const f = (k: string, v?: string) => (v ? `  ${k}: ${v.slice(0, 300)}` : '')
    out.push('Brand profile:', ...[
      f('name', b.companyName), f('what it sells', b.description), f('type', b.productType),
      f('unique value', b.uniqueValueProp), f('audience', b.targetAudience),
      f('pain points', b.customerPainPoints), f('tone', b.toneOfVoice),
    ].filter(Boolean))
  } else out.push('Brand profile: EMPTY. Offer to fill it in (update_brand) once you learn the audience and tone.')

  out.push(ws.products.length
    ? `Saved products (${ws.products.length}):\n${ws.products.map(p => `  - ${p.name} [productId ${p.id}]${p.photo ? ' (has photo)' : ''}${p.description ? `: ${p.description}` : ''}`).join('\n')}`
    : 'Saved products: none.')

  const own = ws.creators.filter(c => !c.seed)
  out.push(ws.creators.length
    ? `AI creators (${ws.creators.length}${own.length !== ws.creators.length ? `, ${ws.creators.length - own.length} sample` : ''}):\n${ws.creators.map(c => `  - ${c.name}${c.seed ? ' (sample)' : ''} [creatorId ${c.id}]${c.niche ? `, posts about ${c.niche}` : ''}${c.personality ? `. ${c.personality}` : ''}`).join('\n')}`
    : 'AI creators: none yet.')
  out.push(`Next AI creator: ${ws.freeCreator ? 'FREE (their first one)' : 'paid'}.`)

  out.push(ws.scenes.length
    ? `Saved scenes:\n${ws.scenes.map(s => `  - ${s.name} [sceneId ${s.id}]${s.description ? `: ${s.description}` : ''}`).join('\n')}`
    : 'Saved scenes: none.')

  out.push(ws.ads.length
    ? `Latest video ads (newest first):\n${ws.ads.map(a => `  - ${a.at.slice(0, 10)} ${a.product}, ${AD_STATUS[a.status] ?? a.status}${a.duration ? `, ${a.duration}s` : ''}${a.script ? `. Script: "${a.script}"` : ''}`).join('\n')}`
    : 'Video ads made so far: none. This may be their first.')

  if (ws.credits !== null) out.push(`Credits left: ${ws.credits}.`)
  return out.join('\n')
}
