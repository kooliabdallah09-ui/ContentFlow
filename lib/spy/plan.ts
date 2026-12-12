// Turn a niche into what to search, on purpose BROAD and from the typed niche
// only. An earlier version also read the product and got too precise: a
// harbour-print tee gave #coastalaesthetic and "marinière", which found a
// restaurant (moules marinière). The product tailors the advice later, never
// the search. ~$0.001 per plan (Haiku).

import Anthropic from '@anthropic-ai/sdk'
import { FAST } from '@/lib/ai-models'
import { toHashtag } from './sources'
import type { SpyPlan } from './types'

const LANG: Record<string, string> = { FR: 'French', DE: 'German', ES: 'Spanish', IT: 'Italian', BE: 'French', NL: 'Dutch', US: 'English', GB: 'English', CA: 'English' }

// Tags where people post about making the product, not buying it. The prompt
// says so too, but #tshirtdesign kept coming back and filled a third of the
// paid results with sewing and mockup tutorials.
const MAKER_TAG = /design|diy|tuto|mockup|printing|supplier|wholesale|grossiste|fournisseur/i

export function fallbackPlan(keywords: string[]): SpyPlan {
  const tags = [...new Set(keywords.map(toHashtag).filter(Boolean))].slice(0, 3)
  return { hashtags: tags, reelSearches: keywords.slice(0, 2), metaTerms: keywords.slice(0, 2) }
}

export async function makePlan(keywords: string[], country: string): Promise<SpyPlan> {
  if (!process.env.ANTHROPIC_API_KEY) return fallbackPlan(keywords)
  const lang = LANG[country] ?? 'English'
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const msg = await client.messages.create({
      ...FAST,
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: `Someone selling online wants to see which TikToks, Instagram Reels and Meta ads work in their market.
They typed: ${keywords.join(', ')}
Country: ${country} (${lang})

Choose what to search. Stay GENERAL: the whole product category and the popular, stylish way people browse it. Never narrow to a colour, print, theme, season, material or sub-style they did not type.
Example for "t shirts": hashtags tshirt, graphictee, aestheticoutfit; reel searches "aesthetic t shirt", "t shirt outfit".

Choose what BUYERS browse, never what makers or resellers post: no design, DIY, tutorial, mockup, printing, supplier or wholesale terms.

Reply with JSON only:
{"hashtags": [5 very popular TikTok hashtags without #, best first: the category itself, the category as shoppers browse it for style, one in ${lang}, then 2 more like these. Each must name the product itself, not a wider category like clothing or fashion],
 "reelSearches": [2 short phrases people type in Instagram search, 2-4 words, each naming the product category],
 "metaTerms": [2 short ${lang} phrases that ads for this category contain, each naming the product itself]}
Every term must clearly mean this category. Avoid words with another common meaning (for example "marinière" is a top but also a mussels dish). No brand names.`,
      }],
    })
    const text = msg.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Partial<SpyPlan>
    const hashtags = [...new Set((raw.hashtags ?? []).map(h => toHashtag(String(h))).filter(h => h.length >= 3 && !MAKER_TAG.test(h)))].slice(0, 3)
    const metaTerms = [...new Set((raw.metaTerms ?? []).map(t => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 2)
    const reelSearches = [...new Set((raw.reelSearches ?? []).map(t => String(t).trim().slice(0, 50)).filter(Boolean))].slice(0, 2)
    const fb = fallbackPlan(keywords)
    return {
      hashtags: hashtags.length ? hashtags : fb.hashtags,
      reelSearches: reelSearches.length ? reelSearches : fb.reelSearches,
      metaTerms: metaTerms.length ? metaTerms : fb.metaTerms,
    }
  } catch (e) {
    console.warn('[spy] plan failed, using keywords:', e instanceof Error ? e.message : e)
    return fallbackPlan(keywords)
  }
}
