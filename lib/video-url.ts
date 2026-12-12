// ugc_content.storage_url holds one of two things: a plain https link, or (for
// ads) the whole ad record as JSON, with the finished video at video.videoUrl.
// Anything that plays, downloads, edits or posts a video must go through here.
export function videoUrlOf(storageUrl: unknown): string | undefined {
  if (typeof storageUrl !== 'string') return undefined
  if (/^https?:\/\//.test(storageUrl)) return storageUrl
  try {
    const url = JSON.parse(storageUrl)?.video?.videoUrl
    return typeof url === 'string' && /^https?:\/\//.test(url) ? url : undefined
  } catch {
    return undefined
  }
}
