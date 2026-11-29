import { getStitchStatus } from '@/lib/shotstack'
import { NextRequest, NextResponse } from 'next/server'

// Status of a Shotstack render, still used by the admin Vox tool. Ordinary
// clips are joined in the browser (lib/video-montage.ts).
export async function GET(request: NextRequest) {
  const renderId = request.nextUrl.searchParams.get('renderId')
  if (!renderId) {
    return NextResponse.json({ error: 'Missing renderId' }, { status: 400 })
  }

  try {
    const result = await getStitchStatus(renderId)
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Status check failed' },
      { status: 500 },
    )
  }
}
