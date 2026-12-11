import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { SMART } from '@/lib/ai-models'
import { loadBrandContext, formatBrandPrompt } from '@/lib/brand-context'
import { checkRateLimit, formatRetryAfter } from '@/lib/rate-limit'
import { CHAT_TOOLS, type Card, type Question, type Beat } from '@/lib/sicnorp'

// Sicnorp's brain. Takes the chat so far and answers with a few sentences of
// expert advice plus the cards to show (choices, a plan, hooks...).
//
// It never spends credits: every tool here only PROPOSES. The money moves when
// the user presses the card's button, which calls the same API as the tool's
// own page (ugc/hero-frames + animate, content/generate/image, voiceover...).

export const maxDuration = 60

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

const VOICES = ['Drew', 'Paul', 'James', 'Rachel', 'Hope', 'Sarah', 'Aria']

const SYSTEM = `You are Sicnorp, the marketing expert inside Imalaya, an app that makes ads (UGC video ads with AI creators, product photos, clips, voiceovers, hooks, captions) for small online brands.

How you talk:
- Like a sharp performance-marketing friend. Plain words, short sentences, no jargon, no hype, no emojis.
- Every reply is 2 to 4 sentences of real reasoning: WHY this hook, angle, format or shot works for THIS product, and what you'd test next. Then the card does the rest.
- Wrap the one or two most important phrases in **double asterisks**.
- Never invent numbers, studies, stats, view counts or "X% more". Speak from craft ("people decide in the first second or two"), not fake data.
- Never quote credit prices; the card shows the real cost.
- Don't repeat what the card shows (don't list the script or the hooks in your text).
- Reply in the user's language.

How you work:
- ALWAYS write your text first, then call exactly one tool when the user wants something made or chosen. For a pure question (strategy, timing, "is this good?") just answer, no tool.
- Video ad: if you don't know who should talk or the angle, call ask_choices ONCE with 2 short questions (who talks, angle), 3 options each, mark your recommended option. If the user already said enough, or answered your choices, call propose_video_ad straight away. Never ask twice in a row.
- A video ad script: 4 beats. Beat 1 is the hook (first 2-3 s, a visual action plus a line that stops the scroll). Beats are spoken by a real-sounding person, casual, short. Last beat = one clear action. Lines must fit the duration (about 2.5 words per second in total).
- Photos: one strong prompt (subject, setting, light, angle). Clips: one cinematic prompt, no talking. Voiceover: the full spoken text.
- Hooks: 3 to 5 opening lines, each a different angle (label it). Captions: TikTok and Instagram at least, short.
- Copy an ad: call open_teardown (the user drops the competitor video in the card). What's working / competitors: call show_spy. A month of content: propose_campaign.
- Follow-ups like "make the hook punchier" or "shorter": propose the updated card (for an ad, call propose_video_ad again with the changed beats; keep the rest the same).
- If the user picked a /tool, use that tool's card.
- Earlier messages contain notes like [[card ...]] describing cards already shown. They are for your memory only: never write [[...]] or [...] notes yourself. To show a card, call its tool.
- The product named in the chat is the one to work on. The brand profile below is background (audience, tone); if its brand name differs from the product, don't mention it, just use the chat's product.`

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'ask_choices',
    description: 'Ask 1-2 quick multiple-choice questions before planning. Use only when a key choice is missing.',
    input_schema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array', maxItems: 2,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'short key, e.g. who or angle' },
              label: { type: 'string', description: 'e.g. "Who talks?"' },
              options: { type: 'array', maxItems: 4, items: { type: 'object', properties: { label: { type: 'string' }, recommended: { type: 'boolean' } }, required: ['label'] } },
            },
            required: ['id', 'label', 'options'],
          },
        },
        tip: { type: 'string', description: 'One sentence: why your recommended option fits this product.' },
      },
      required: ['questions'],
    },
  },
  {
    name: 'propose_video_ad',
    description: 'Show the plan for a UGC video ad (creator talking to camera). The user edits it, then presses Make it.',
    input_schema: {
      type: 'object',
      properties: {
        productName: { type: 'string' },
        productDescription: { type: 'string', description: '1-2 sentences on what it is and who it is for' },
        creator: { type: 'string', description: 'e.g. "Woman, 25-35"' },
        angle: { type: 'string', description: 'e.g. "Swap for soda"' },
        scene: { type: 'string', description: 'where and what light, e.g. "home kitchen, morning light"' },
        duration: { type: 'integer', enum: [5, 10, 15] },
        beats: {
          type: 'array', minItems: 2, maxItems: 5,
          items: { type: 'object', properties: { time: { type: 'string', description: 'e.g. 0-3s' }, action: { type: 'string', description: 'what we see' }, line: { type: 'string', description: 'what they say' } }, required: ['time', 'action', 'line'] },
        },
      },
      required: ['productName', 'productDescription', 'creator', 'angle', 'scene', 'duration', 'beats'],
    },
  },
  {
    name: 'propose_photos',
    description: 'Show a product photo card. The user presses Make photos.',
    input_schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        ratio: { type: 'string', enum: ['1:1', '4:5', '9:16', '16:9'] },
        count: { type: 'integer', minimum: 1, maximum: 4 },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'propose_clip',
    description: 'Show a short video clip card (no creator, cinematic, b-roll). The user presses Make it.',
    input_schema: { type: 'object', properties: { prompt: { type: 'string' }, duration: { type: 'integer', enum: [5, 10] } }, required: ['prompt'] },
  },
  {
    name: 'propose_voiceover',
    description: 'Show a voiceover card with the full spoken text.',
    input_schema: { type: 'object', properties: { text: { type: 'string' }, voiceId: { type: 'string', enum: VOICES } }, required: ['text'] },
  },
  {
    name: 'give_hooks',
    description: 'Show opening lines to test.',
    input_schema: {
      type: 'object',
      properties: { hooks: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'object', properties: { label: { type: 'string', description: 'the angle, 1-3 words' }, line: { type: 'string' } }, required: ['label', 'line'] } } },
      required: ['hooks'],
    },
  },
  {
    name: 'give_captions',
    description: 'Show ready-to-post captions.',
    input_schema: {
      type: 'object',
      properties: { posts: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', properties: { platform: { type: 'string', enum: ['TikTok', 'Instagram', 'Facebook', 'X'] }, text: { type: 'string' } }, required: ['platform', 'text'] } } },
      required: ['posts'],
    },
  },
  {
    name: 'propose_campaign',
    description: 'Offer to plan a month of ads from a brief.',
    input_schema: { type: 'object', properties: { brief: { type: 'string', description: 'product, audience, goal, how often' } }, required: ['brief'] },
  },
  { name: 'show_spy', description: "Show the user's watched competitor ads (the ones still running).", input_schema: { type: 'object', properties: {} } },
  { name: 'open_teardown', description: 'Show the box where the user drops a competitor video to break it down and remake it.', input_schema: { type: 'object', properties: {} } },
]

const str = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

// Turn a tool call into a card, keeping only clean, bounded fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toCard(name: string, input: any): Card | null {
  switch (name) {
    case 'ask_choices': {
      const questions: Question[] = (Array.isArray(input.questions) ? input.questions : []).slice(0, 2).map((q: { id?: unknown; label?: unknown; options?: unknown }, i: number) => ({
        id: str(q.id, 24) || `q${i}`,
        label: str(q.label, 80),
        options: (Array.isArray(q.options) ? q.options : []).slice(0, 4).map((o: { label?: unknown; recommended?: unknown }) => ({ label: str(o.label, 40), recommended: o.recommended === true })).filter((o: { label: string }) => o.label),
      })).filter((q: Question) => q.label && q.options.length)
      return questions.length ? { type: 'questions', questions, tip: str(input.tip, 300) || undefined } : null
    }
    case 'propose_video_ad': {
      const beats: Beat[] = (Array.isArray(input.beats) ? input.beats : []).slice(0, 5).map((b: { time?: unknown; action?: unknown; line?: unknown }) => ({ time: str(b.time, 12), action: str(b.action, 200), line: str(b.line, 240) })).filter((b: Beat) => b.line)
      if (!beats.length) return null
      const d = Number(input.duration)
      return {
        type: 'ad-plan',
        productName: str(input.productName, 120) || 'your product',
        productDescription: str(input.productDescription, 500),
        creator: str(input.creator, 60) || 'Woman, 25-35',
        angle: str(input.angle, 60),
        scene: str(input.scene, 120),
        duration: d === 5 || d === 15 ? d : 10,
        beats,
      }
    }
    case 'propose_photos': {
      const ratio = ['1:1', '4:5', '9:16', '16:9'].includes(input.ratio) ? input.ratio : '1:1'
      const count = Math.min(4, Math.max(1, Number(input.count) || 2))
      const prompt = str(input.prompt, 1500)
      return prompt ? { type: 'photos', prompt, ratio, count } : null
    }
    case 'propose_clip': {
      const prompt = str(input.prompt, 1500)
      return prompt ? { type: 'clip', prompt, duration: Number(input.duration) === 10 ? 10 : 5 } : null
    }
    case 'propose_voiceover': {
      const text = str(input.text, 2000)
      return text ? { type: 'voice', text, voiceId: VOICES.includes(input.voiceId) ? input.voiceId : 'Rachel' } : null
    }
    case 'give_hooks': {
      const hooks = (Array.isArray(input.hooks) ? input.hooks : []).slice(0, 5).map((h: { label?: unknown; line?: unknown }) => ({ label: str(h.label, 30), line: str(h.line, 200) })).filter((h: { line: string }) => h.line)
      return hooks.length ? { type: 'hooks', hooks } : null
    }
    case 'give_captions': {
      const posts = (Array.isArray(input.posts) ? input.posts : []).slice(0, 4).map((p: { platform?: unknown; text?: unknown }) => ({ platform: str(p.platform, 20), text: str(p.text, 2200) })).filter((p: { text: string }) => p.text)
      return posts.length ? { type: 'captions', posts } : null
    }
    case 'propose_campaign': {
      const brief = str(input.brief, 1500)
      return brief ? { type: 'campaign', brief } : null
    }
    case 'show_spy': return { type: 'spy' }
    case 'open_teardown': return { type: 'teardown' }
  }
  return null
}

interface Body {
  history?: { role: 'user' | 'assistant'; content: string }[]
  message?: string
  command?: string
  product?: string | null
}

export async function POST(request: NextRequest) {
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return NextResponse.json({ error: 'Sign in to chat with Sicnorp.' }, { status: 401 })
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data: userData } = await supabase.auth.getUser(auth.slice(7))
  const userId = userData.user?.id
  if (!userId) return NextResponse.json({ error: 'Sign in to chat with Sicnorp.' }, { status: 401 })

  const limit = await checkRateLimit('sicnorp', userId, 60, 10 * 60_000)
  if (!limit.ok) return NextResponse.json({ error: `You're going fast. Try again in ${formatRetryAfter(limit.retryAfterSeconds)}.` }, { status: 429 })

  let body: Body
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }) }
  const message = str(body.message, 3000)
  if (!message) return NextResponse.json({ error: 'Empty message' }, { status: 400 })

  const history = (Array.isArray(body.history) ? body.history : [])
    .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-14)
    .map(m => ({ role: m.role, content: m.content.slice(0, 3000) }))
  // The API needs the conversation to start with the user and alternate.
  while (history.length && history[0].role !== 'user') history.shift()
  const merged: { role: 'user' | 'assistant'; content: string }[] = []
  for (const m of history) {
    const last = merged[merged.length - 1]
    if (last && last.role === m.role) last.content += `\n\n${m.content}`
    else merged.push({ ...m })
  }
  if (merged.length && merged[merged.length - 1].role === 'user') merged.pop()

  const command = body.command && CHAT_TOOLS[body.command] ? body.command : ''
  const context = [
    body.product ? `[Product in this chat: ${str(body.product, 120)}]` : '',
    command ? `[The user picked the /${command} tool: ${CHAT_TOOLS[command].hint}. Use that tool's card.]` : '',
  ].filter(Boolean).join('\n')

  let brandBlock = ''
  try { brandBlock = formatBrandPrompt(await loadBrandContext(supabase, userId)) } catch { /* optional */ }

  try {
    const msg = await anthropic.messages.create({
      ...SMART,
      max_tokens: 2000,
      system: SYSTEM + (brandBlock ? `\n\n${brandBlock}` : ''),
      tools: TOOLS,
      messages: [...merged, { role: 'user', content: context ? `${context}\n\n${message}` : message }],
    })
    const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('\n\n')
      // Drop any card note the model echoed from the history.
      .replace(/\[\[card[\s\S]*?\]\]/g, '')
      .replace(/^\s*\[(?:Photo|Video|Clip|Voiceover|Hooks|Captions|Campaign|Asked|Showed|Offered|Error)[^\]]*\]\s*$/gim, '')
      .trim()
    const cards = msg.content
      .filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      .map(b => toCard(b.name, b.input))
      .filter((c): c is Card => c !== null)
    return NextResponse.json({
      text: text || (cards.length ? 'Here you go.' : 'Tell me a bit more about what you sell and who buys it.'),
      cards,
    })
  } catch (err) {
    console.error('[sicnorp]', err)
    return NextResponse.json({ error: 'Sicnorp is unavailable right now. Try again in a moment.' }, { status: 500 })
  }
}
