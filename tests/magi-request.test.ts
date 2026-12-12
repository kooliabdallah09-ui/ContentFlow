import { it, expect } from 'vitest'
import { submitMagiJob } from '@/lib/magi'
import { voicePrompt } from '@/lib/actor-voice'
it('sends references, never a first frame, with a voice', async () => {
  process.env.SANDAI_API_KEY = 'x'; const sent: any[] = []
  globalThis.fetch = (async (_: any, o: any) => { sent.push(JSON.parse(o.body)); return new Response('{"id":"1"}') }) as any
  await submitMagiJob({ prompt: voicePrompt('p', true), durationSeconds: 15, voiceUrl: 'https://a/v.mp3', imageUrls: ['https://a/1.jpg', 'https://a/2.jpg'] })
  await submitMagiJob({ prompt: 'p', durationSeconds: 15, startImageUrl: 'https://a/1.jpg' })
  expect(sent[0].content.map((c: any) => c.role ?? c.type)).toEqual(['text', 'reference_image', 'reference_image', 'reference_audio'])
  expect(sent[1].content.map((c: any) => c.role ?? c.type)).toEqual(['text', 'first_frame'])
})
