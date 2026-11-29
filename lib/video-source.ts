// Getting video bytes into the browser and finished videos back out.

import { getSupabase } from '@/lib/auth'

export async function accessToken(): Promise<string | null> {
  const supabase = getSupabase()
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

/**
 * Downloads a video for editing. Tries the host directly, then our same-origin
 * proxy for hosts that don't allow cross-origin reads.
 */
export async function loadVideoBlob(url: string): Promise<Blob> {
  try {
    const direct = await fetch(url)
    if (direct.ok) return await direct.blob()
  } catch { /* blocked by CORS — use the proxy */ }
  if (url.startsWith('blob:')) throw new Error('That video is no longer open. Add it again.')

  const token = await accessToken()
  if (!token) throw new Error('Not signed in')
  const res = await fetch(`/api/proxy-video?url=${encodeURIComponent(url)}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error('Could not download the source video — it may have expired.')
  return res.blob()
}

/** Uploads a finished video to storage and returns its public link. */
export async function saveRenderedVideo(blob: Blob): Promise<string> {
  const supabase = getSupabase()
  const token = await accessToken()
  if (!supabase || !token) throw new Error('Not signed in')
  const res = await fetch('/api/upload-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ folder: 'stitched', ext: 'mp4' }),
  })
  const { signedUrl, storagePath, error } = await res.json()
  if (!res.ok || !signedUrl) throw new Error(error || 'Could not save the video')
  const put = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: blob })
  if (!put.ok) throw new Error(`Upload failed (${put.status})`)
  return supabase.storage.from('ugc-assets').getPublicUrl(storagePath).data.publicUrl
}
