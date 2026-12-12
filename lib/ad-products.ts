// The other products in an ad or a photo. The client sends ids, not pictures:
// four photos in one request would pass the 4.5 MB limit on a request body.
//
// Server-only: uses the service-role client, always scoped to one user id.

import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_PRODUCTS } from '@/lib/sicnorp'

export interface AdProduct { name: string; base64: string; mimeType: string }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Saved products with their first photo, in the order asked. Throws when one can't be shown. */
export async function loadAdProducts(supabase: SupabaseClient, userId: string, ids: unknown, max = MAX_PRODUCTS - 1): Promise<AdProduct[]> {
  const wanted = [...new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : [])].slice(0, max)
  if (!wanted.length) return []
  const { data, error } = await supabase.from('user_studio_products').select('id, name, photo_urls').eq('user_id', userId).in('id', wanted)
  if (error) throw new Error(`Your products could not be loaded: ${error.message}`)
  return Promise.all(wanted.map(async id => {
    const row = data?.find(p => String(p.id) === id)
    if (!row) throw new Error('One of the products was deleted. Pick your products again.')
    const name = String(row.name ?? '').trim().slice(0, 80) || 'Product'
    const url = Array.isArray(row.photo_urls) ? row.photo_urls.find((u: unknown) => typeof u === 'string' && u.startsWith('http')) : undefined
    const res = url ? await fetch(url).catch(() => null) : null
    if (!res?.ok) throw new Error(`The photo of "${name}" could not be loaded. Check it in Products, or leave it out.`)
    const buf = await sharp(Buffer.from(await res.arrayBuffer())).rotate()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer()
    return { name, base64: buf.toString('base64'), mimeType: 'image/jpeg' }
  }))
}
