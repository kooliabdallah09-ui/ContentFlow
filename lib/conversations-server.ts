import type { NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Helpers for /api/conversations (saved Sicnorp chats).

export function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
}

export async function userIdFrom(request: NextRequest): Promise<string | null> {
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return null
  const { data } = await admin().auth.getUser(auth.slice(7))
  return data.user?.id ?? null
}

// Migration 025 not applied yet: the client then keeps chats in the browser.
export function isMissingTable(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  if (err.code === '42P01' || err.code === 'PGRST205') return true
  const m = err.message ?? ''
  return /user_conversations/.test(m) && /exist|schema cache/i.test(m)
}

export const MAX_CHAT_BYTES = 400_000
