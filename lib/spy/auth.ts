// Spy is admin-only while it's being tested (it spends Apify + Claude money).
import type { NextRequest } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { isAdminEmail } from '@/lib/pov-access'

export async function spyAuth(request: NextRequest): Promise<
  { ok: true; db: SupabaseClient; userId: string } | { ok: false; status: 401 | 403; error: string }
> {
  const h = request.headers.get('Authorization')
  if (!h?.startsWith('Bearer ')) return { ok: false, status: 401, error: 'Unauthorized' }
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data } = await db.auth.getUser(h.slice(7))
  if (!data.user) return { ok: false, status: 401, error: 'Unauthorized' }
  if (!isAdminEmail(data.user.email)) return { ok: false, status: 403, error: 'Trending is in testing' }
  return { ok: true, db, userId: data.user.id }
}
