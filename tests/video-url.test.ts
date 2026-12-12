import { describe, expect, it } from 'vitest'
import { videoUrlOf } from '@/lib/video-url'

describe('videoUrlOf', () => {
  it('keeps a plain link', () => expect(videoUrlOf('https://a.co/v.mp4')).toBe('https://a.co/v.mp4'))
  it('finds the video inside an ad record', () =>
    expect(videoUrlOf(JSON.stringify({ script: 'hi', video: { status: 'completed', videoUrl: 'https://a.co/v.mp4' } }))).toBe('https://a.co/v.mp4'))
  it('returns nothing while an ad is still rendering, or for bad data', () => {
    expect(videoUrlOf(JSON.stringify({ video: { status: 'processing' } }))).toBeUndefined()
    expect(videoUrlOf('not a link')).toBeUndefined()
    expect(videoUrlOf('null')).toBeUndefined()
    expect(videoUrlOf(null)).toBeUndefined()
    expect(videoUrlOf(JSON.stringify({ video: { videoUrl: 'javascript:alert(1)' } }))).toBeUndefined()
  })
})
