// Sicnorp is Imalaya's in-app marketing expert: the chat behind Home's box.
// These types are shared by the chat page, its cards, the /api/chat/sicnorp
// brain and the saved conversations.
//
// A message is short text from Sicnorp (or the user) plus optional cards. Cards
// are the things you act on: a set of quick choices, a plan with a "Make it"
// button, frames to pick from, the finished video, hooks, captions...
// Sicnorp only PROPOSES cards; nothing is spent until the user presses the
// card's button, which calls the same API the tool's own page uses.

export const SICNORP = 'Sicnorp'

import type { OnScreenText } from './on-screen-text'
import type { SpyPatterns, SpyPlatform, SpyRanked, SpyTeardown } from './spy/types'

export type ChatKind = 'ad' | 'img' | 'copy' | 'spy' | 'plan' | 'chat'

export interface Choice { label: string; recommended?: boolean }
export interface Question { id: string; label: string; options: Choice[] }

export interface Beat { time: string; action: string; line: string }

export type RunStage = 'idle' | 'frames' | 'pick' | 'animating' | 'rendering' | 'done' | 'error'

/** How many products one ad or photo can show. */
export const MAX_PRODUCTS = 4

export type Card =
  | { type: 'questions'; questions: Question[]; tip?: string; answered?: Record<string, string> }
  | {
      type: 'ad-plan'
      productName: string
      productDescription: string
      creator: string
      angle: string
      scene: string
      duration: 5 | 10 | 15
      /** Video engine; MAGI-2 only shows for accounts allowed to use it. */
      engine?: 'seedance-2' | 'magi-2'
      /** 'ps2' = plays like an early-2000s console game cutscene (MAGI-2 only). Empty = real life. */
      look?: 'ps2'
      /** The creator as a game character, made with the PS2 pictures and sent with the video. */
      sheetUrl?: string
      /** ElevenLabs voice for the actor, MAGI-2 only. Empty = MAGI's own voice. */
      voiceId?: string
      /** A saved AI creator (user_influencers) who stars in it, when one fits. */
      creatorId?: string
      /** A saved scene (user_scenes) to shoot in. */
      sceneId?: string
      /** A saved product (user_studio_products); its photo is sent as the product reference. */
      productId?: string
      /** More saved products shown in the same ad, after the main one. */
      moreProductIds?: string[]
      /** The user chose the products on the card: they win over a photo attached to the chat. */
      productsPicked?: boolean
      /** Variant label when Sicnorp proposes several ads to test against each other. */
      variant?: string
      beats: Beat[]
      /** Titles and subtitles the editor adds once the video is made. */
      onScreen?: OnScreenText
      // Run state lives on the plan card itself so a reopened chat shows where it got to.
      stage?: RunStage
      frames?: string[]
      picked?: string
      contentId?: string
      videoUrl?: string
      creditsUsed?: number
      error?: string
    }
  | { type: 'photos'; prompt: string; /** A saved AI creator who is in the photo. */ creatorId?: string; /** Saved product whose photo is the reference. */ productId?: string; moreProductIds?: string[]; productsPicked?: boolean; /** The user rewrote the prompt, so Haiku reads it first. */ typed?: boolean; ratio: '1:1' | '4:5' | '9:16' | '16:9'; count: number; stage?: RunStage; urls?: string[]; creditsUsed?: number; error?: string }
  | { type: 'clip'; prompt: string; duration: 5 | 10; stage?: RunStage; contentId?: string; predictionId?: string; videoUrl?: string; creditsUsed?: number; error?: string }
  | { type: 'voice'; text: string; voiceId: string; stage?: RunStage; audioUrl?: string; creditsUsed?: number; error?: string }
  | { type: 'hooks'; hooks: { label: string; line: string }[] }
  | { type: 'captions'; posts: { platform: string; text: string }[] }
  | { type: 'campaign'; brief: string; stage?: RunStage; campaignId?: string; shots?: { title: string; format: string }[]; error?: string }
  | {
      type: 'creator'
      name: string; gender: string; ageRange: string; styles: string[]; description: string; why?: string
      hairColor?: string; eyeColor?: string; hairstyle?: string; features?: string[]
      /** Nano Banana 3: 'pro' at 2K, 'nb2' at 1K (cheaper). */
      model?: 'pro' | 'nb2'
      /** True while the "change something" box is open. */
      editing?: boolean
      stage?: 'idle' | 'making' | 'pick' | 'saving' | 'done' | 'error'
      candidates?: { url: string; vibe: string }[]
      /** The draft identity + refs /api/influencers returns; sent back to finalize. */
      draft?: unknown
      creatorId?: string; portrait?: string; handle?: string | null; creditsUsed?: number; error?: string
    }
  | { type: 'scene'; description: string; name?: string; stage?: RunStage; sceneId?: string; image?: string; creditsUsed?: number; error?: string }
  | {
      type: 'brand'
      /** Only the fields Sicnorp learned; everything else in the profile stays as it is. */
      fields: Partial<Record<BrandField, string>>
      reason?: string
      stage?: 'idle' | 'saving' | 'done' | 'error'; error?: string
    }
  | { type: 'ads'; note?: string }
  | { type: 'spy' }
  | {
      /** A live Spy scan: what's working in a niche on TikTok, Reels and Meta ads. */
      type: 'spy-scan'
      keywords: string[]; country: string; platforms: SpyPlatform[]
      productId?: string; why?: string
      stage?: 'idle' | 'scanning' | 'done' | 'error'; error?: string
      /** Set when the scan starts; finds it again if the user left meanwhile. */
      scanId?: string; createdAt?: string
      searched?: string[]
      steps?: Partial<Record<SpyPlatform, { state: 'run' | 'done' | 'error'; count?: number }>>
      /** The best ones only, trimmed: the chat is saved as one row. */
      results?: SpyRanked[]; total?: number
      patterns?: SpyPatterns | null
      tds?: Record<string, SpyTeardown>
      refunded?: number
      /** Given back because part of it was already saved from a recent scan. */
      saved?: number
      /** Patterns are in: usable, only the breakdown of #1 may still be coming. */
      read?: boolean
    }
  | { type: 'memory'; changes: MemoryChange[] }
  | { type: 'teardown' }
  | { type: 'open'; toolId: string; href: string; label: string; sub?: string }
  | { type: 'error'; message: string }

export const BRAND_FIELDS = {
  company_name: 'Brand name',
  description: 'What you sell',
  target_audience: 'Audience',
  customer_pain_points: 'Their problem',
  unique_value_prop: 'Why you',
  tone_of_voice: 'Tone',
} as const
export type BrandField = keyof typeof BRAND_FIELDS

// What Sicnorp remembers about a user from one chat to the next (lib/memory.ts).
export const MEMORY_KINDS = {
  biz: 'Business and goal',
  taste: 'Their taste',
  done: 'Done and next',
  worked: 'What worked',
} as const
export type MemoryKind = keyof typeof MEMORY_KINDS
export const MEMORY_MAX = 80
export interface Memory { id: string; kind: MemoryKind; text: string; source: 'chat' | 'user' | 'edited'; at: string }
/** One thing Sicnorp noted, corrected (`was`) or forgot during a message. */
export interface MemoryChange { id: string; kind: MemoryKind; text: string; was?: string; forgot?: boolean; undone?: boolean }

export interface ChatMessage {
  id: string
  role: 'user' | 'sicnorp'
  text?: string
  cards?: Card[]
  command?: string   // the /tool the user picked, shown as a chip on their message
  suggestions?: string[]  // follow-up chips under Sicnorp's latest message
  image?: string     // small preview of a product photo the user attached
  at: string
}

export interface ConversationSummary { id: string; title: string; kind: ChatKind | null; product: string | null; updated_at: string }
export interface Conversation extends ConversationSummary { messages: ChatMessage[] }

// Tools that run inside the chat. Every other tool (editor, library, planner…)
// is a workspace: /command shows a card that opens it.
export const CHAT_TOOLS: Record<string, { label: string; hint: string }> = {
  ugc: { label: 'Video ad', hint: 'a UGC video ad: creator, script, frames, video' },
  image: { label: 'Photos', hint: 'product photos' },
  video: { label: 'Video clip', hint: 'a short video clip from a prompt, no creator' },
  voice: { label: 'Voiceover', hint: 'a voiceover from a script' },
  hooks: { label: 'Hooks', hint: 'opening lines to test' },
  social: { label: 'Captions', hint: 'captions and posts for each network' },
  teardown: { label: 'Copy an ad', hint: 'break down a competitor video and remake it' },
  spy: { label: 'Spy', hint: "what's working in a niche: trending TikToks, Reels and ads" },
  campaign: { label: 'Campaign', hint: 'a month of ads, planned' },
  creators: { label: 'New creator', hint: 'design a new AI creator for the ads' },
  scenes: { label: 'New scene', hint: 'a reusable place to shoot the ads' },
  brand: { label: 'Brand profile', hint: 'set or fix the brand profile: audience, tone, what you sell' },
  library: { label: 'Past ads', hint: 'look at the ads made so far, to remake or caption them' },
  ask: { label: 'Ask', hint: 'questions about marketing or the app' },
}

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

// The same trait options as the Creators page (/influencers), so a creator
// made in chat is built exactly like one made there.
export const CREATOR_TRAITS = {
  gender: ['Female', 'Male'],
  ageRange: ['18-24', '25-30', '31-37', '38-45', '46-55', '56-65', '66-75', '76-85'],
  styles: ['Luxury', 'Lifestyle', 'Fitness', 'Casual', 'Streetwear', 'Artistic', 'Corporate', 'Soft Girl', 'Edgy', 'Minimalist'],
  hairColor: ['Black', 'Dark Brown', 'Light Brown', 'Blonde', 'Platinum Blonde', 'Red', 'Auburn', 'Ginger', 'Grey', 'White', 'Pink', 'Blue'],
  eyeColor: ['Brown', 'Dark Brown', 'Hazel', 'Green', 'Blue', 'Grey', 'Amber', 'Black'],
  hairstyle: ['Long straight', 'Long wavy', 'Curly', 'Coily', 'Bob', 'Pixie cut', 'Shoulder-length', 'Ponytail', 'Messy bun', 'Braids', 'Slicked back', 'Buzz cut', 'Short textured', 'Man bun', 'Fade', 'Skin fade', 'Taper fade', 'Undercut', 'Pompadour', 'Quiff', 'Crew cut', 'French crop', 'Side part', 'Curtains', 'Textured crop', 'Waves', 'Locs', 'Shag', 'Afro', 'Coiled locs'],
  features: ['Freckles', 'Dimples', 'Beauty mark', 'Rosy cheeks', 'High cheekbones', 'Strong jawline', 'Full lips', 'Glasses', 'Light stubble', 'Full beard', 'Gap teeth', 'Monolid eyes'],
} as const

// Sicnorp chat allowance: free messages per day (UTC) by plan. Past it, each
// message costs CHAT_MSG_CR (about 3x what a cached Sonnet reply costs us).
export const CHAT_FREE_PER_DAY: Record<string, number> = { free: 20, starter: 60, pro: 150, agency: 300 }
export const CHAT_MSG_CR = 1
export interface ChatUsage { used: number; free: number; charged: number }
