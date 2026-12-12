'use client'

// Library: everything the user made. Cards take the video's real shape,
// filters split ready / rendering, failed renders fold into one line, and
// the preview shows the video next to its actions.

import { useEffect, useState } from 'react'
import { RENDERS_CHANGED } from '@/lib/useRenderWatcher'
import { editorLink } from '@/lib/video-url'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { getSupabase } from '@/lib/auth'
import { showError, showSuccess } from '@/lib/notifications'
import { ugcPackageCost } from '@/lib/ugc-pricing'
import { TikTokPostModal } from '@/components/TikTokPostModal'

interface LibraryItem {
  id: string
  name?: string
  content_type: string
  storage_url: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata: any
  credit_cost: number
  created_at: string
  status: string
}

type Filter = 'all' | 'ready' | 'rendering'

function getVideoTitle(item: LibraryItem): string {
  if (item.name && item.name !== 'Video' && item.name !== 'unknown') return item.name
  if (item.metadata?.title) return String(item.metadata.title)
  const src = item.metadata?.source
  if (src === 'ugc') return 'UGC video'
  if (src === 'video') return 'AI video'
  if (src === 'podcast-ad') return 'Podcast ad'
  if (src === 'screen-demo') return 'Screen demo'
  if (src === 'scroll-stop') return 'Scroll-stop hook'
  if (src === 'editor') return 'Editor export'
  return item.metadata?.productName || item.metadata?.prompt?.slice(0, 40) || 'Video'
}

function kindLabel(item: LibraryItem): string {
  const src = item.metadata?.source
  if (src === 'ugc') return 'UGC'
  if (src === 'editor') return 'Edited'
  if (src === 'screen-demo') return 'Demo'
  if (src === 'podcast-ad') return 'Podcast'
  if (src === 'scroll-stop') return 'Hook'
  return 'Video'
}

function when(iso: string) {
  const d = new Date(iso)
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days < 1) return 'Today'
  if (days < 2) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

// The box starts at 9:16 and takes the video's real shape once it loads.
function fitBox(el: HTMLElement, w: number, h: number) {
  if (w > 0 && h > 0 && el.parentElement) el.parentElement.style.aspectRatio = `${w} / ${h}`
}

const I = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  down: 'M12 4v12M6 10l6 6 6-6M4 20h16',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  edit: 'M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  x: 'M18 6L6 18M6 6l12 12',
  check: 'M5 12l5 5 9-10',
  play: 'M7 4l13 8-13 8z',
  plus: 'M12 5v14M5 12h14',
  chev: 'M9 6l6 6-6 6',
  hq: 'M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z',
}
const Svg = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
)

const DEMO = 'https://hqtlrfpzgrflbnkxxvhm.supabase.co/storage/v1/object/public/ugc-assets/demo/'

export default function LibraryPage() {
  const searchParams = useSearchParams()
  const campaignId = searchParams?.get('campaign') ?? null
  const [items, setItems] = useState<LibraryItem[]>([])
  const [tiktokItem, setTiktokItem] = useState<LibraryItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [showFailed, setShowFailed] = useState(false)
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set())
  const [previewItem, setPreviewItem] = useState<LibraryItem | null>(null)
  const [campaignName, setCampaignName] = useState<string | null>(null)
  const [campaignAssetIds, setCampaignAssetIds] = useState<Set<string> | null>(null)

  // Remake a Draft ad in full quality, reusing its script and starting frame.
  const [remaking, setRemaking] = useState<string | null>(null)
  const remakeFull = async (item: LibraryItem) => {
    const m = item.metadata ?? {}
    const duration = Number(m.duration) || 5
    const cost = ugcPackageCost(duration, m.resolution === '480p' ? '480p' : '720p')
    if (!window.confirm(`Remake this ad in full quality for ${cost} credits?`)) return
    setRemaking(item.id)
    try {
      const supabase = getSupabase()
      const { data: sess } = supabase ? await supabase.auth.getSession() : { data: null }
      const token = sess?.session?.access_token
      if (!token) throw new Error('Please sign in again')
      const res = await fetch('/api/ugc/animate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          selectedFrameUrl: m.selectedFrameUrl,
          script: m.script,
          ugcType: 'image-with-voiceover',
          duration,
          productName: m.productName,
          productDescription: m.productDescription,
          benefits: m.benefits,
          callToAction: m.callToAction || 'Shop now',
          avatarGender: 'Female',
          language: m.language || 'English',
          aspect: m.aspect || 'portrait',
          resolution: m.resolution === '480p' ? '480p' : '720p',
          engine: 'seedance-2',
          onScreen: m.onScreen,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not start the full-quality render')
      showSuccess('Full-quality render started', 'It will appear in your Library when it finishes.')
      fetchLibrary()
    } catch (err) {
      showError('Remake failed', err instanceof Error ? err.message : 'Try again')
    } finally {
      setRemaking(null)
    }
  }

  // `quiet` refreshes in place, without blanking the page.
  const fetchLibrary = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true)
      const supabase = getSupabase()
      if (!supabase) { setLoading(false); return }

      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData?.session?.access_token) { setLoading(false); return }

      const response = await fetch('/api/library', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      })

      if (response.ok) {
        const data = await response.json()
        setItems(data.items ?? [])
      } else {
        // Surface the real HTTP status + body so failures aren't opaque.
        const raw = await response.text().catch(() => '')
        let msg = `Library returned ${response.status}`
        try {
          const j = raw ? JSON.parse(raw) : null
          if (j?.error) msg = `Library: ${j.error} (${response.status})`
        } catch { /* raw isn't JSON */ }
        console.error('[library] fetch failed:', response.status, raw)
        showError(msg)
      }
    } catch (err) {
      console.error('Failed to fetch library:', err)
      showError('Failed to load library', err instanceof Error ? err.message : 'Network error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    // Settle any render still marked "generating" (finished, or dead and
    // refunded), then load the library so it shows the true state.
    void (async () => {
      try {
        const supabase = getSupabase()
        const { data: sess } = supabase ? await supabase.auth.getSession() : { data: null }
        const token = sess?.session?.access_token
        if (token) {
          await fetch('/api/ugc/renders/reconcile', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => null)
        }
      } finally {
        fetchLibrary()
      }
    })()
    // A render finished while the page is open (see useRenderWatcher).
    const refresh = () => { void fetchLibrary(true) }
    window.addEventListener(RENDERS_CHANGED, refresh)
    return () => window.removeEventListener(RENDERS_CHANGED, refresh)
  }, [])

  useEffect(() => {
    if (!campaignId) { setCampaignName(null); setCampaignAssetIds(null); return }
    void (async () => {
      try {
        const supabase = getSupabase()
        if (!supabase) return
        const { data: sess } = await supabase.auth.getSession()
        const token = sess?.session?.access_token
        if (!token) return
        const res = await fetch(`/api/campaigns/${campaignId}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) { showError('Failed to load campaign'); return }
        const data = await res.json()
        setCampaignName(data?.campaign?.name ?? 'Campaign')
        const ids = new Set<string>(
          (data?.shots ?? [])
            .map((s: { library_asset_id: string | null }) => s.library_asset_id)
            .filter((id: string | null): id is string => !!id)
        )
        setCampaignAssetIds(ids)
      } catch (err) {
        console.error('Failed to load campaign filter:', err)
      }
    })()
  }, [campaignId])

  useEffect(() => {
    if (!previewItem) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPreviewItem(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewItem])

  const matching = items.filter((item) => {
    const q = searchTerm.toLowerCase()
    const title = getVideoTitle(item).toLowerCase()
    const matchesSearch = !q ||
      title.includes(q) ||
      item.metadata?.prompt?.toLowerCase().includes(q) ||
      item.metadata?.productName?.toLowerCase().includes(q)
    const matchesCampaign = !campaignId || (campaignAssetIds?.has(item.id) ?? false)
    return matchesSearch && matchesCampaign
  })
  const ready = matching.filter(i => i.status === 'completed')
  const rendering = matching.filter(i => i.status !== 'completed' && i.status !== 'failed')
  const failed = matching.filter(i => i.status === 'failed')
  const refunded = failed.reduce((n, i) => n + (i.credit_cost || 0), 0)
  const visible = filter === 'ready' ? ready : filter === 'rendering' ? rendering : [...rendering, ...ready]

  const toggle = (id: string) => setSelectedItems(prev => {
    const s = new Set(prev)
    if (s.has(id)) s.delete(id); else s.add(id)
    return s
  })

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this video?')) return
    try {
      const supabase = getSupabase()
      if (!supabase) return
      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData?.session?.access_token) return

      const response = await fetch(`/api/library/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      })

      if (response.ok) {
        setItems(prev => prev.filter(item => item.id !== id))
        setSelectedItems(prev => { const s = new Set(prev); s.delete(id); return s })
        setPreviewItem(null)
        showSuccess('Video deleted')
      } else {
        showError('Failed to delete video')
      }
    } catch {
      showError('Failed to delete video')
    }
  }

  const bulkDelete = async (ids: string[]) => {
    if (!ids.length) return
    if (!confirm(`Delete ${ids.length} ${ids.length === 1 ? 'video' : 'videos'}?`)) return
    try {
      const supabase = getSupabase()
      if (!supabase) return
      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData?.session?.access_token) return

      const response = await fetch('/api/library/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify({ ids }),
      })

      if (response.ok) {
        const gone = new Set(ids)
        setItems(prev => prev.filter(item => !gone.has(item.id)))
        setSelectedItems(new Set())
        showSuccess(`${ids.length} ${ids.length === 1 ? 'video' : 'videos'} deleted`)
      } else {
        showError('Failed to delete videos')
      }
    } catch {
      showError('Failed to delete videos')
    }
  }

  const canRemake = (item: LibraryItem) => item.metadata?.engine === 'seedance-mini' && item.metadata?.selectedFrameUrl && item.metadata?.script
  const remakeCost = (item: LibraryItem) => ugcPackageCost(Number(item.metadata?.duration) || 5, item.metadata?.resolution === '480p' ? '480p' : '720p')
  const script = previewItem && typeof previewItem.metadata?.script === 'string' ? previewItem.metadata.script as string : null
  const selecting = selectedItems.size > 0

  return (
    <div className="content lb">
      <div className="lb-head">
        <div>
          <h1>Library</h1>
          {!loading && <p>{ready.length} {ready.length === 1 ? 'video' : 'videos'}{rendering.length ? ` · ${rendering.length} rendering` : ''}</p>}
        </div>
        <Link href="/dashboard" className="lb-new"><Svg d={I.plus} size={15} />New ad</Link>
      </div>

      {campaignId && (
        <div className="lb-campaign">
          <span>Campaign: <b>{campaignName ?? '…'}</b></span>
          <Link href="/library">Show all</Link>
        </div>
      )}

      <div className="lb-bar">
        <div className="lb-tabs" role="tablist">
          {([['all', 'All', ready.length + rendering.length], ['ready', 'Ready', ready.length], ['rendering', 'Rendering', rendering.length]] as const).map(([id, label, n]) => (
            <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>
              {label}{n > 0 && <span>{n}</span>}
            </button>
          ))}
        </div>
        <label className="lb-search">
          <Svg d={I.search} size={15} />
          <input type="search" placeholder="Search" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} aria-label="Search videos" />
        </label>
      </div>

      {failed.length > 0 && (
        <div className="lb-failed">
          <button type="button" className="lb-failed-row" onClick={() => setShowFailed(s => !s)} aria-expanded={showFailed}>
            <span className="lb-dot" />
            <span><b>{failed.length} {failed.length === 1 ? 'render' : 'renders'} failed</b>{refunded > 0 ? ` · ${refunded.toLocaleString()} credits refunded` : ' · no credits charged'}</span>
            <span className="lb-sp" />
            <span className="lb-link">{showFailed ? 'Hide' : 'Show'}</span>
          </button>
          {showFailed && (
            <div className="lb-failed-list">
              {failed.map(f => (
                <div key={f.id} className="lb-failed-item">
                  <span>{getVideoTitle(f)}</span>
                  <small>{when(f.created_at)}{f.credit_cost > 0 ? ` · ${f.credit_cost} cr refunded` : ''}</small>
                  <span className="lb-sp" />
                  <Link href="/dashboard">Try again</Link>
                </div>
              ))}
              <button type="button" className="lb-clear" onClick={() => bulkDelete(failed.map(f => f.id))}>Clear failed</button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="lb-grid">
          {Array.from({ length: 5 }).map((_, i) => <div key={i} className="lb-card"><div className="lb-media lb-skel" /></div>)}
        </div>
      ) : visible.length === 0 ? (
        <div className="lb-empty">
          <div className="lb-empty-media"><video src={`${DEMO}ugc-1.mp4`} muted autoPlay loop playsInline /></div>
          <div>
            <b>{searchTerm ? `Nothing matches “${searchTerm}”` : campaignId ? 'No videos from this campaign yet' : filter === 'rendering' ? 'Nothing rendering' : 'Your ads will live here'}</b>
            <p>{searchTerm ? 'Try another word.' : campaignId ? 'Open the campaign’s shots to make them.' : 'Everything you make lands here, ready to download, edit or post.'}</p>
            {!searchTerm && !campaignId && <Link href="/dashboard" className="lb-new">Make your first ad</Link>}
          </div>
        </div>
      ) : (
        <div className={`lb-grid${selecting ? ' selecting' : ''}`}>
          {visible.map(item => item.status !== 'completed' ? (
            <div key={item.id} className="lb-card">
              <div className="lb-media lb-wait">
                <div className="lb-spin" />
                <b>Rendering</b>
                <small>Keeps going if you leave</small>
              </div>
              <div className="lb-meta"><b>{getVideoTitle(item)}</b><small>Started {when(item.created_at).toLowerCase()}</small></div>
            </div>
          ) : (
            <div key={item.id} className={`lb-card${selectedItems.has(item.id) ? ' sel' : ''}`}>
              <button type="button" className="lb-media" onClick={() => selecting ? toggle(item.id) : setPreviewItem(item)} aria-label={`Open ${getVideoTitle(item)}`}>
                <video
                  src={`${item.storage_url}${item.storage_url.includes('#') ? '' : '#t=0.1'}`}
                  preload="metadata"
                  muted
                  loop
                  playsInline
                  onLoadedMetadata={e => fitBox(e.currentTarget, e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
                  onMouseEnter={e => { e.currentTarget.play().catch(() => {}) }}
                  onMouseLeave={e => { e.currentTarget.pause(); e.currentTarget.currentTime = 0.1 }}
                />
                <span className="lb-kind">{kindLabel(item)}</span>
              </button>
              <button type="button" className="lb-check" role="checkbox" aria-checked={selectedItems.has(item.id)} aria-label="Select" onClick={() => toggle(item.id)}>
                <Svg d={I.check} size={12} />
              </button>
              <div className="lb-meta">
                <b title={getVideoTitle(item)}>{getVideoTitle(item)}</b>
                <small>{when(item.created_at)}{item.credit_cost > 0 ? ` · ${item.credit_cost} cr` : ''}</small>
                <div className="lb-acts">
                  <button type="button" onClick={() => setTiktokItem(item)}>Post</button>
                  <Link href={editorLink(item.storage_url, item.id)}>{item.metadata?.onScreen ? 'Add text' : 'Edit'}</Link>
                  <a href={item.storage_url} download aria-label="Download"><Svg d={I.down} size={14} /></a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {selecting && (
        <div className="lb-selbar" role="toolbar" aria-label="Selection">
          <b>{selectedItems.size} selected</b>
          <button type="button" onClick={() => setSelectedItems(new Set(ready.map(i => i.id)))}>Select all</button>
          <span className="lb-sp" />
          <button type="button" className="lb-danger" onClick={() => bulkDelete(Array.from(selectedItems))}><Svg d={I.trash} size={14} />Delete</button>
          <button type="button" onClick={() => setSelectedItems(new Set())} aria-label="Clear selection"><Svg d={I.x} size={14} /></button>
        </div>
      )}

      {tiktokItem && <TikTokPostModal item={tiktokItem} onClose={() => setTiktokItem(null)} />}

      {previewItem && (
        <div className="lb-scrim" onClick={() => setPreviewItem(null)}>
          <div className="lb-pv" role="dialog" aria-modal="true" aria-label={getVideoTitle(previewItem)} onClick={e => e.stopPropagation()}>
            <div className="lb-pv-video">
              <video src={previewItem.storage_url} controls autoPlay playsInline />
            </div>
            <div className="lb-pv-side">
              <div className="lb-pv-top">
                <div>
                  <h2>{getVideoTitle(previewItem)}</h2>
                  <small>{kindLabel(previewItem)} · {when(previewItem.created_at)}{previewItem.credit_cost > 0 ? ` · ${previewItem.credit_cost} credits` : ''}</small>
                </div>
                <button type="button" className="lb-x" onClick={() => setPreviewItem(null)} aria-label="Close"><Svg d={I.x} /></button>
              </div>
              <div className="lb-pv-acts">
                <button type="button" className="lb-primary" onClick={() => { setTiktokItem(previewItem); setPreviewItem(null) }}><Svg d={I.send} size={15} />Post to TikTok</button>
                <a href={previewItem.storage_url} download className="lb-row"><Svg d={I.down} size={15} />Download</a>
                <Link href={editorLink(previewItem.storage_url, previewItem.id)} className="lb-row"><Svg d={I.edit} size={15} />{previewItem.metadata?.onScreen ? 'Edit: its on-screen text is ready' : 'Edit: trim, captions, music'}</Link>
                {canRemake(previewItem) && (
                  <button type="button" className="lb-row" disabled={remaking === previewItem.id} onClick={() => void remakeFull(previewItem)}>
                    <Svg d={I.hq} size={15} />{remaking === previewItem.id ? 'Starting…' : `Remake in full quality · ${remakeCost(previewItem)} cr`}
                  </button>
                )}
              </div>
              {script && (
                <div className="lb-script">
                  <small>Script</small>
                  <p>{script}</p>
                </div>
              )}
              <span className="lb-sp" />
              <button type="button" className="lb-del" onClick={() => handleDelete(previewItem.id)}><Svg d={I.trash} size={14} />Delete</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .lb { max-width: 1200px; margin: 0 auto; width: 100%; padding-bottom: 96px !important; }
        .lb-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
        .lb-head h1 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.03em; }
        .lb-head p { margin: 4px 0 0; font-size: 13.5px; color: var(--ink-mute); }
        .lb-new { height: 36px; padding: 0 14px; border-radius: 9px; background: var(--ink); color: var(--on-ink) !important; display: inline-flex; align-items: center; gap: 7px; font-size: 13.5px; font-weight: 500; white-space: nowrap; }
        .lb-new:hover { opacity: .88; }
        .lb-campaign { margin-top: 18px; display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; font-size: 13.5px; background: var(--surface); }
        .lb-campaign b { font-weight: 500; }
        .lb-campaign a { font-size: 13px; color: var(--ink-3); text-decoration: underline; text-underline-offset: 3px; }

        .lb-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 22px 0 18px; }
        .lb-tabs { display: flex; gap: 4px; padding: 3px; border-radius: 10px; background: var(--surface-2); }
        .lb-tabs button { height: 30px; padding: 0 12px; border: 0; border-radius: 7px; background: none; font: inherit; font-size: 13px; color: var(--ink-3); display: flex; align-items: center; gap: 6px; cursor: pointer; white-space: nowrap; }
        .lb-tabs button span { font-size: 11.5px; color: var(--ink-mute); }
        .lb-tabs button.on { background: var(--surface); color: var(--ink); font-weight: 500; box-shadow: var(--shadow-sm); }
        .lb-search { height: 36px; width: 240px; display: flex; align-items: center; gap: 8px; padding: 0 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--ink-mute); }
        .lb-search:focus-within { border-color: var(--ink-dim); }
        .lb-search input { flex: 1; min-width: 0; border: 0 !important; outline: 0 !important; box-shadow: none !important; background: none; font: inherit; font-size: 13.5px; color: var(--ink); padding: 0; }

        .lb-failed { margin-bottom: 18px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; }
        .lb-failed-row { width: 100%; display: flex; align-items: center; gap: 10px; padding: 11px 14px; border: 0; background: none; font: inherit; font-size: 13.5px; color: var(--ink-3); text-align: left; cursor: pointer; }
        .lb-failed-row b { color: var(--ink); font-weight: 500; }
        .lb-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--danger); flex: none; }
        .lb-sp { flex: 1; }
        .lb-link { font-size: 13px; color: var(--ink-3); }
        .lb-failed-list { border-top: 1px solid var(--border); padding: 6px 14px 12px; }
        .lb-failed-item { display: flex; align-items: center; gap: 10px; padding: 8px 0; font-size: 13.5px; border-bottom: 1px solid var(--border); }
        .lb-failed-item small { color: var(--ink-mute); font-size: 12.5px; }
        .lb-failed-item a { font-size: 13px; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
        .lb-clear { margin-top: 10px; border: 0; background: none; padding: 0; font: inherit; font-size: 13px; color: var(--ink-3); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
        .lb-clear:hover { color: var(--danger); }

        .lb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 22px 16px; align-items: start; }
        .lb-card { position: relative; min-width: 0; }
        .lb-media { position: relative; display: block; width: 100%; padding: 0; border: 0; aspect-ratio: 9 / 16; border-radius: 12px; overflow: hidden; background: var(--surface-2); cursor: pointer; }
        .lb-media video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
        .lb-card.sel .lb-media { outline: 2px solid var(--ink); outline-offset: 2px; }
        .lb-kind { position: absolute; left: 8px; bottom: 8px; font-size: 11px; padding: 2px 7px; border-radius: 6px; background: var(--surface); color: var(--ink-2); }
        .lb-check { position: absolute; top: 8px; left: 8px; width: 22px; height: 22px; border-radius: 6px; border: 1.5px solid rgba(255,255,255,.9); background: rgba(0,0,0,.25); color: transparent; display: grid; place-items: center; cursor: pointer; opacity: 0; transition: opacity .15s; padding: 0; }
        .lb-card:hover .lb-check, .lb-grid.selecting .lb-check, .lb-check:focus-visible { opacity: 1; }
        .lb-check[aria-checked="true"] { background: var(--ink); border-color: var(--ink); color: var(--on-ink); }
        .lb-meta { padding: 10px 2px 0; }
        .lb-meta b { display: block; font-size: 13.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .lb-meta small { display: block; font-size: 12px; color: var(--ink-mute); margin-top: 2px; }
        .lb-acts { display: flex; gap: 6px; margin-top: 9px; }
        .lb-acts > * { height: 28px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--border); background: var(--surface); font: inherit; font-size: 12.5px; color: var(--ink-2); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
        .lb-acts > *:hover { border-color: var(--border-strong); color: var(--ink); }
        .lb-acts > *:first-child { background: var(--ink); color: var(--on-ink); border-color: var(--ink); }
        .lb-acts > *:first-child:hover { opacity: .88; color: var(--on-ink); }
        .lb-acts a[download] { width: 28px; padding: 0; margin-left: auto; }
        .lb-wait { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; cursor: default; text-align: center; padding: 12px; }
        .lb-wait b { font-size: 13px; font-weight: 500; color: var(--ink); margin-top: 8px; }
        .lb-wait small { font-size: 12px; color: var(--ink-mute); }
        .lb-spin { width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--border-strong); border-top-color: var(--ink); animation: lb-spin .9s linear infinite; }
        @keyframes lb-spin { to { transform: rotate(360deg); } }
        .lb-skel { cursor: default; animation: lb-fade 1.4s ease-in-out infinite alternate; }
        @keyframes lb-fade { to { opacity: .5; } }

        .lb-empty { display: flex; gap: 20px; align-items: center; padding: 20px; border: 1px dashed var(--border-strong); border-radius: 14px; }
        .lb-empty-media { width: 84px; aspect-ratio: 9 / 16; border-radius: 9px; overflow: hidden; flex: none; background: var(--surface-2); }
        .lb-empty-media video { width: 100%; height: 100%; object-fit: cover; display: block; }
        .lb-empty b { display: block; font-size: 15px; font-weight: 600; }
        .lb-empty p { margin: 4px 0 14px; font-size: 13.5px; color: var(--ink-3); }

        .lb-selbar { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 40; display: flex; align-items: center; gap: 6px; padding: 6px 6px 6px 16px; min-width: 340px; border-radius: 12px; background: var(--ink); color: var(--on-ink); box-shadow: var(--shadow-lg); font-size: 13.5px; }
        .lb-selbar b { font-weight: 500; margin-right: 6px; }
        .lb-selbar button { height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; font-size: 13px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; opacity: .85; }
        .lb-selbar button:hover { opacity: 1; background: rgba(127,127,127,.18); }
        .lb-selbar .lb-danger { color: #ff8a80; opacity: 1; }

        .lb-scrim { position: fixed; inset: 0; z-index: 60; background: rgba(0,0,0,.55); display: flex; align-items: center; justify-content: center; padding: 24px; }
        .lb-pv { display: flex; max-height: calc(100vh - 48px); width: min(860px, 100%); background: var(--surface); border-radius: 16px; overflow: hidden; box-shadow: var(--shadow-lg); }
        .lb-pv-video { background: #000; display: flex; align-items: center; justify-content: center; flex: 0 0 auto; max-width: 56%; }
        .lb-pv-video video { display: block; max-width: 100%; max-height: calc(100vh - 48px); }
        .lb-pv-side { flex: 1; min-width: 280px; display: flex; flex-direction: column; padding: 20px; overflow-y: auto; }
        .lb-pv-top { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; }
        .lb-pv-top h2 { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -0.02em; }
        .lb-pv-top small { display: block; margin-top: 4px; font-size: 12.5px; color: var(--ink-mute); }
        .lb-x { width: 32px; height: 32px; border-radius: 8px; border: 1px solid var(--border); background: none; color: var(--ink-3); display: grid; place-items: center; cursor: pointer; flex: none; }
        .lb-x:hover { background: var(--hover); color: var(--ink); }
        .lb-pv-acts { display: flex; flex-direction: column; gap: 4px; margin-top: 20px; }
        .lb-primary { height: 40px; border: 0; border-radius: 10px; background: var(--ink); color: var(--on-ink); font: inherit; font-size: 14px; font-weight: 500; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; margin-bottom: 6px; }
        .lb-primary:hover { opacity: .88; }
        .lb-row { height: 38px; padding: 0 10px; border: 0; border-radius: 9px; background: none; font: inherit; font-size: 13.5px; color: var(--ink) !important; display: flex; align-items: center; gap: 10px; cursor: pointer; text-align: left; }
        .lb-row svg { color: var(--ink-3); }
        .lb-row:hover { background: var(--hover); }
        .lb-row:disabled { opacity: .5; cursor: default; }
        .lb-script { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); }
        .lb-script small { font-size: 12px; color: var(--ink-mute); }
        .lb-script p { margin: 6px 0 0; font-size: 13.5px; line-height: 1.55; color: var(--ink-2); white-space: pre-wrap; }
        .lb-del { align-self: flex-start; margin-top: 18px; border: 0; background: none; padding: 6px 0; font: inherit; font-size: 13px; color: var(--ink-3); display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
        .lb-del:hover { color: var(--danger); }
        @media (prefers-reduced-motion: reduce) { .lb-spin, .lb-skel { animation: none; } }

        @media (max-width: 720px) {
          .lb { padding: 16px 16px 140px !important; }
          .lb-head h1 { font-size: 22px; }
          .lb-head p { margin: 0; }
          .lb-head { align-items: center; }
          .lb-bar { flex-direction: column; align-items: stretch; margin: 14px 0; }
          .lb-search { width: 100%; }
          .lb-tabs button { flex: 1; justify-content: center; }
          .lb-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 12px; }
          .lb-check { opacity: 1; }
          .lb-acts > *:nth-child(2) { display: none; }
          .lb-selbar { bottom: calc(86px + env(safe-area-inset-bottom, 0)); min-width: 0; width: calc(100% - 32px); }
          .lb-scrim { padding: 0; align-items: flex-end; }
          .lb-pv { flex-direction: column; border-radius: 16px 16px 0 0; max-height: 92vh; }
          .lb-pv-video { max-width: none; }
          .lb-pv-video video { max-height: 52vh; }
          .lb-pv-side { min-width: 0; padding: 16px 16px calc(16px + env(safe-area-inset-bottom, 0)); }
          .lb-empty { flex-direction: column; align-items: flex-start; }
        }
      `}</style>
    </div>
  )
}
