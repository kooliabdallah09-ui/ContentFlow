import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { BRAND_FIELDS, type BrandField } from '@/lib/sicnorp'

// Sicnorp's "Save to brand" card. Unlike /api/brand/save (the full form, which
// writes every column), this only changes the fields the user approved and
// leaves the rest of the profile alone.
export async function POST(request: NextRequest) {
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data: userData } = await supabase.auth.getUser(auth.slice(7))
  const user = userData.user
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { fields?: Record<string, unknown> }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }) }
  const patch: Partial<Record<BrandField, string>> = {}
  for (const k of Object.keys(BRAND_FIELDS) as BrandField[]) {
    const v = body.fields?.[k]
    if (typeof v === 'string' && v.trim()) patch[k] = v.trim().slice(0, k === 'company_name' ? 120 : 1000)
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to save' }, { status: 400 })

  // brand_profiles may reference profiles(id): make sure that row exists.
  await supabase.from('profiles').upsert({ id: user.id }, { onConflict: 'id', ignoreDuplicates: true })

  const now = new Date().toISOString()
  const { data: existing } = await supabase.from('brand_profiles').select('id').eq('user_id', user.id).maybeSingle()
  const { error } = existing
    ? await supabase.from('brand_profiles').update({ ...patch, updated_at: now }).eq('user_id', user.id)
    : await supabase.from('brand_profiles').insert({ user_id: user.id, ...patch, updated_at: now })
  if (error) return NextResponse.json({ error: 'Could not save the brand profile.' }, { status: 500 })
  return NextResponse.json({ ok: true, saved: Object.keys(patch) })
}
