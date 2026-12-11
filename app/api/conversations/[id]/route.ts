import { NextRequest, NextResponse } from 'next/server'
import { admin, userIdFrom, isMissingTable, MAX_CHAT_BYTES } from '@/lib/conversations-server'

// One saved Sicnorp chat: read it, save its messages / title, or delete it.

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f-]{36}$/i

export async function GET(request: NextRequest, { params }: Ctx) {
  const userId = await userIdFrom(request)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data, error } = await admin()
    .from('user_conversations')
    .select('id, title, kind, product, messages, updated_at')
    .eq('id', id).eq('user_id', userId)
    .maybeSingle()
  if (isMissingTable(error)) return NextResponse.json({ missingTable: true }, { status: 404 })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ conversation: data })
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const userId = await userIdFrom(request)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const raw = await request.text()
  if (raw.length > MAX_CHAT_BYTES) return NextResponse.json({ error: 'Chat too large' }, { status: 413 })
  let body: { title?: unknown; product?: unknown; kind?: unknown; messages?: unknown }
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Bad JSON' }, { status: 400 }) }
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0, 80)
  if (typeof body.product === 'string') patch.product = body.product.slice(0, 120)
  if (typeof body.kind === 'string') patch.kind = body.kind.slice(0, 12)
  if (Array.isArray(body.messages)) patch.messages = body.messages
  const { error } = await admin().from('user_conversations').update(patch).eq('id', id).eq('user_id', userId)
  if (isMissingTable(error)) return NextResponse.json({ missingTable: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const userId = await userIdFrom(request)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await admin().from('user_conversations').delete().eq('id', id).eq('user_id', userId)
  if (error && !isMissingTable(error)) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
