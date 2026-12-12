// Shared shapes for the Spy engine (server + client).

import type { OnScreenText } from '@/lib/on-screen-text'

export type SpyPlatform = 'tiktok' | 'instagram' | 'meta'

export interface SpyMetrics {
  views: number | null
  likes: number | null
  comments: number | null
  shares: number | null
  saves: number | null
}

export interface SpyAdInfo {
  startedAt: string | null      // first day the ad ran
  endedAt: string | null        // null while still running
  active: boolean
  variants: number | null       // Meta "collation count": copies of this creative running
  platforms: string[]           // facebook, instagram, ...
  impressionsText: string | null
  bodies: string[]              // ad copy
  linkTitle: string | null
  snapshotUrl: string | null    // Ad Library page for this ad
}

// One video or ad, normalized from whichever source found it.
export interface SpyItem {
  key: string                   // "platform:externalId"
  platform: SpyPlatform
  externalId: string
  url: string | null            // where a human can watch it
  author: string                // creator handle or brand page
  authorFollowers: number | null
  caption: string
  thumb: string | null
  videoUrl: string | null       // direct media file when the source gives one
  postedAt: string | null
  durationSec: number | null
  metrics: SpyMetrics
  ad: SpyAdInfo | null          // Meta ads only
  isAd: boolean                 // TikTok marks sponsored posts
  transcriptUrl: string | null  // subtitles file (TikTok), fetched lazily
  hashtags: string[]
  comments?: Array<{ text: string; likes: number }> // Instagram returns a few for free
  source: 'apify' | 'meta-api' | 'scrapecreators'
}

export type SpyTag = 'Breakout' | 'Rising' | 'High saves' | 'Evergreen' | 'Proven' | 'Scaling' | 'Testing' | 'Sponsored'

export interface SpySignals {
  ageHours: number | null
  viewsPerHour: number | null
  measured: boolean             // viewsPerHour from two snapshots, not since-posting average
  engagement: number | null     // weighted interactions / views
  outlier: number | null        // views / followers
  daysRunning: number | null    // Meta
  brandAds?: number             // Meta: ads this brand runs in the results (best one shown)
}

// What the quality check saw in the cover and caption (lib/spy/judge.ts).
export interface SpyIdea {
  score: number                 // 0-10: how much there is to copy
  kind: string                  // tip, funny, story, look, demo, offer, catalogue, other
  note: string                  // the idea in one line
}

export interface SpyRanked {
  item: SpyItem
  score: number                 // 0-100 within this scan
  tags: SpyTag[]
  signals: SpySignals
  idea?: SpyIdea | null
  teardown?: SpyTeardown | null
}

export interface SpyPattern {
  name: string
  what: string
  howToUse: string
  examples: string[]            // item keys
}

export interface SpyPatterns {
  summary: string
  patterns: SpyPattern[]
  hooks: string[]
}

export interface SpySourceStatus {
  ok: boolean
  count: number
  dropped?: number              // removed: off topic or nothing to copy
  via?: string
  error?: string
}

export interface SpyScan {
  id: string | null
  query: SpyQuery
  createdAt: string
  cached: boolean
  results: SpyRanked[]
  patterns: SpyPatterns | null
  sources: Partial<Record<SpyPlatform, SpySourceStatus>>
}

export interface SpyProduct {
  name: string
  category?: string | null
  description?: string | null
}

export interface SpyQuery {
  keywords: string[]
  platforms: SpyPlatform[]
  country: string
  product?: SpyProduct | null
}

// What a scan actually searches, chosen by a quick AI step from the niche
// (and product) so the user sees and can trust what was looked at.
export interface SpyPlan {
  tiktokSearches?: string[]     // TikTok searches (missing in scans saved before 2026-12-12)
  hashtags: string[]            // TikTok fallback, without '#'
  reelSearches: string[]        // Instagram keyword searches (organic Reels)
  metaTerms: string[]           // Ad Library keyword searches
}

export interface SpyScene { t: string; shot: string }

// Same fields the watchlist teardown uses, plus the "why" the Spy adds.
export interface SpyTeardown {
  hook: string
  beats: string[]
  pacing: 'slow' | 'medium' | 'fast'
  cuts: number
  musicMood: string
  character: string
  scene: string
  captionStyle: string
  videoPrompt: string
  angle: string
  audience: string
  whyItWorks: string[]
  remakeIdeas: string[]
  buyerQuestions: string[]       // what commenters ask / doubt: answer these in your ad
  scenes: SpyScene[]             // real shot timeline (deep teardown only)
  onScreen?: OnScreenText | null // text laid over the video; only when it was watched
  watchedBy?: string             // the Gemini model that watched it
  hadTranscript: boolean
  hadImage: boolean
  deep: boolean                  // had the real scene timeline + comments
}
