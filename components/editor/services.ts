// The editor's trips to the server: captions, AI edits, brand details for the
// outro, and saving a finished video to the Library.

import { getSupabase } from '@/lib/auth'
import { accessToken } from '@/lib/video-source'
import { aiOptions, summarize } from '@/lib/editor/ai'
import { cleanOnScreen, type OnScreenText } from '@/lib/on-screen-text'
import { exportSpeech } from '@/lib/editor/export'
import type { LoadedMedia } from '@/lib/editor/media'
import { newId, type Project, type TextItem } from '@/lib/editor/model'
import { DEFAULT_ACCENT, accentFromBrandColors, ctaDefault, displayWebsite, type EndCardProps } from '@/lib/end-card'

async function token() {
  const value = await accessToken()
  if (!value) throw new Error('Sign in to use this')
  return value
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error) throw new Error(data.error || `Something went wrong (${res.status})`)
  return data as T
}

async function upload(blob: Blob, folder: string, ext: string, onProgress?: (percent: number) => void) {
  const { signedUrl, storagePath } = await post<{ signedUrl: string; storagePath: string }>('/api/upload-url', { folder, ext })
  // XHR rather than fetch, for real upload progress.
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', signedUrl)
    xhr.setRequestHeader('Content-Type', blob.type)
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(xhr.status === 413 || /exceeded the maximum|too large/i.test(xhr.responseText) ? 'The video is too big to upload. Export it in 720p, or download it.' : `Upload failed (${xhr.status})`)))
    xhr.onerror = () => reject(new Error('Upload failed'))
    xhr.send(blob)
  })
  return storagePath
}

/** The on-screen text planned for an ad, and the length it was planned for. */
export async function loadOnScreen(adId: string): Promise<{ text: OnScreenText; planned: number | null } | null> {
  const res = await fetch(`/api/library?id=${encodeURIComponent(adId)}`, { headers: { Authorization: `Bearer ${await token()}` } })
  if (!res.ok) throw new Error(`Could not read the ad (${res.status})`)
  const meta = (await res.json()).items?.[0]?.metadata
  const planned = Number(meta?.duration) || null
  const text = cleanOnScreen(meta?.onScreen, planned)
  return text && { text, planned }
}

/** Transcribes what is heard on the timeline into timed text items. */
export async function captionProject(project: Project, media: (id: string) => LoadedMedia | undefined, language: string, onStep: (step: string) => void): Promise<TextItem[]> {
  onStep('Preparing sound…')
  const { blob, seconds } = await exportSpeech(project, media)
  const path = await upload(blob, 'editor-transcribe', 'mp4')
  const supabase = getSupabase()!
  const videoUrl = supabase.storage.from('ugc-assets').getPublicUrl(path).data.publicUrl
  onStep('Writing captions…')
  const data = await post<{ overlays?: Array<{ text: string; start: number; duration: number }> }>('/api/video/transcribe', {
    videoUrl, language: language === 'auto' ? undefined : language, duration: seconds,
  })
  if (!data.overlays?.length) throw new Error('No speech was found')
  return data.overlays.map(o => ({
    id: `cap-${newId()}`, name: o.text, start: o.start, len: o.duration, style: 'highlight', color: null, size: 40, x: 50, y: 76, anim: 'pop',
  }))
}

export async function askForEdit(project: Project, instruction: string): Promise<unknown> {
  const { plan } = await post<{ plan: unknown }>('/api/video/ai-edit', { summary: summarize(project), options: aiOptions(), instruction })
  return plan
}

/** Puts a finished edit in the Library, next to the ads it was made from. */
export async function saveToLibrary(blob: Blob, title: string, onProgress: (percent: number) => void) {
  const path = await upload(blob, 'editor-exports', 'mp4', onProgress)
  onProgress(100)
  const videoUrl = getSupabase()!.storage.from('ugc-assets').getPublicUrl(path).data.publicUrl
  await post('/api/library/save-video', { videoUrl, source: 'editor', title })
}

export async function saveToDrive(blob: Blob, filename: string, onProgress: (percent: number) => void) {
  const storagePath = await upload(blob, 'drive-tmp', 'mp4', onProgress)
  onProgress(100)
  await post('/api/drive/upload', { storagePath, filename })
}

export interface OutroProduct { id: string; name: string; photo_urls: string[]; product_type: 'physical' | 'app' | null; website_url: string | null; last_used_at: string | null }

/** Width / height of an image, so the card can frame it without cropping most of it away. */
export function measureAspect(url: string): Promise<number> {
  return new Promise(resolve => {
    const image = new Image()
    image.onload = () => resolve(image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 1)
    image.onerror = () => resolve(1)
    image.src = url
  })
}

/** First draft of the outro, filled from the brand profile and Product Studio. */
export async function loadOutroDefaults(): Promise<{ products: OutroProduct[]; outro: NonNullable<Project['outro']> }> {
  let brand: { company_name: string | null; unique_value_prop: string | null; brand_colors: string | null; logo_url: string | null } | null = null
  let products: OutroProduct[] = []
  try {
    const supabase = getSupabase()
    const session = (await supabase?.auth.getSession())?.data.session
    if (supabase && session) {
      const [brandRes, productRes] = await Promise.all([
        supabase.from('brand_profiles').select('company_name, unique_value_prop, brand_colors, logo_url').eq('user_id', session.user.id).maybeSingle(),
        fetch('/api/products-studio', { headers: { Authorization: `Bearer ${session.access_token}` } }).then(r => (r.ok ? r.json() : { products: [] })).catch(() => ({ products: [] })),
      ])
      brand = brandRes.data
      products = ((productRes.products ?? []) as OutroProduct[])
        .filter(p => Array.isArray(p.photo_urls) && p.photo_urls.length > 0)
        .sort((a, b) => (b.last_used_at ?? '').localeCompare(a.last_used_at ?? ''))
    }
  } catch (err) {
    console.warn('[editor] outro defaults unavailable', err)
  }
  const product = products[0] ?? null
  const imageUrl = product?.photo_urls[0] ?? null
  const imageKind: EndCardProps['imageKind'] = product?.product_type === 'app' ? 'screenshot' : 'product'
  // The value prop only makes a headline if it's short.
  const uvp = brand?.unique_value_prop?.split(/(?<=[.!?])\s/)[0]?.trim().replace(/\.$/, '') ?? ''
  return {
    products,
    outro: {
      enabled: true,
      productId: product?.id ?? null,
      logoUrl: brand?.logo_url ?? null,
      showLogo: !!brand?.logo_url,
      props: {
        brandName: brand?.company_name ?? '', logoUrl: null, imageUrl, imageKind,
        imageAspect: imageUrl ? await measureAspect(imageUrl) : 1,
        headline: (uvp.length <= 48 ? uvp : '') || product?.name || brand?.company_name || 'See it for yourself',
        offer: '', cta: ctaDefault(imageKind), website: displayWebsite(product?.website_url),
        accent: accentFromBrandColors(brand?.brand_colors) ?? DEFAULT_ACCENT, theme: 'dark',
      },
    },
  }
}
