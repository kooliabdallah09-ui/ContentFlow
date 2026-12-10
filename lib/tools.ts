// Every tool in Imalaya, grouped by job. One list feeds the All tools panel,
// the "/" menu in the Home box and anything else that needs the catalog, so
// a new tool only has to be added here.

import { CREATE_OPTIONS } from './create-options'

export type ToolAccess = 'all' | 'influencer' | 'studio' | 'motion' | 'brandLaunch' | 'businessCard'

export interface Tool {
  id: string          // also the "/" command, e.g. /ugc
  href: string
  label: string
  sub: string
  group: 'make' | 'ideas' | 'finish' | 'assets'
  icon: string        // SVG path data, 24x24, stroked
  access?: ToolAccess
}

const cost = (href: string) => CREATE_OPTIONS.find(o => o.href === href)?.cost

export const TOOL_GROUPS: { id: Tool['group']; label: string }[] = [
  { id: 'make', label: 'Make' },
  { id: 'ideas', label: 'Find ideas' },
  { id: 'finish', label: 'Finish and post' },
  { id: 'assets', label: 'Your assets' },
]

export const TOOLS: Tool[] = [
  { id: 'ugc', href: '/generate/ugc', label: 'UGC video ad', sub: cost('/generate/ugc') ?? 'A creator presents it', group: 'make', icon: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 17h2' },
  { id: 'image', href: '/generate/image', label: 'Product photos', sub: cost('/generate/image') ?? 'Studio and lifestyle', group: 'make', icon: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 15l5-5 4 4 3-3 6 6' },
  { id: 'video', href: '/generate/video', label: 'Video from a prompt', sub: cost('/generate/video') ?? 'Any scene', group: 'make', icon: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM22 8l-6 4 6 4z' },
  { id: 'voice', href: '/generate/voice', label: 'Voiceover', sub: cost('/generate/voice') ?? '30+ languages', group: 'make', icon: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM5 10a7 7 0 0 0 14 0M12 19v3' },
  { id: 'hooks', href: '/generate/hooks', label: 'Hook batch', sub: '10 openings to test', group: 'make', icon: 'M4 6h16M4 12h10M4 18h7' },
  { id: 'social', href: '/generate/social', label: 'Captions and posts', sub: cost('/generate/social') ?? 'Text for each network', group: 'make', icon: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' },
  { id: 'motion', href: '/generate/motion', label: 'Motion ads', sub: 'Animated product ads', group: 'make', icon: 'M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z', access: 'motion' },
  { id: 'card', href: '/generate/business-card', label: 'Business card', sub: 'Print-ready', group: 'make', icon: 'M3 6h18v12H3zM7 10h6M7 14h4', access: 'businessCard' },

  { id: 'spy', href: '/watchlist', label: 'Spy', sub: 'Ads that keep running', group: 'ideas', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' },
  { id: 'teardown', href: '/generate/teardown', label: 'Ad teardown', sub: 'Free, no credits', group: 'ideas', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5' },
  { id: 'ask', href: '/ask', label: 'Ask Imalaya', sub: 'Chat about ideas and the app', group: 'ideas', icon: 'M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z' },

  { id: 'edit', href: '/editor', label: 'Video editor', sub: 'Trim, captions, music', group: 'finish', icon: 'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12' },
  { id: 'campaign', href: '/campaigns', label: 'Campaigns', sub: cost('/campaigns') ?? 'A month, planned', group: 'finish', icon: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 9h18M8 2v4M16 2v4' },
  { id: 'planner', href: '/planner', label: 'Planner', sub: 'Your posting calendar', group: 'finish', icon: 'M3 4h18v17H3zM3 9h18M8 13h3M8 17h6' },
  { id: 'results', href: '/analytics', label: 'Results', sub: 'Views and spend', group: 'finish', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },

  { id: 'library', href: '/library', label: 'Library', sub: 'Everything you made', group: 'assets', icon: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
  { id: 'brand', href: '/settings/brand', label: 'Brand kit', sub: 'Logo, colours, voice', group: 'assets', icon: 'M12 22a10 10 0 1 1 10-10c0 2.2-1.6 3.5-3.5 3.5H16a2 2 0 0 0-1.4 3.4A2 2 0 0 1 12 22z' },
  { id: 'products', href: '/generate/products', label: 'Products', sub: 'Product shots and videos', group: 'assets', icon: 'M20.6 9L12 2 3.4 9 12 22z', access: 'influencer' },
  { id: 'creators', href: '/influencers', label: 'Creators', sub: 'Your AI faces', group: 'assets', icon: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0', access: 'influencer' },
  { id: 'scenes', href: '/scenes', label: 'Scenes', sub: 'Reusable places', group: 'assets', icon: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 15l5-5 4 4', access: 'influencer' },
  { id: 'studio', href: '/studio', label: 'Studio', sub: 'Creative chat', group: 'assets', icon: 'M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z', access: 'studio' },
  { id: 'launch', href: '/brand-launch', label: 'Brand launch', sub: 'Launch kit', group: 'assets', icon: 'M5 19l4-4M14 4l6 6-9 9H5v-6z', access: 'brandLaunch' },
]

// Event that opens the All tools panel from anywhere.
export const OPEN_TOOLS_EVENT = 'imalaya:open-tools'
export function openAllTools() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_TOOLS_EVENT))
}
