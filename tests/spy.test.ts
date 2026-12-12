import { describe, it, expect, vi } from 'vitest'
import { rank, signalsFor, queryKey } from '@/lib/spy/score'
import { normalizeTikTok, normalizeMetaApify, normalizeMetaApi, subtitlesToText } from '@/lib/spy/sources'
import type { SpyItem } from '@/lib/spy/types'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const H = 3_600_000

function tt(id: string, views: number, followers: number, hoursOld: number, extra: Partial<SpyItem['metrics']> = {}): SpyItem {
  return {
    key: `tiktok:${id}`, platform: 'tiktok', externalId: id, url: null, author: id, authorFollowers: followers,
    caption: '', thumb: null, videoUrl: null, postedAt: new Date(NOW - hoursOld * H).toISOString(), durationSec: 20,
    metrics: { views, likes: views * 0.05, comments: views * 0.002, shares: views * 0.003, saves: 0, ...extra },
    ad: null, isAd: false, transcriptUrl: null, hashtags: [], source: 'apify',
  }
}

function ad(id: string, days: number, variants: number, active = true): SpyItem {
  return {
    key: `meta:${id}`, platform: 'meta', externalId: id, url: null, author: id, authorFollowers: null,
    caption: '', thumb: null, videoUrl: null, postedAt: null, durationSec: null,
    metrics: { views: null, likes: null, comments: null, shares: null, saves: null },
    ad: { startedAt: new Date(NOW - days * 24 * H).toISOString(), endedAt: null, active, variants, platforms: [], impressionsText: null, bodies: [], linkTitle: null, snapshotUrl: null },
    isAd: true, transcriptUrl: null, hashtags: [], source: 'apify',
  }
}

describe('spy scoring', () => {
  it('ranks a small-account breakout above a big account with more raw views', () => {
    const ranked = rank([
      tt('bigacct', 2_000_000, 5_000_000, 24 * 20),   // old, huge account
      tt('breakout', 800_000, 4_000, 30),             // new, tiny account
      tt('meh', 5_000, 20_000, 48),
    ], NOW)
    expect(ranked[0].item.key).toBe('tiktok:breakout')
    expect(ranked[0].tags).toContain('Breakout')
    expect(ranked.at(-1)!.item.key).toBe('tiktok:meh')
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score)
  })

  it('uses measured growth between snapshots when available', () => {
    const item = tt('a', 100_000, 10_000, 24 * 10)
    const s = signalsFor(item, NOW, { t: new Date(NOW - 2 * H).toISOString(), views: 90_000, likes: null, comments: null, shares: null })
    expect(s.measured).toBe(true)
    expect(s.viewsPerHour).toBeCloseTo(5_000)
    const avg = signalsFor(item, NOW, null)
    expect(avg.measured).toBe(false)
    expect(avg.viewsPerHour).toBeCloseTo(100_000 / 240)
  })

  it('ranks long-running, scaled Meta ads first and tags them', () => {
    const ranked = rank([ad('new', 3, 1), ad('proven', 60, 6), ad('mid', 20, 2)], NOW)
    expect(ranked.map(r => r.item.externalId)).toEqual(['proven', 'mid', 'new'])
    expect(ranked[0].tags).toEqual(expect.arrayContaining(['Proven', 'Scaling']))
    expect(ranked[2].tags).toContain('Testing')
  })

  it('normalizes query keys', () => {
    expect(queryKey([' Serum', 'skincare', 'serum'], ['tiktok', 'meta'], 'fr')).toBe('serum,skincare|meta,tiktok|FR')
  })

  it('handles a single item and missing numbers without NaN', () => {
    const [r] = rank([{ ...tt('x', 0, 0, 1), metrics: { views: null, likes: null, comments: null, shares: null, saves: null } }], NOW)
    expect(Number.isNaN(r.score)).toBe(false)
  })
})

describe('spy sources', () => {
  it('normalizes an Apify TikTok row', () => {
    const item = normalizeTikTok({
      id: '7300', text: 'glow up #skincare', textLanguage: 'en', createTimeISO: '2026-12-10T10:00:00.000Z',
      webVideoUrl: 'https://www.tiktok.com/@a/video/7300', authorMeta: { name: 'a', fans: 1200 },
      videoMeta: { duration: 18, coverUrl: 'https://x/c.jpg', subtitleLinks: [{ language: 'eng-US', downloadLink: 'https://x/s.vtt' }] },
      playCount: 50000, diggCount: 4000, commentCount: 80, shareCount: 300, collectCount: 900,
      hashtags: [{ name: 'skincare' }],
    })!
    expect(item.key).toBe('tiktok:7300')
    expect(item.metrics.saves).toBe(900)
    expect(item.transcriptUrl).toBe('https://x/s.vtt')
    expect(item.hashtags).toEqual(['skincare'])
  })

  it('normalizes an Apify Meta ad row (snake or camel case)', () => {
    const item = normalizeMetaApify({
      adArchiveID: '555', pageName: 'Brand', isActive: true, collationCount: 4, startDate: 1760000000,
      publisherPlatform: ['FACEBOOK', 'INSTAGRAM'],
      snapshot: { body: { text: 'Buy now' }, videos: [{ videoHdUrl: 'https://v/hd.mp4', videoPreviewImageUrl: 'https://v/p.jpg' }] },
    })!
    expect(item.key).toBe('meta:555')
    expect(item.videoUrl).toBe('https://v/hd.mp4')
    expect(item.thumb).toBe('https://v/p.jpg')
    expect(item.ad?.variants).toBe(4)
    expect(item.caption).toBe('Buy now')
  })

  it('normalizes an official Ad Library API row', () => {
    const item = normalizeMetaApi({ id: '9', page_name: 'P', ad_delivery_start_time: '2026-10-01', ad_creative_bodies: ['Hi'], eu_total_reach: 12000 })!
    expect(item.ad?.active).toBe(true)
    expect(item.metrics.views).toBe(12000)
  })

  it('turns WebVTT into plain text', () => {
    const vtt = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nStop scrolling\n\n2\n00:00:01.500 --> 00:00:03.000\n<c>this serum</c> changed my skin\n'
    expect(subtitlesToText(vtt)).toBe('Stop scrolling this serum changed my skin')
  })
})

describe('spy scoring after first real scan', () => {
  it('keeps old hits but ranks them below fresh ones as Evergreen', () => {
    const ranked = rank([tt('old', 5_000_000, 300_000, 24 * 400), tt('fresh', 900_000, 50_000, 24 * 5)], NOW)
    expect(ranked[0].item.key).toBe('tiktok:fresh')
    expect(ranked[1].tags).toContain('Evergreen')
    expect(ranked[1].tags).not.toContain('Rising')
  })

  it('does not let a tiny video with great ratios beat a big one', () => {
    const ranked = rank([
      tt('tiny', 12_000, 2_000, 30, { likes: 3_000, saves: 900 }),
      tt('big', 1_500_000, 200_000, 24 * 30),
      tt('mid', 200_000, 40_000, 24 * 10),
    ], NOW)
    expect(ranked.findIndex(r => r.item.key === 'tiktok:big')).toBeLessThan(ranked.findIndex(r => r.item.key === 'tiktok:tiny'))
  })

  it('only tags High saves for unusually saved videos', () => {
    const ranked = rank([
      tt('a', 100_000, 10_000, 48, { saves: 1_000 }),   // 1%: ordinary
      tt('b', 100_000, 10_000, 48, { saves: 6_000 }),   // 6%
      tt('c', 100_000, 10_000, 48, { saves: 1_200 }),
      tt('d', 100_000, 10_000, 48, { saves: 900 }),
      tt('e', 100_000, 10_000, 48, { saves: 1_100 }),
    ], NOW)
    const tagged = ranked.filter(r => r.tags.includes('High saves')).map(r => r.item.externalId)
    expect(tagged).toEqual(['b'])
  })
})

describe('brand collapsing', () => {
  it('keeps the best ad per Meta brand and counts the rest', async () => {
    const { collapseBrands } = await import('@/lib/spy/score')
    const mk = (id: string, author: string, days: number) => ({ ...ad(id, days, 1), author })
    const ranked = collapseBrands(rank([mk('1', 'Fincut', 300), mk('2', 'Fincut', 200), mk('3', 'Fincut', 100), mk('4', 'Solo', 50), tt('t', 500_000, 10_000, 48)], NOW))
    const metas = ranked.filter(r => r.item.platform === 'meta')
    expect(metas.map(r => r.item.author)).toEqual(['Fincut', 'Solo'])
    expect(metas[0].item.externalId).toBe('1')
    expect(metas[0].signals.brandAds).toBe(3)
    expect(metas[0].tags).toContain('Scaling')
    expect(ranked.some(r => r.item.platform === 'tiktok')).toBe(true)
  })
})

describe('reels, mixing and relevance', () => {
  it('normalizes a Reel, skips photos, and treats hidden likes as unknown', async () => {
    const { normalizeInstagram } = await import('@/lib/spy/sources')
    expect(normalizeInstagram({ type: 'Image', shortCode: 'x' })).toBeNull()
    const i = normalizeInstagram({ type: 'Video', shortCode: 'Abc-1', ownerUsername: 'a', videoPlayCount: 50000, likesCount: -1, commentsCount: 9, timestamp: '2026-11-01T00:00:00Z', latestComments: [{ text: 'size?', likesCount: 2 }] })!
    expect(i.key).toBe('instagram:Abc-1')
    expect(i.metrics.likes).toBeNull()
    expect(i.comments).toEqual([{ text: 'size?', likes: 2 }])
    expect(signalsFor(i, NOW).engagement).toBeNull()
    expect(signalsFor(i, NOW).outlier).toBeNull()
  })

  it('takes turns between platforms, organic first, Evergreen last', async () => {
    const { mixPlatforms } = await import('@/lib/spy/score')
    const reel = (id: string, hours: number): SpyItem => ({ ...tt(id, 200_000, 0, hours), key: `instagram:${id}`, platform: 'instagram', authorFollowers: null })
    const mixed = mixPlatforms(rank([ad('a1', 300, 5), ad('a2', 200, 3), ad('a3', 100, 1), tt('t1', 500_000, 5_000, 48), reel('r1', 24 * 100), reel('old', 24 * 400)], NOW))
    expect(mixed.slice(0, 3).map(r => r.item.platform)).toEqual(['tiktok', 'instagram', 'meta'])
    expect(mixed.at(-1)!.item.externalId).toBe('old')
    expect(mixed).toHaveLength(6)
  })

  it('never leaves half an emoji when cutting text', async () => {
    const { clip } = await import('@/lib/spy/text')
    expect(clip('ab🔥', 3)).toBe('ab')
    expect(clip('ab🔥', 4)).toBe('ab🔥')
  })
})

describe('ScrapeCreators', () => {
  it('normalizes a TikTok: unknown followers, no HEIC cover, seconds, subtitles', async () => {
    const { normalizeScTikTok } = await import('@/lib/spy/scrapecreators')
    const i = normalizeScTikTok({
      aweme_id: '9', desc: 'tee', create_time: 1_790_000_000, author: { unique_id: 'bob', follower_count: 0 },
      statistics: { play_count: 5000, digg_count: 10, comment_count: 1, share_count: 2, collect_count: 3 },
      video: { duration: 12_400, cover: { url_list: ['https://x/a.heic?s=1', 'https://x/a.jpeg?s=1'] }, cla_info: { caption_infos: [{ url: 'https://x/s.vtt' }] } },
      cha_list: [{ cha_name: 'tshirt' }],
    })!
    expect(i).toMatchObject({ key: 'tiktok:9', url: 'https://www.tiktok.com/@bob/video/9', authorFollowers: null, durationSec: 12, thumb: 'https://x/a.jpeg?s=1', transcriptUrl: 'https://x/s.vtt', hashtags: ['tshirt'], isAd: false })
    expect(normalizeScTikTok({ aweme_id: '9', image_post_info: {} })).toBeNull()
  })
})

describe('data source', () => {
  it('uses only Apify, even when a ScrapeCreators key is set', async () => {
    vi.stubEnv('SCRAPECREATORS_API_KEY', 'k'); vi.stubEnv('APIFY_TOKEN', 't'); vi.stubEnv('SPY_USE_SCRAPECREATORS', ''); vi.stubEnv('META_AD_LIBRARY_TOKEN', '')
    const hosts: string[] = []
    vi.stubGlobal('fetch', async (u: string) => {
      hosts.push(new URL(u).host)
      const body = u.includes('/datasets/')
        ? [{ id: '1', text: 'tee', playCount: 50_000, adArchiveID: '2', pageName: 'Brand', snapshot: {} }]
        : { data: { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' } }
      return new Response(JSON.stringify(body))
    })
    const { fetchMeta, fetchTikTok, fetchTikTokDeep } = await import('@/lib/spy/sources')
    const tiktok = await fetchTikTok(['tshirt'], ['t shirt'], 'FR')
    const meta = await fetchMeta(['t-shirt'], 'FR')
    await fetchTikTokDeep('https://www.tiktok.com/@a/video/1', 10)
    expect(tiktok.items.map(i => i.key)).toEqual(['tiktok:1'])
    expect(meta.items.map(i => i.key)).toEqual(['meta:2'])
    expect(new Set(hosts)).toEqual(new Set(['api.apify.com']))
    vi.unstubAllGlobals(); vi.unstubAllEnvs()
  })
})

describe('finding videos worth copying', () => {
  it('pushes down views that look paid for', () => {
    const ranked = rank([tt('paid', 18_000_000, 300_000, 24 * 10, { likes: 40_000 }), tt('loved', 600_000, 20_000, 24 * 10, { likes: 90_000 })], NOW)
    expect(ranked[0].item.externalId).toBe('loved')
  })

  it('spots "comment LINK" posts, not ordinary captions', async () => {
    const { isLinkBait, withoutBait } = await import('@/lib/spy/score')
    for (const c of ['Follow & Comment “Tees” 🔗', 'Comment for link', 'comment "SHOP" for the links', 'Dm for order 812', 'Comment for the tee links 🔗']) expect(isLinkBait(c), c).toBe(true)
    for (const c of ['Replying to a comment: how I style it', 'shop the look in bio', 'let me know in the comments which one', 'the tutorial on how I styled my shirt']) expect(isLinkBait(c), c).toBe(false)
    const list = rank([tt('a', 100_000, 10_000, 48), { ...tt('b', 900_000, 1_000, 48), caption: 'Comment LINK for link' }], NOW)
    expect(withoutBait(list, 1).map(r => r.item.externalId)).toEqual(['a'])
    expect(withoutBait(list, 5).map(r => r.item.externalId)).toEqual(['a', 'b'])
  })

  it('keeps two videos per creator and one copy of a repost', async () => {
    const { limitCreators, mixPlatforms } = await import('@/lib/spy/score')
    const by = (id: string) => ({ ...tt(id, 100_000, 1_000, 48), author: 'same' })
    expect(limitCreators(rank([by('1'), by('2'), by('3')], NOW))).toHaveLength(2)
    const caption = 'A pretty comprehensive guide to the perfect oversized tee'
    const reel: SpyItem = { ...tt('r', 90_000, 1_000, 48), key: 'instagram:r', platform: 'instagram', caption: caption + ' 🔥' }
    expect(mixPlatforms(rank([{ ...tt('t', 100_000, 1_000, 48), caption }, reel], NOW))).toHaveLength(1)
  })

  it('reads verdicts and ignores notes given to the wrong creator', async () => {
    const { parseVerdicts } = await import('@/lib/spy/judge')
    const v = parseVerdicts('Here: [{"n":0,"by":"@Ann_","on":true,"idea":14,"kind":"tip","note":"x"},{"n":1,"by":"ann","on":true,"idea":5,"kind":"tip","note":"y"},{"n":7,"by":"ann","idea":5}]', ['ann', 'bob'])
    expect([...v.keys()]).toEqual([0])
    expect(v.get(0)!.idea).toEqual({ score: 10, kind: 'tip', note: 'x' })
  })

  it('drops off-niche and dull videos but keeps one people clearly loved', async () => {
    const { applyVerdicts } = await import('@/lib/spy/judge')
    const ranked = rank(Array.from({ length: 12 }, (_, i) => tt(`v${i}`, 1_000_000 - i * 50_000, 5_000, 48)), NOW).map((r, i) => ({ ...r, score: 95 - i * 5 }))
    const idea = (score: number, kind = 'look') => ({ on: true, idea: { score, kind, note: '' } })
    const v = new Map(ranked.map((_, i) => [i, idea(6, i % 2 ? 'tip' : 'story')]))
    v.set(0, idea(2)); v.set(1, { ...idea(9), on: false }); v.set(11, idea(2))
    const kept = applyVerdicts(ranked, v)
    const keys = kept.map(r => r.item.key)
    expect(keys).toContain(ranked[0].item.key)
    expect(keys).not.toContain(ranked[1].item.key)
    expect(keys).not.toContain(ranked[11].item.key)
    expect(kept.map(r => r.score)).toEqual([...kept.map(r => r.score)].sort((a, b) => b - a))
  })

  it('reads the new search scrapers and skips photo posts', async () => {
    const { normalizeTikTokSearch, normalizeTikTokSearch2, normalizeReelsSearch } = await import('@/lib/spy/sources')
    const a = normalizeTikTokSearch({ id: '1', title: 'tee', views: 10, likes: 2, bookmarks: 3, channel: { username: 'bob', followers: 5 }, uploadedAt: 1_790_000_000, video: { cover: 'https://x/c.jpeg', duration: 9 }, postPage: 'https://www.tiktok.com/@bob/video/1', hashtags: [null, 'tee'] })!
    expect(a).toMatchObject({ key: 'tiktok:1', author: 'bob', authorFollowers: 5, thumb: 'https://x/c.jpeg', hashtags: ['tee'], metrics: { views: 10, saves: 3 } })
    expect(normalizeTikTokSearch({ id: '1', views: 10, postPage: 'https://www.tiktok.com/@bob/photo/1' })).toBeNull()
    expect(normalizeTikTokSearch2({ id: '1', plays: 10, author: 'bob', desc: 'tee', createdAt: '2026-11-03T23:32:28Z' })).toMatchObject({ key: 'tiktok:1', author: 'bob', metrics: { views: 10 } })
    expect(normalizeReelsSearch({ shortCode: 'Ab', plays: 10, likes: 0, authorUsername: 'bob' })).toMatchObject({ key: 'instagram:Ab', metrics: { views: 10, likes: null } })
  })
})
