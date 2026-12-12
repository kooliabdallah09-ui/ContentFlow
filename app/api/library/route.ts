import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { videoUrlOf } from '@/lib/video-url'

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const token = authHeader.slice(7)

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )

    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    if (userError || !userData?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = userData.user.id

    // Column list intentionally excludes `name` — it was added late in dev and
    // still isn't present on every environment's schema. Selecting a non-
    // existent column throws PGRST204 and blows the whole endpoint. If you
    // need the name later, prefer to derive it from metadata.productName.
    // ?id= returns just that one (the editor asks for an ad's on-screen text).
    const id = request.nextUrl.searchParams.get('id')
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ items: [] })
    let query = supabase
      .from('ugc_content')
      .select('id, content_type, storage_url, metadata, credit_cost, status, created_at')
      .eq('user_id', userId)
      .eq('content_type', 'video')
      // In-progress and failed renders are included so a job the user walked
      // away from is visible here instead of vanishing until it finishes.
      // Note: only columns that predate migration 018 are selected above —
      // see the comment on that select about PGRST204.
      .in('status', ['completed', 'generating', 'failed'])
      .order('created_at', { ascending: false })
      .limit(100)
    if (id) query = query.eq('id', id)
    const { data: items, error } = await query

    if (error) {
      console.error('[library] Supabase query error:', error)
      // Surface the real Postgres error code so the client toast can show it.
      return NextResponse.json({ error: `Failed to fetch library: ${error.message}`, code: error.code }, { status: 500 })
    }

    // Pages expect storage_url to be the playable link, never the ad record.
    return NextResponse.json({ items: (items ?? []).map(i => ({ ...i, storage_url: videoUrlOf(i.storage_url) ?? '' })) })
  } catch (err) {
    console.error('[library]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
