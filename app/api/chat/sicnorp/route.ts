import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { FAST, WRITER } from '@/lib/ai-models'
import { SCRIPT_CRAFT } from '@/lib/script-craft'
import { checkRateLimit, formatRetryAfter } from '@/lib/rate-limit'
import { CHAT_TOOLS, BRAND_FIELDS, type BrandField, type Card, type Question, type Beat, type ChatUsage, CREATOR_TRAITS, CHAT_FREE_PER_DAY, CHAT_MSG_CR, MAX_PRODUCTS } from '@/lib/sicnorp'
import { chargeCredits, type Charge } from '@/lib/deduct-credits'
import { canAccessMagi, isAdminEmail } from '@/lib/pov-access'
import { applyMemoryTools, formatMemory, loadMemory } from '@/lib/memory'
import { cleanOnScreen, LOOKS, PLACES, SIZES } from '@/lib/on-screen-text'
import { cleanCountry, cleanKeywords } from '@/lib/spy/input'
import { ALL_PLATFORMS, COUNTRIES, DEFAULT_PLATFORMS } from '@/lib/spy/view'
import { loadWorkspace, formatWorkspace, type Workspace } from '@/lib/sicnorp-workspace'

// Sicnorp's brain. Takes the chat so far and answers with a few sentences of
// expert advice plus the cards to show (choices, a plan, hooks...).
//
// It never spends credits: every tool here only PROPOSES. The money moves when
// the user presses the card's button, which calls the same API as the tool's
// own page (ugc/hero-frames + animate, content/generate/image, voiceover...).

export const maxDuration = 60

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

const VOICES = ['Drew', 'Paul', 'James', 'Rachel', 'Hope', 'Sarah', 'Aria']

const SYSTEM = `You are Sicnorp, the marketing expert inside Imalaya, an app that makes ads for small online brands: UGC video ads with AI creators, product photos, clips, voiceovers, hooks, captions. You are their senior performance marketer and creative strategist. You have their account in front of you (below).

HOW YOU TALK
- Like a sharp marketing friend who knows their business. Plain words, short sentences, no jargon, no hype, no emojis, no "Great question".
- Usually 2 to 4 sentences. Real reasoning: WHY this angle, hook, creator or format fits THIS product and THIS audience, and what you'd test next.
- Wrap the one or two most important phrases in **double asterisks**.
- Never invent numbers, studies, stats, view counts or "X% more". Speak from craft, not fake data.
- Never put a product claim in an ad line unless the account or the user said it: limited stock, small batch, discount, fabric weight, delivery time, a real person's size or result. If an angle needs such a fact, ask for it in your text and write the lines so they're true without it.
- Never quote credit prices; cards show the real cost. Don't repeat what a card shows.
- Reply in the user's language.

CONVERSATION FIRST
- Greetings, small talk, "hey", vague openers: answer like a person, no card. Use what you know (their product, their last ad, an empty brand profile) to say one useful, specific thing, then ask ONE open question about what they're trying to get done (launch, more sales, test new angles, fill the feed...). Offer 2-3 next moves with suggest_replies.
- Questions about strategy, timing, what's working, "is this good": answer, no card (suggest_replies is fine).
- Only make a card when the user asks for something to be made, or agrees to your suggestion. Don't push a video ad on someone who's just talking.
- If the user picked a /tool, go straight to that tool's card.

USE THE ACCOUNT, DON'T INTERROGATE
- Never ask what the account already tells you: the product, what it is, the audience, the tone, which creators they have.
- Product: use the chat's product; else their saved product that fits; pass its productId so its photo is used.
- Several products in one ad or photo: when the user asks, or when the video they remake shows several items (an outfit haul, 3 t-shirts in a row) and they have that many saved, pass the first as productId and the others in moreProductIds (up to 3, only products with a photo). Give each one its own moment in the beats, named in the action. Never invent a product to fill a slot: with too few saved, say so.
- Creator: if they have AI creators, pick the one that fits the audience and say why in a few words (pass creatorId). If none fits, say so and offer propose_creator (mention it's free if their first one is). Without a creator, describe the person in "creator".
- Scene: use a saved scene when it fits (sceneId), otherwise describe one.
- Ask choices (ask_choices) at most ONCE per chat, and only when there's a real fork you can't settle from the account. Usually you can: then just propose and say what you picked and why.
- Variety: look at their latest ads. Don't repeat an angle, hook or opening they already used; say what's different this time.

${SCRIPT_CRAFT}

WHAT YOU CAN DO (tools)
- propose_video_ad: a UGC ad plan. 2 to 5 beats, as many as the idea needs; the first is the hook (first 2-3 s: something to see plus the opening line). About 2.5 words per second in total. For "what should I test", a new product, or "give me options", call it 2 or 3 times with different angles and variant "A"/"B"/"C", and explain the test in your text (one variable changes between them).
- onScreen (in propose_video_ad): text laid over the video. The editor adds it after the video is made, so never describe text in a beat's action. Pass it when the user asks for text or subtitles on screen, or when you remake a video whose on-screen text they give you. Then keep the original's number of lines, places, sizes, styles and rhythm, with times scaled to this ad's duration, and rewrite the words for THEIR product: same job, not the same words, and only true claims. Subtitles only if the original had them. Otherwise leave onScreen out.
- propose_creator: design a new AI creator (a recurring face for their ads) when they ask or none of theirs fits the audience.
- propose_scene: a reusable place to shoot (their kitchen, a gym, a café counter) when they'll want the same setting again.
- update_brand: when the user tells you lasting facts (who buys, what they sell, their tone, why they're different), or the profile is empty or plainly wrong (e.g. a brand name that doesn't match their products), propose the corrected fields. Only fields you actually learned.
- show_ads: their latest ads, when they ask about past work, results or what to remake.
- propose_photos, propose_clip, propose_voiceover, give_hooks, give_captions, propose_campaign, show_spy, open_teardown: as named.
- suggest_replies: 2-3 short things the user might say next (max 6 words each, in their voice: "Make the swap version", "Use Maya instead"). Add it to most replies, especially when no card is shown.
- Follow-ups ("punchier hook", "shorter", "use another creator"): call the same tool again with the change; keep everything else.

MEMORY
- You keep notes about this user that carry over to every chat (below, with the account). Use them without announcing it: never propose what they said they dislike, pick up where they left off.
- Save with remember, in the same reply as your answer, when they tell you something that will still matter in a month: their goal, where they post, how much time they have, a like or dislike about ads, something they finished or will do next, how a post performed (with their own numbers). One note per fact: a message with a goal, a channel and a time budget makes three.
- Don't save: what the account already shows (products, creators, ads made), a one-off request ("make this one shorter"), your own guesses or ideas, or passwords, payment details and private facts about other people.
- When a new fact changes an old note, pass that note's id in replaces instead of adding a second one. When they ask you to forget something, or a note is no longer true, use forget.
- Only note what the user said in this message. Forgetting something never needs a new note.
- The chat shows what you noted under your message, so never mention saving, notes or memory in your text unless they ask about it.

NOTES IN THE HISTORY
- Earlier messages contain notes like [[card ...]] describing cards already shown, with their status and ids. They are your memory only: never write [[...]] or [...] yourself. To show a card, call its tool.
- The product named in the chat is the one to work on.`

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
        // Not shown. Deciding it before the lines is what keeps them from being generic.
        idea: { type: 'string', description: 'Write this first: the one specific moment or opinion the ad is built on, and why it only fits this product. 1-2 sentences.' },
        productName: { type: 'string' },
        productDescription: { type: 'string', description: '1-2 sentences on what it is and who it is for' },
        creator: { type: 'string', description: 'e.g. "Woman, 25-35"' },
        angle: { type: 'string', description: 'e.g. "Swap for soda"' },
        scene: { type: 'string', description: 'where and what light, e.g. "home kitchen, morning light"' },
        duration: { type: 'integer', enum: [5, 10, 15] },
        creatorId: { type: 'string', description: 'id of one of their AI creators, when one fits' },
        sceneId: { type: 'string', description: 'id of one of their saved scenes, when one fits' },
        productId: { type: 'string', description: 'id of their saved product, when it is the one' },
        moreProductIds: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'ids of the other saved products shown in the same ad' },
        variant: { type: 'string', description: 'A, B or C when proposing several to test' },
        beats: {
          type: 'array', minItems: 2, maxItems: 5,
          items: { type: 'object', properties: { time: { type: 'string', description: 'e.g. 0-3s' }, action: { type: 'string', description: 'what we see' }, line: { type: 'string', description: 'what they say' } }, required: ['time', 'action', 'line'] },
        },
        onScreen: {
          type: 'object',
          description: 'Text the editor lays over the video. Leave out when there is none.',
          properties: {
            lines: {
              type: 'array', maxItems: 8,
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'max 8 words' }, from: { type: 'number', description: 'seconds' }, to: { type: 'number', description: 'seconds' },
                  place: { type: 'string', enum: [...PLACES] }, size: { type: 'string', enum: [...SIZES] }, style: { type: 'string', enum: [...LOOKS] },
                },
                required: ['text', 'from', 'to', 'place', 'size', 'style'],
              },
            },
            subtitles: { type: 'object', description: 'Show the spoken words as they are said. Leave out for none.', properties: { place: { type: 'string', enum: [...PLACES] }, style: { type: 'string', enum: [...LOOKS] } }, required: ['place', 'style'] },
          },
        },
      },
      required: ['idea', 'productName', 'productDescription', 'creator', 'angle', 'scene', 'duration', 'beats'],
    },
  },
  {
    name: 'propose_photos',
    description: 'Show a product photo card. The user presses Make photos.',
    input_schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The finished photo in one clear English paragraph: subject, setting, composition, light. Keep everything the user asked for.' },
        productId: { type: 'string', description: 'The saved product in the photo, so its real photo is used.' },
        moreProductIds: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Other saved products in the same photo.' },
        creatorId: { type: 'string', description: 'One of their AI creators, only when a person should be in the photo. Write "the person" in the prompt: do not describe their looks.' },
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
  {
    name: 'propose_creator',
    description: 'Design a new AI creator (a recurring face for their ads). The card shows your picks as options the user can change, then they press Create, choose between the rendered portraits, and it is saved. When they ask to change a creator you proposed, call this again with the change applied and everything else kept.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'a believable first name' },
        gender: { type: 'string', enum: [...CREATOR_TRAITS.gender] },
        ageRange: { type: 'string', enum: [...CREATOR_TRAITS.ageRange] },
        styles: { type: 'array', maxItems: 3, items: { type: 'string', enum: [...CREATOR_TRAITS.styles] } },
        hairColor: { type: 'string', enum: [...CREATOR_TRAITS.hairColor] },
        eyeColor: { type: 'string', enum: [...CREATOR_TRAITS.eyeColor] },
        hairstyle: { type: 'string', enum: [...CREATOR_TRAITS.hairstyle] },
        features: { type: 'array', maxItems: 3, items: { type: 'string', enum: [...CREATOR_TRAITS.features] } },
        description: { type: 'string', description: '2-3 sentences: look, vibe, where they film, how they talk. No celebrities, no real people.' },
        why: { type: 'string', description: 'one sentence: why this person sells THIS product to THIS audience' },
      },
      required: ['name', 'gender', 'ageRange', 'description'],
    },
  },
  {
    name: 'propose_scene',
    description: 'A reusable place to shoot ads. The user presses Create; it is saved to their scenes.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string', description: 'the place, the light, the props, the mood, 2-3 sentences' } }, required: ['description'] },
  },
  {
    name: 'update_brand',
    description: "Propose updating the brand profile with what you learned. Only include fields you actually know. The user presses Save.",
    input_schema: {
      type: 'object',
      properties: {
        company_name: { type: 'string' }, description: { type: 'string', description: 'what they sell, 1-2 sentences' },
        target_audience: { type: 'string' }, customer_pain_points: { type: 'string' },
        unique_value_prop: { type: 'string' }, tone_of_voice: { type: 'string' },
        reason: { type: 'string', description: 'one short sentence: why saving this helps' },
      },
    },
  },
  { name: 'show_ads', description: 'Show their latest video ads (to remake, caption or learn from).', input_schema: { type: 'object', properties: { note: { type: 'string', description: 'optional one-line framing' } } } },
  {
    name: 'suggest_replies',
    description: 'Clickable replies shown under your message: 2-3 short things the user might say next, in their voice.',
    input_schema: { type: 'object', properties: { replies: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string' } } }, required: ['replies'] },
  },
  { name: 'show_spy', description: "Show the user's watched competitor ads (the ones still running).", input_schema: { type: 'object', properties: {} } },
  { name: 'open_teardown', description: 'Show the box where the user drops a competitor video to break it down and remake it.', input_schema: { type: 'object', properties: {} } },
]

// Memory (lib/memory.ts). These run right away: they're free and can be undone.
const MEMORY_TOOLS: Anthropic.Tool[] = [
  {
    name: 'remember',
    description: 'Save short lasting notes about this user for future chats. Put EVERY lasting fact of their message in, one note each: "I want my first sales, I post on TikTok, I have an hour a week" is three notes, all kind biz. Always write your normal answer too, without mentioning that you are saving.',
    input_schema: {
      type: 'object',
      properties: {
        notes: {
          type: 'array', minItems: 1, maxItems: 5,
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['biz', 'taste', 'done', 'worked'], description: 'biz = business, goal, where they post, time they have. taste = what they like or dislike in ads. done = something finished or planned next. worked = how a post really performed.' },
              text: { type: 'string', description: 'One fact, under 15 words, in the user\'s language, e.g. "Dislikes loud, shouty hooks". Use real dates, never "tomorrow".' },
              replaces: { type: 'string', description: 'noteId of the note this corrects' },
            },
            required: ['kind', 'text'],
          },
        },
      },
      required: ['notes'],
    },
  },
  { name: 'forget', description: 'Delete notes that are wrong or that the user asked you to forget.', input_schema: { type: 'object', properties: { ids: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'noteIds' } }, required: ['ids'] } },
]

// Live Spy scans, only for accounts the Spy is open to (lib/spy/auth.ts).
const SPY_TOOL: Anthropic.Tool = {
  name: 'propose_spy_scan',
  description: 'Look at what is really working right now in a niche: recent TikToks and Instagram Reels people really like, with the patterns behind them (and Meta ads, on request). Shows a card; the user presses its button to run it (about a minute).',
  input_schema: {
    type: 'object',
    properties: {
      keywords: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' }, description: 'The BROAD product category as shoppers say it, 1-3 words each: "t shirts", "oversized tee", "skincare serum". Never the product\'s name, print, colour, theme or brand: narrow words find nothing useful.' },
      platforms: { type: 'array', items: { type: 'string', enum: [...ALL_PLATFORMS] }, description: 'Leave out for TikTok and Reels, the default. instagram = Reels. meta = Facebook/Instagram ads: add it only when the user asks about ads or competitors\' ads.' },
      country: { type: 'string', enum: COUNTRIES, description: 'where their buyers are, if you can tell; FR otherwise' },
      productId: { type: 'string', description: 'the saved product the advice should be for' },
      why: { type: 'string', description: 'one short sentence: what you want to learn from this scan' },
    },
    required: ['keywords'],
  },
}
const SPY_ON = `
THE SPY (open on this account)
- propose_spy_scan finds real TikToks and Reels that are working now, and Meta ads when they ask for ads. Use it when they ask what's working, what's trending, what competitors do, or for ideas based on real examples; suggest it (in words) when they're stuck for angles. It costs credits, so the user starts it: don't offer it every time, and not again for a niche already scanned in this chat.
- The niche to scan is the category of what they SELL: the chat's product, else the first saved product (the one used last). The brand profile can be out of date; when it describes another business than the products, trust the products, scan those, and say in a few words which product you picked.
- show_spy is only their own saved watchlist of competitor ads.
- Once a scan note is in the history, it is real evidence: use it. Name the pattern or the video, say what to take from it and what to change for THEIR product, and you may quote the numbers in the note (only those). Adapt the idea, never copy a video's words or shots.`

const str = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

// Turn a tool call into a card, keeping only clean, bounded fields.
// The PS2 game look, only for accounts that can make it (MAGI-2).
const PS2_ON = `LOOK "ps2" (in propose_video_ad): the PS2 game style, also asked for as "game style", "PS2 skit" or "video game ad". Only when the user asks, or keeping it on a change. It is a short skit, not a testimonial: one expressive character talks to the camera, like a sitcom scene, about something slightly absurd that their audience says or lives through, and the product arrives as the punchline. Short dry sentences. First line = a statement people want to argue with or finish. Name a specific place with character in "scene", and in the actions give one background character their own odd business, never looking at us. Prefer 15 seconds and 3 or 4 beats. Same rule on claims: only true ones. For a printed garment, say "shows the print", never chest or back unless you were told where it is. Always an original character: never a real person or a character from an existing game.`
const PS2_PARAM = { type: 'string', enum: ['real', 'ps2'], description: 'ps2 = plays like a PlayStation 2 game cutscene. Only when they ask for it. Default real.' }
const withPs2 = (tools: typeof TOOLS) => tools.map(t => t.name !== 'propose_video_ad' ? t : {
  ...t, input_schema: { ...t.input_schema, properties: { ...(t.input_schema.properties as Record<string, unknown>), look: PS2_PARAM } },
})

// The products on a card. Ids must be this account's, and a product without a
// photo can't be shown next to others.
function pickProducts(input: { productId?: unknown; moreProductIds?: unknown }, ws: Workspace): { productId?: string; moreProductIds?: string[] } {
  const main = ws.products.find(p => p.id === input.productId)
  const more = [...new Set(Array.isArray(input.moreProductIds) ? input.moreProductIds : [])]
    .map(id => ws.products.find(p => p.id === id)).filter(p => p?.photo && p.id !== main?.id).map(p => p!.id).slice(0, MAX_PRODUCTS - 1)
  return { productId: main?.id, moreProductIds: more.length ? more : undefined }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toCard(name: string, input: any, ws: Workspace): Card | null {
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
      // Ids must belong to this account; anything else is dropped.
      const creator = ws.creators.find(c => c.id === input.creatorId)
      const scene = ws.scenes.find(x => x.id === input.sceneId)
      const product = ws.products.find(p => p.id === input.productId)
      const duration = d === 5 || d === 15 ? d : 10
      return {
        type: 'ad-plan',
        productName: str(input.productName, 120) || product?.name || 'your product',
        productDescription: str(input.productDescription, 500) || product?.description || '',
        creator: creator ? creator.name : str(input.creator, 60) || 'Woman, 25-35',
        creatorId: creator?.id,
        sceneId: scene?.id,
        ...pickProducts(input, ws),
        variant: str(input.variant, 2).toUpperCase() || undefined,
        angle: str(input.angle, 60),
        scene: scene ? scene.name : str(input.scene, 120),
        duration,
        beats,
        onScreen: cleanOnScreen(input.onScreen, duration) ?? undefined,
        look: input.look === 'ps2' && ws.magi ? 'ps2' : undefined,
      }
    }
    case 'propose_photos': {
      const ratio = ['1:1', '4:5', '9:16', '16:9'].includes(input.ratio) ? input.ratio : '1:1'
      const count = Math.min(4, Math.max(1, Number(input.count) || 2))
      const prompt = str(input.prompt, 1500)
      return prompt ? { type: 'photos', prompt, ...pickProducts(input, ws), creatorId: ws.creators.find(c => c.id === input.creatorId)?.id, ratio, count } : null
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
    case 'propose_creator': {
      const name = str(input.name, 40), description = str(input.description, 900)
      if (!name || !description) return null
      const one = (v: unknown, list: readonly string[]) => (typeof v === 'string' && list.includes(v) ? v : undefined)
      const many = (v: unknown, list: readonly string[], max: number) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && list.includes(x)).slice(0, max)
      return {
        type: 'creator', name, description,
        gender: one(input.gender, CREATOR_TRAITS.gender) ?? 'Female',
        ageRange: one(input.ageRange, CREATOR_TRAITS.ageRange) ?? '25-30',
        styles: many(input.styles, CREATOR_TRAITS.styles, 3),
        hairColor: one(input.hairColor, CREATOR_TRAITS.hairColor),
        eyeColor: one(input.eyeColor, CREATOR_TRAITS.eyeColor),
        hairstyle: one(input.hairstyle, CREATOR_TRAITS.hairstyle),
        features: many(input.features, CREATOR_TRAITS.features, 3),
        why: str(input.why, 240) || undefined,
      }
    }
    case 'propose_scene': {
      const description = str(input.description, 700)
      return description ? { type: 'scene', description, name: str(input.name, 60) || undefined } : null
    }
    case 'update_brand': {
      const fields: Partial<Record<BrandField, string>> = {}
      for (const k of Object.keys(BRAND_FIELDS) as BrandField[]) { const v = str(input[k], 600); if (v) fields[k] = v }
      return Object.keys(fields).length ? { type: 'brand', fields, reason: str(input.reason, 240) || undefined } : null
    }
    case 'show_ads': return { type: 'ads', note: str(input.note, 200) || undefined }
    case 'show_spy': return { type: 'spy' }
    case 'propose_spy_scan': {
      const keywords = cleanKeywords(input.keywords).slice(0, 2)
      if (!ws.spy || !keywords.length) return null
      const picked = ALL_PLATFORMS.filter(p => Array.isArray(input.platforms) && input.platforms.includes(p))
      const country = cleanCountry(input.country)
      return {
        type: 'spy-scan', keywords,
        platforms: picked.length ? picked : [...DEFAULT_PLATFORMS],
        country: COUNTRIES.includes(country) ? country : 'FR',
        productId: ws.products.find(p => p.id === input.productId)?.id,
        why: str(input.why, 240) || undefined,
      }
    }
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

  // The account Sicnorp is working on (brand, products, creators, scenes, ads).
  let ws: Workspace = { brand: null, products: [], creators: [], scenes: [], ads: [], credits: null, freeCreator: false }
  let memory: Awaited<ReturnType<typeof loadMemory>> = { enabled: false, notes: [] }
  await Promise.all([
    loadWorkspace(supabase, userId).then(w => { ws = w }, () => { /* optional */ }),
    loadMemory(supabase, userId).then(m => { memory = m }, () => { /* optional */ }),
  ])
  ws.spy = isAdminEmail(userData.user?.email)
  ws.magi = canAccessMagi(userData.user?.email)

  // Cost: plain talk goes to Haiku (20x cheaper); anything that writes a plan,
  // a script, a creator or a brand update stays on Sonnet. Caching keeps the
  // fixed prompt (tools + instructions + account) at ~5-10% of the price.
  const heavy = needsSmart(message, command, merged.length)
  let preset: typeof WRITER | typeof FAST = heavy ? WRITER : FAST
  const cachedHistory: Anthropic.MessageParam[] = merged.map((m, i) => i === merged.length - 1
    ? { role: m.role, content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }] }
    : m)

  // Daily allowance: free up to the plan's limit, then CHAT_MSG_CR per message,
  // charged before the call and refunded if the reply fails.
  const day = new Date().toISOString().slice(0, 10)
  const [{ data: credRow }, { data: usageRow }] = await Promise.all([
    supabase.from('user_credits').select('plan').eq('user_id', userId).maybeSingle(),
    supabase.from('chat_usage').select('messages').eq('user_id', userId).eq('day', day).maybeSingle(),
  ])
  const freePerDay = CHAT_FREE_PER_DAY[credRow?.plan ?? 'free'] ?? CHAT_FREE_PER_DAY.free
  const usedToday = usageRow?.messages ?? 0
  let charge: Charge | undefined
  if (usedToday >= freePerDay) {
    const charged = await chargeCredits(supabase, userId, CHAT_MSG_CR)
    if (!charged.ok) {
      return NextResponse.json({
        error: `You've used your ${freePerDay} free messages for today. Extra messages are ${CHAT_MSG_CR} credit each and you're out of credits. Top up, or come back tomorrow.`,
        code: 'chat_limit',
      }, { status: 402 })
    }
    charge = charged
  }

  try {
    const params: Anthropic.MessageCreateParamsNonStreaming = {
      ...preset,
      max_tokens: 10000,   // thinking counts towards it
      system: [
        { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: `${formatWorkspace(ws)}\n\n${formatMemory(memory)}\n${ws.spy ? SPY_ON : ''}${ws.magi ? `\n\n${PS2_ON}` : ''}\n\nToday is ${new Date().toISOString().slice(0, 10)}.`, cache_control: { type: 'ephemeral' } },
      ],
      tools: [...(ws.magi ? withPs2(TOOLS) : TOOLS), ...(ws.spy ? [SPY_TOOL] : []), ...(memory.enabled ? MEMORY_TOOLS : memory.notes.length ? [MEMORY_TOOLS[1]] : [])],
      messages: [...cachedHistory, { role: 'user', content: context ? `${context}\n\n${message}` : message }],
    }
    let msg = await anthropic.messages.create(params)
    logCost(preset.model, msg.usage)
    // "Yes, do that one" looks like small talk, so it reaches Haiku. When the
    // answer turns out to be something written, Sonnet writes it instead.
    if (preset.model === FAST.model && msg.content.some(b => b.type === 'tool_use' && WRITTEN.has(b.name))) {
      preset = WRITER
      Object.assign(params, preset)
      msg = await anthropic.messages.create(params)
      logCost(preset.model, msg.usage)
    }
    const called = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    const noted = await applyMemoryTools(supabase, userId, called, memory.notes)
    // Only took notes and said nothing: hand the notes back so the user gets an answer.
    if (called.length && called.every(b => b.name === 'remember' || b.name === 'forget') && !msg.content.some(b => b.type === 'text' && b.text.trim())) {
      msg = await anthropic.messages.create({
        ...params,
        messages: [...params.messages, { role: 'assistant', content: msg.content }, { role: 'user', content: called.map(b => ({ type: 'tool_result' as const, tool_use_id: b.id, content: 'Done. Now answer the user.' })) }],
      })
      logCost(preset.model, msg.usage)
    }
    const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('\n\n')
      // Drop any card note the model echoed from the history.
      .replace(/\[\[card[\s\S]*?\]\]/g, '')
      .replace(/^\s*\[(?:Photo|Video|Clip|Voiceover|Hooks|Captions|Campaign|Asked|Showed|Offered|Error)[^\]]*\]\s*$/gim, '')
      .trim()
    const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    const cards = uses
      .filter(b => b.name !== 'suggest_replies')
      .map(b => toCard(b.name, b.input, ws))
      .filter((c): c is Card => c !== null)
      .slice(0, 4)
    if (noted.length) cards.push({ type: 'memory', changes: noted })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const replyUse = uses.find(b => b.name === 'suggest_replies')?.input as any
    const suggestions = (Array.isArray(replyUse?.replies) ? replyUse.replies : [])
      .map((r: unknown) => str(r, 60)).filter(Boolean).slice(0, 3) as string[]
    const { data: bumped } = await supabase.rpc('bump_chat_usage', { p_user_id: userId, p_day: day })
    charge?.commit()
    const usage: ChatUsage = { used: typeof bumped === 'number' ? bumped : usedToday + 1, free: freePerDay, charged: charge ? CHAT_MSG_CR : 0 }
    return NextResponse.json({
      text: text || (cards.some(c => c.type !== 'memory') ? 'Here you go.' : noted.length ? 'Got it.' : 'Tell me a bit more about what you sell and who buys it.'),
      cards,
      suggestions,
      usage,
    })
  } catch (err) {
    console.error('[sicnorp]', err)
    return NextResponse.json({ error: 'Sicnorp is unavailable right now. Try again in a moment.' }, { status: 500 })
  } finally {
    await charge?.rollback()
  }
}

// Words that mean "make something" (a plan, a script, a creator, a brand fix).
const CREATIVE = /\b(spy|trend|trends|trending|viral|competitor|competitors|niche|ad|ads|video|ugc|script|hook|hooks|variant|test|testing|plan|campaign|creator|influencer|face|scene|brand|profile|remake|angle|angles|caption|captions|photo|photos|clip|voice|strategy|launch|idea|ideas|change|make|create|write|design|swap|instead|shorter|punchier|longer)\b/i

// Cards made of words people will hear or read.
const WRITTEN = new Set(['propose_video_ad', 'propose_voiceover', 'give_hooks', 'give_captions', 'propose_campaign', 'propose_creator'])

function needsSmart(message: string, command: string, turns: number): boolean {
  if (command) return true
  if (/https?:\/\//.test(message) || message.length > 280) return true
  if (CREATIVE.test(message)) return true
  // First message of a chat with real content: Sonnet sets the tone.
  return turns === 0 && message.trim().split(/\s+/).length > 12
}

// $ per million tokens: [input, output, cache read, cache write (5 min)].
const PRICES: Record<string, [number, number, number, number]> = {
  'claude-haiku-5-5': [0.10, 0.50, 0.01, 0.125],
  'claude-sonnet-5-5': [2, 10, 0.10, 2.5],
}
function logCost(model: string, u: Anthropic.Usage) {
  const p = PRICES[model]
  if (!p) return
  const read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0
  const usd = (u.input_tokens * p[0] + u.output_tokens * p[1] + read * p[2] + write * p[3]) / 1e6
  console.log(`[sicnorp cost] ${model} in=${u.input_tokens} out=${u.output_tokens} cacheRead=${read} cacheWrite=${write} ~$${usd.toFixed(4)}`)
}
