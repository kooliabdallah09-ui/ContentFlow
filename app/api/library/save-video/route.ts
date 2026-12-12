import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { videoUrlOf } from '@/lib/video-url'

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const token = authHeader.slice(7)

  try {
    const body = await request.json()
    const { videoUrl, source, title, creditCost, metadata } = body

    // A plain link only: storage_url can also hold a whole ad record.
    if (typeof videoUrl !== 'string' || !/^https:\/\/\S{1,2000}$/.test(videoUrl)) {
      return NextResponse.json({ error: 'videoUrl is required' }, { status: 400 })
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )

    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    if (userError || !userData?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = userData.user.id

    // Some tools already have a row for this video: never list it twice.
    const { data: recent } = await supabase.from('ugc_content')
      .select('id, storage_url')
      .eq('user_id', userId).eq('content_type', 'video')
      .order('created_at', { ascending: false }).limit(50)
    const same = recent?.find(r => videoUrlOf(r.storage_url) === videoUrl)
    if (same) return NextResponse.json({ id: same.id })

    const { data, error } = await supabase
      .from('ugc_content')
      .insert({
        user_id: userId,
        content_type: 'video',
        storage_url: videoUrl,
        status: 'completed',
        credit_cost: Number.isFinite(creditCost) && creditCost > 0 ? Math.round(creditCost) : 0,
        // The table has no name column: the title lives here.
        metadata: {
          ...metadata,
          source: source ?? 'unknown',
          title: typeof title === 'string' ? title.trim().slice(0, 120) || undefined : undefined,
        },
      })
      .select('id')
      .single()

    if (error) {
      console.error('[save-video]', error)
      return NextResponse.json({ error: 'Failed to save video' }, { status: 500 })
    }

    return NextResponse.json({ id: data.id })
  } catch (err) {
    console.error('[save-video]', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
