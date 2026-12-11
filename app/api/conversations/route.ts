import { NextRequest, NextResponse } from 'next/server'
import { admin, userIdFrom, isMissingTable, MAX_CHAT_BYTES as MAX_BYTES } from '@/lib/conversations-server'

// Saved Sicnorp chats. GET lists the caller's recent chats (sidebar "Recent"),
// POST creates one. Scoped to the verified token's user id, never the body.
//
// If migration 025 hasn't been applied yet the table is missing; we answer
// { missingTable: true } so the client keeps chats in the browser instead.

export async function GET(request: NextRequest) {
  const userId = await userIdFrom(request)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data, error } = await admin()
    .from('user_conversations')
    .select('id, title, kind, product, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(30)
  if (isMissingTable(error)) return NextResponse.json({ missingTable: true, conversations: [] })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ conversations: data ?? [] })
}

export async function POST(request: NextRequest) {
  const userId = await userIdFrom(request)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const raw = await request.text()
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: 'Chat too large' }, { status: 413 })
  let body: { title?: unknown; kind?: unknown; product?: unknown; messages?: unknown }
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Bad JSON' }, { status: 400 }) }
  const { data, error } = await admin()
    .from('user_conversations')
    .insert({
      user_id: userId,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : 'New chat',
      kind: typeof body.kind === 'string' ? body.kind.slice(0, 12) : null,
      product: typeof body.product === 'string' ? body.product.slice(0, 120) : null,
      messages: Array.isArray(body.messages) ? body.messages : [],
    })
    .select('id')
    .single()
  if (isMissingTable(error)) return NextResponse.json({ missingTable: true })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id: data.id })
}
