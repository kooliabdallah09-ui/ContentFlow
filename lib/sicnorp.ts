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

export type ChatKind = 'ad' | 'img' | 'copy' | 'spy' | 'plan' | 'chat'

export interface Choice { label: string; recommended?: boolean }
export interface Question { id: string; label: string; options: Choice[] }

export interface Beat { time: string; action: string; line: string }

export type RunStage = 'idle' | 'frames' | 'pick' | 'animating' | 'rendering' | 'done' | 'error'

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
      beats: Beat[]
      // Run state lives on the plan card itself so a reopened chat shows where it got to.
      stage?: RunStage
      frames?: string[]
      picked?: string
      contentId?: string
      videoUrl?: string
      creditsUsed?: number
      error?: string
    }
  | { type: 'photos'; prompt: string; ratio: '1:1' | '4:5' | '9:16' | '16:9'; count: number; stage?: RunStage; urls?: string[]; creditsUsed?: number; error?: string }
  | { type: 'clip'; prompt: string; duration: 5 | 10; stage?: RunStage; contentId?: string; predictionId?: string; videoUrl?: string; creditsUsed?: number; error?: string }
  | { type: 'voice'; text: string; voiceId: string; stage?: RunStage; audioUrl?: string; creditsUsed?: number; error?: string }
  | { type: 'hooks'; hooks: { label: string; line: string }[] }
  | { type: 'captions'; posts: { platform: string; text: string }[] }
  | { type: 'campaign'; brief: string; stage?: RunStage; campaignId?: string; shots?: { title: string; format: string }[]; error?: string }
  | { type: 'spy' }
  | { type: 'teardown' }
  | { type: 'open'; toolId: string; href: string; label: string; sub?: string }
  | { type: 'error'; message: string }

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
  spy: { label: 'Spy', hint: 'competitor ads that keep running' },
  campaign: { label: 'Campaign', hint: 'a month of ads, planned' },
  ask: { label: 'Ask', hint: 'questions about marketing or the app' },
}

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
