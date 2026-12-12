import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Which Google service and model a premium image ends up on.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SA = JSON.stringify({ client_email: 'a@b.c', project_id: 'proj', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) })
const image = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: 'aGk=', mimeType: 'image/png' } }] } }] }))
const fail = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status })

describe('premium image model', () => {
  const saved = { ...process.env }
  let calls: string[]
  let answer: (service: 'vertex' | 'gemini', model: string) => Response

  beforeEach(() => {
    vi.resetModules()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    process.env.GOOGLE_VERTEX_SA_JSON = SA
    process.env.GOOGLE_GENAI_API_KEY = 'k'
    delete process.env.NANO_BANANA_3
    calls = []
    vi.stubGlobal('fetch', async (input: string) => {
      const url = String(input)
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }))
      const service = url.includes('aiplatform') ? 'vertex' as const : 'gemini' as const
      const model = url.match(/models\/([^:]+):/)![1]
      calls.push(`${service}:${model}`)
      return answer(service, model)
    })
  })
  afterEach(() => { process.env = { ...saved }; vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const make = async () => (await import('@/lib/nanobanana')).generateNanoBananaImage('a mug')

  it('uses Nano Banana 3 on Vertex when it is there', async () => {
    answer = image
    expect((await make()).modelUsed).toBe('gemini-nano-banana-3')
    expect(calls).toEqual(['vertex:gemini-nano-banana-3'])
  })
  it('stays on Nano Banana 3 through the Gemini API when Vertex lacks it', async () => {
    answer = service => service === 'vertex' ? fail(404, 'Publisher model not found') : image()
    expect((await make()).modelUsed).toBe('gemini-nano-banana-3')
    expect(calls).toEqual(['vertex:gemini-nano-banana-3', 'gemini:gemini-nano-banana-3'])
  })
  it('stays on Nano Banana 3 through the Gemini API when Vertex has no billing', async () => {
    answer = service => service === 'vertex' ? fail(403, 'This API method requires billing to be enabled.') : image()
    expect((await make()).modelUsed).toBe('gemini-nano-banana-3')
  })
  it('uses Pro only when both services refuse Nano Banana 3', async () => {
    answer = (_s, model) => model === 'gemini-nano-banana-3' ? fail(404, 'model not found') : image()
    expect((await make()).modelUsed).toBe('gemini-3-pro-image')
  })
  it('reports a billing error when there is no second key', async () => {
    delete process.env.GOOGLE_GENAI_API_KEY
    answer = () => fail(403, 'This API method requires billing to be enabled.')
    await expect(make()).rejects.toThrow(/billing/)
  })
})
