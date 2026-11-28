interface InstagramPublishParams {
  accessToken: string
  caption: string
  imageUrl?: string
  videoUrl?: string
}

// Instagram API with Instagram Login. v18.0 has been retired; keep this on a
// supported Graph API version.
const IG_API = 'https://graph.instagram.com/v25.0'

// Video containers are processed asynchronously: publishing before the
// container reports FINISHED fails. Poll every 5s, give up after ~4 min
// (the publish route allows 300s).
const IG_POLL_INTERVAL_MS = 5_000
const IG_POLL_MAX_MS = 240_000

async function waitForContainer(containerId: string, accessToken: string) {
  const deadline = Date.now() + IG_POLL_MAX_MS
  while (Date.now() < deadline) {
    const res = await fetch(
      `${IG_API}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
    )
    const data = await res.json()
    const code = data.status_code as string | undefined
    if (code === 'FINISHED') return
    if (code === 'ERROR' || code === 'EXPIRED') {
      throw new Error(`Instagram could not process the video (${data.status || code})`)
    }
    if (!res.ok && data.error) throw new Error(data.error.message || 'Failed to check Instagram upload status')
    await new Promise(r => setTimeout(r, IG_POLL_INTERVAL_MS))
  }
  throw new Error('Instagram is still processing the video. Try publishing again in a few minutes.')
}

export async function publishToInstagram(params: InstagramPublishParams) {
  const { accessToken, caption, imageUrl, videoUrl } = params

  if (!imageUrl && !videoUrl) {
    throw new Error('Instagram requires an image or video. Generate an image first, then publish.')
  }

  try {
    // Step 1: create the media container. Videos publish as Reels: the old
    // VIDEO media type was retired by Meta on 2023-11-09. Prefer the video
    // when both are present, since it is the main asset.
    const isVideo = !!videoUrl
    const containerBody: Record<string, unknown> = isVideo
      ? { media_type: 'REELS', video_url: videoUrl, share_to_feed: true, caption, access_token: accessToken }
      : { image_url: imageUrl, caption, access_token: accessToken }

    const createMediaResponse = await fetch(`${IG_API}/me/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(containerBody),
    })
    const mediaData = await createMediaResponse.json()
    if (!mediaData.id) {
      throw new Error(mediaData.error?.message || 'Failed to create media')
    }

    // Step 2: wait for video processing.
    if (isVideo) await waitForContainer(mediaData.id, accessToken)

    // Step 3: publish.
    const publishResponse = await fetch(`${IG_API}/me/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: mediaData.id, access_token: accessToken }),
    })
    const publishData = await publishResponse.json()
    if (!publishData.id) {
      throw new Error(publishData.error?.message || 'Failed to publish media')
    }

    return {
      success: true,
      postId: publishData.id,
      platform: 'instagram',
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    return {
      success: false,
      error: errorMessage,
      platform: 'instagram',
    }
  }
}

export async function publishToFacebook(params: {
  accessToken: string
  pageId: string
  caption: string
  imageUrl?: string
  videoUrl?: string
}) {
  const { accessToken, pageId, caption, imageUrl, videoUrl } = params

  try {
    const postData: Record<string, string> = {
      message: caption,
      access_token: accessToken,
    }

    if (imageUrl) postData.picture = imageUrl
    if (videoUrl) postData.video_url = videoUrl

    const response = await fetch(
      `https://graph.facebook.com/v25.0/${pageId}/feed`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(postData),
      }
    )

    const data = await response.json()

    if (!data.id) {
      throw new Error(data.error?.message || 'Failed to publish to Facebook')
    }

    return {
      success: true,
      postId: data.id,
      platform: 'facebook',
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    return {
      success: false,
      error: errorMessage,
      platform: 'facebook',
    }
  }
}
