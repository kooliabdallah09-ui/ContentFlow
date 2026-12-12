// Haiku reads what the user typed and writes the prompt the image model gets.
// If Haiku doesn't answer in time, the user's own words are used as they are.

import Anthropic from '@anthropic-ai/sdk'
import { FAST } from '@/lib/ai-models'

const SYSTEM = `You turn a short request from a small brand owner into one prompt for a photo model (Nano Banana 3).

First work out what they really want: the subject, the place, the mood, what the photo is for. They may write in any language, with typos, or just a few words. Then write the prompt in English: one paragraph, 50 to 120 words, describing the finished photo: subject and what it is doing, setting, composition and distance, light, colours, textures.

Rules:
- Everything they asked for is in the prompt, and nothing contradicts it. Their words win over your taste.
- Fill gaps with simple, believable choices. No extra people, products, props with brands, or claims they did not ask for.
- When a product photo is attached, call it "the product in the reference photo" and keep its shape, colours, print and lettering exact. Do not describe details you cannot see, and do not redesign it. When none is attached, never mention a reference photo.
- Show the product at its real size. Clothes are adult-sized and worn, or laid or hung at full size, unless they ask otherwise. A design printed on the back stays on the back, so show the back when the design matters.
- It must look like a real photo: no plastic skin, no staged stock look.
- Add no captions or signs with words unless they ask. Then give the exact words in quotes, in their language. Never write "no text" in the prompt: it would erase the lettering on the product.
- If they ask to change the attached photo, say exactly what changes and that everything else stays the same.

Reply with the prompt only.`

const WITH_PERSON = 'The person from the reference is in the photo, face visible, wearing or holding the product.'

type Ref = { base64: string; mimeType: string }

export async function writePhotoPrompt(request: string, opts: { ratio?: string; refs?: Ref[]; productName?: string; hasPerson?: boolean } = {}): Promise<string> {
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 15_000, maxRetries: 1 })
    const msg = await client.messages.create({
      ...FAST,
      max_tokens: 500,
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          ...(opts.refs ?? []).slice(0, 4).map(r => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: r.mimeType as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: r.base64 },
          })),
          {
            type: 'text',
            text: [
              opts.productName ? `Product: ${opts.productName}` : '',
              opts.refs?.length ? (opts.refs.length > 1 ? `${opts.refs.length} photos are attached. When they show different products, all of them are in the picture: name each one.` : 'A product photo is attached.') : 'No photo is attached.',
              opts.ratio ? `Shape: ${opts.ratio}` : '',
              `Their request:\n<request>\n${request.slice(0, 3000)}\n</request>`,
              opts.hasPerson ? 'REQUIRED, over their request: one person they chose is in this photo, with the face visible. If the request shows nobody (a flat lay, a product alone), change the shot so the person wears or holds the product in that same place, light and mood. With several products, they wear or hold one and the others are beside them. Write "the person": never describe or guess their face, hair, body, age or gender.' : '',
            ].filter(Boolean).join('\n'),
          },
        ],
      }],
    })
    const out = msg.content.map(b => (b.type === 'text' ? b.text : '')).join('').trim()
    // Cut off or empty: the user's words are safer than half a prompt.
    const prompt = msg.stop_reason === 'end_turn' && out.length > 30 ? out : request
    return opts.hasPerson && !/\bperson\b/i.test(prompt) ? `${prompt}\n\n${WITH_PERSON}` : prompt
  } catch (err) {
    console.warn('[photo-prompt] using the request as typed:', err instanceof Error ? err.message : err)
    return opts.hasPerson ? `${request}\n\n${WITH_PERSON}` : request
  }
}
