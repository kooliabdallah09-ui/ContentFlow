import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { loadWorkspace } from '@/lib/sicnorp-workspace'
import { CHAT_FREE_PER_DAY, type ChatUsage } from '@/lib/sicnorp'
import { isAdminEmail } from '@/lib/pov-access'

// The account as the chat page sees it: drives the personal suggestions on the
// hello screen and the creator / scene pickers on Sicnorp's cards.
export async function GET(request: NextRequest) {
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data } = await supabase.auth.getUser(auth.slice(7))
  if (!data.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = data.user.id
  const day = new Date().toISOString().slice(0, 10)
  const [ws, { data: cred }, { data: use }] = await Promise.all([
    loadWorkspace(supabase, userId),
    supabase.from('user_credits').select('plan').eq('user_id', userId).maybeSingle(),
    supabase.from('chat_usage').select('messages').eq('user_id', userId).eq('day', day).maybeSingle(),
  ])
  const usage: ChatUsage = { used: use?.messages ?? 0, free: CHAT_FREE_PER_DAY[cred?.plan ?? 'free'] ?? CHAT_FREE_PER_DAY.free, charged: 0 }
  return NextResponse.json({ ...ws, spy: isAdminEmail(data.user.email), usage })
}
