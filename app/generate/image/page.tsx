'use client'

import { NB_PRO_IMAGE_CR, NB_PRO_IMAGE_4K_CR } from '@/lib/image-pricing'
import { useEffect, useState } from 'react'
import { DriveConnectBanner } from '@/components/DriveConnectBanner'
import { getSupabase } from '@/lib/auth'
import { readPrefill } from '@/lib/calendar-prefill'
import { readChatPrefill } from '@/lib/chat-prefill'
import { useCredits } from '@/lib/useCredits'
import { Loader2, Download, Image as ImageIcon, X, Trash2 } from 'lucide-react'
import { useImageDrop } from '@/hooks/useImageDrop'
import { showError, showSuccess } from '@/lib/notifications'
import { canAccessPovStudio } from '@/lib/pov-access'
// GeneratingOverlay intentionally removed from image page — only used for influencer creation and UGC

// Editorial image generator matching the Claude Design export.
// Single composer card with prompt textarea + style chips + ratio + count
// + Generate, followed by a grid of 4 result placeholders that fill in
// as images render. Hits the existing /api/content/generate/image route.

// Smart: Haiku reads the request and writes the full photo prompt.
// Direct: the words go to Nano Banana exactly as typed.
const STYLES = [
  { id: 'realistic', label: 'Smart prompt' },
  { id: 'raw', label: 'Direct prompt' },
]

const IMAGE_MODELS = [
  { id: 'pro' as const, label: 'Nano Banana 3', note: 'best quality' },
  { id: 'nb2' as const, label: 'Fast 1K', note: 'cheaper, smaller picture' },
]

const RATIOS = [
  { id: '1:1',  label: '1:1',  size: '1024x1024' },
  { id: '3:4',  label: '3:4',  size: '768x1024' },
  { id: '4:5',  label: '4:5',  size: '1024x1280' },
  { id: '9:16', label: '9:16', size: '720x1280' },
  { id: '16:9', label: '16:9', size: '1280x720' },
]

const COUNTS = [1, 2, 3, 4]

// Same numbers the server charges (lib/image-pricing).
function perImageCr(model: 'pro' | 'nb2', resolution: '2K' | '4K'): number {
  if (model === 'nb2') return 5
  return resolution === '4K' ? NB_PRO_IMAGE_4K_CR : NB_PRO_IMAGE_CR
}

export default function ImageGeneratorPage() {
  const [prompt, setPrompt] = useState('')
  const [style, setStyle] = useState('realistic')
  const [imgModel, setImgModel] = useState<'pro' | 'nb2'>('pro')
  const [imgResolution, setImgResolution] = useState<'2K' | '4K'>('2K')
  const [ratio, setRatio] = useState(RATIOS[1].id) // default 3:4
  const [count, setCount] = useState<number>(2)
  const [images, setImages] = useState<string[]>([])
  // Persistent gallery — every image ever generated here, like the studios.
  const [gallery, setGallery] = useState<Array<{ url: string; prompt: string }>>([])
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { balance: rawBalance, refresh: refreshCredits } = useCredits()
  const creditBalance = rawBalance ?? 0
  // Reference images — up to 3. Passed to NB so the subject/product carries through.
  const [references, setReferences] = useState<Array<{ base64: string; mimeType: string; preview: string }>>([])
  const MAX_REFS = 3
  const [isAdmin, setIsAdmin] = useState(false)
  const [confirmDeleteUrl, setConfirmDeleteUrl] = useState<string | null>(null)

  useEffect(() => {
    // Campaign → Builder handoff. When arriving from a photo shot on the
    // campaign detail page the URL carries all the shot spec fields — read
    // them and pre-fill the prompt, ratio, and count so the user can hit
    // Generate immediately. Runs BEFORE the calendar/chat fallback so the
    // campaign context wins.
    const qs = new URLSearchParams(window.location.search)
    const campaignId = qs.get('campaign')
    const shotId = qs.get('shot')
    if (campaignId && shotId) {
      const parts: string[] = []
      const formatLabel = qs.get('formatLabel')
      const hook = qs.get('hook')
      const setting = qs.get('setting')
      const visualNotes = qs.get('visualNotes')
      if (formatLabel) parts.push(`${formatLabel} shot.`)
      if (hook) parts.push(hook)
      if (setting) parts.push(`Scene: ${setting}.`)
      if (visualNotes) parts.push(visualNotes)
      if (parts.length > 0) setPrompt(parts.join(' '))
      const aspect = qs.get('aspect')
      if (aspect && RATIOS.some(r => r.id === aspect)) setRatio(aspect)
      return
    }
    const suggestion = readPrefill('image')
    if (suggestion) {
      setPrompt(`${suggestion.title}. ${suggestion.description}`.trim())
      return
    }
    const chat = readChatPrefill()
    if (chat) setPrompt(chat)
  }, [])

  useEffect(() => {
    (async () => {
      const supabase = getSupabase()
      if (!supabase) return
      const { data: sess } = await supabase.auth.getSession()
      const token = sess?.session?.access_token
      if (!token) return
      const email = sess?.session?.user?.email
      if (canAccessPovStudio(email)) setIsAdmin(true)
      try {
        const res = await fetch('/api/content/generate/image', { headers: { Authorization: `Bearer ${token}` } })
        const data = await res.json()
        if (res.ok && Array.isArray(data.images)) setGallery(data.images)
      } catch { /* gallery is best-effort */ }
    })()
  }, [])

  function readReference(file: File): Promise<{ base64: string; mimeType: string; preview: string } | null> {
    const maxBytes = isAdmin ? 20 * 1024 * 1024 : 5 * 1024 * 1024
    const maxLabel = isAdmin ? '20MB' : '5MB'
    if (file.size > maxBytes) { setError(`Reference image must be under ${maxLabel}`); return Promise.resolve(null) }
    return new Promise(resolve => {
      const reader = new FileReader()
      reader.onerror = () => resolve(null)
      reader.onload = ev => {
        const result = ev.target?.result as string
        const preview = result
        const img = new Image()
        img.onerror = () => resolve(null)
        img.onload = () => {
          const MAX = 1280
          let { width, height } = img
          if (width > MAX || height > MAX) {
            if (width > height) { height = Math.round(height * MAX / width); width = MAX }
            else { width = Math.round(width * MAX / height); height = MAX }
          }
          const canvas = document.createElement('canvas')
          canvas.width = width; canvas.height = height
          canvas.getContext('2d')!.drawImage(img, 0, 0, width, height)
          const resized = canvas.toDataURL('image/jpeg', 0.88)
          resolve({ base64: resized.split(',')[1] ?? '', mimeType: 'image/jpeg', preview })
        }
        img.src = result
      }
      reader.readAsDataURL(file)
    })
  }

  // One file at a time, so the references keep the order they were picked
  // in. Read in parallel, whichever decoded first landed first — so "image 1"
  // in the prompt could be a different photo from image 1 sent to the model.
  async function addReferences(files: File[]) {
    for (const file of files) {
      const ref = await readReference(file)
      if (ref) setReferences(prev => (prev.length >= MAX_REFS ? prev : [...prev, ref]))
    }
  }
  const referenceDrop = useImageDrop({
    multiple: true,
    onFiles: files => { void addReferences(files.slice(0, MAX_REFS - references.length)) },
    disabled: loading,
  })

  const totalCost = count * perImageCr(imgModel, imgResolution)
  const canGenerate = prompt.trim().length >= 5 && creditBalance >= totalCost

  async function deleteImage(url: string) {
    setGallery(g => g.filter(img => img.url !== url))
    if (lightbox === url) setLightbox(null)
    try {
      const supabase = getSupabase()
      if (!supabase) return
      const { data: sess } = await supabase.auth.getSession()
      const token = sess?.session?.access_token
      if (!token) return
      await fetch('/api/content/generate/image', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url }),
      })
    } catch { /* best-effort */ }
  }

  async function generate() {
    if (!canGenerate || loading) return
    setLoading(true)
    setError('')
    setImages([])
    try {
      const supabase = getSupabase()
      if (!supabase) throw new Error('Auth not ready')
      const { data: sess } = await supabase.auth.getSession()
      const token = sess?.session?.access_token
      if (!token) throw new Error('Not signed in')

      const size = RATIOS.find(r => r.id === ratio)?.size ?? '1024x1024'

      const res = await fetch('/api/content/generate/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          prompt: prompt.trim(),
          understand: true, // the server skips this for "Direct prompt"
          style,
          model: imgModel,
          resolution: imgResolution,
          ratio,
          size,
          quantity: count,
          userRefImages: references.length > 0 ? references.map(r => ({ base64: r.base64, mimeType: r.mimeType })) : undefined,
        }),
      })
      const text = await res.text()
      let data: Record<string, unknown>
      try { data = JSON.parse(text) } catch { throw new Error(text.slice(0, 120) || 'Generation failed') }
      if (!res.ok) throw new Error((data.error as string) || 'Generation failed')

      const fresh: string[] = Array.isArray(data.images) ? data.images : []
      setImages(fresh)
      setGallery(g => [...fresh.map(url => ({ url, prompt: prompt.trim() })), ...g])
      refreshCredits()
      showSuccess('Images ready', `${count} image${count > 1 ? 's' : ''} generated`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Generation failed'
      setError(msg)
      showError('Generation failed', msg)
    } finally {
      setLoading(false)
    }
  }


  const IMAGE_STEPS = [
    { label: 'Reading your prompt', sub: 'Interpreting the scene brief…' },
    { label: 'Composing the shot', sub: 'Lighting, composition, framing…' },
    { label: 'Rendering image', sub: 'Hyper-realistic generation in progress…' },
    { label: 'Finishing touches', sub: 'Sharpening details…' },
  ]

  return (
    <>
    <main style={{ maxWidth: 1080, margin: '0 auto', padding: '42px 40px 90px' }} className="img-page">
      <DriveConnectBanner />
      <header style={{ marginBottom: 28 }}>
        <h1 className="img-h1" style={{
          fontFamily: 'var(--font-serif)', fontWeight: 400, fontSize: 54,
          lineHeight: 1.05, letterSpacing: '-0.01em', margin: 0,
        }}>
          Image
        </h1>
        <p style={{ fontSize: 15.5, color: 'var(--ink-dim)', margin: '14px 0 0', maxWidth: 520, lineHeight: 1.55 }}>
          AI product photos and creative imagery. Describe the shot you want.
        </p>
      </header>

      {/* Composer */}
      <div style={{
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 8, padding: 20,
        display: 'flex', flexDirection: 'column', gap: 16,
      }}>
        <textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="A matte amber serum bottle on wet stone, soft morning light, shallow depth of field…"
          disabled={loading}
          rows={3}
          style={{
            width: '100%', resize: 'vertical', minHeight: 76,
            border: 'none', outline: 'none', background: 'transparent',
            fontFamily: 'inherit', fontSize: 15, lineHeight: 1.55,
            color: 'var(--ink)', padding: '4px 2px',
          }}
        />

        {/* Reference images — up to 3 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {references.map((ref, idx) => (
            <div key={idx} style={{ position: 'relative', flexShrink: 0 }}>
              <img src={ref.preview} alt={`ref ${idx + 1}`}
                style={{ width: 52, height: 52, borderRadius: 6, objectFit: 'cover', display: 'block', border: '1.5px solid var(--border)' }} />
              {/* Matches the "Image N:" label the model receives with this photo. */}
              {references.length > 1 && (
                <span style={{
                  position: 'absolute', left: 4, bottom: 4,
                  minWidth: 16, height: 16, borderRadius: 5, padding: '0 4px',
                  background: 'rgba(0,0,0,0.72)', color: '#fff',
                  fontSize: 10.5, fontWeight: 700, lineHeight: '16px', textAlign: 'center',
                }}>{idx + 1}</span>
              )}
              <button type="button" onClick={() => setReferences(prev => prev.filter((_, i) => i !== idx))} disabled={loading}
                style={{
                  position: 'absolute', top: -6, right: -6,
                  width: 18, height: 18, borderRadius: '50%',
                  background: 'var(--danger)', border: 'none', color: '#fff',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                }}>
                <X size={10} />
              </button>
            </div>
          ))}
          {references.length < MAX_REFS && (
            <label {...referenceDrop.dropzoneProps} style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '8px 14px', borderRadius: 6,
              border: `1.5px dashed ${referenceDrop.isDragging ? 'var(--ink)' : 'var(--border-strong)'}`,
              background: referenceDrop.isDragging ? 'var(--hover)' : 'var(--bg-elev)',
              cursor: loading ? 'not-allowed' : 'pointer',
              color: referenceDrop.isDragging ? 'var(--ink)' : 'var(--ink-mute)', fontSize: 13,
              transition: 'background 120ms, border-color 120ms, color 120ms',
            }}>
              <ImageIcon size={15} />
              <span>
                {references.length === 0
                  ? <>{referenceDrop.isDragging ? 'Drop images' : <>Add reference images <span style={{ color: 'var(--ink-faint)', fontSize: 11.5 }}>(optional · up to {MAX_REFS})</span></>}</>
                  : `+ Add another (${references.length}/${MAX_REFS})`}
              </span>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple
                onChange={e => { void addReferences(Array.from(e.target.files ?? []).slice(0, MAX_REFS - references.length)) }}
                disabled={loading}
                style={{ display: 'none' }} />
            </label>
          )}
          {references.length > 0 && (
            <span style={{ fontSize: 11.5, color: 'var(--ink-mute)', marginLeft: 4 }}>
              {references.length === 1
                ? 'AI will carry this subject into the output'
                : `Refer to them as image 1${references.length === 3 ? ', 2 and 3' : ' and 2'} in your prompt`}
            </span>
          )}
        </div>

        {/* Style chips */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {STYLES.map(s => {
            const active = style === s.id
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStyle(s.id)}
                disabled={loading}
                style={{
                  padding: '9px 18px', borderRadius: 4,
                  background: active ? 'var(--ink)' : 'var(--surface)',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                  color: active ? 'var(--on-ink)' : 'var(--ink-2)',
                  fontSize: 13, fontWeight: 600,
                  cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.15s',
                }}>
                {s.label}
              </button>
            )
          })}

          <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--border)', margin: '0 4px' }} />

          {/* Model */}
          {IMAGE_MODELS.map(m => {
            const active = imgModel === m.id
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setImgModel(m.id)}
                disabled={loading}
                title={m.note}
                style={{
                  padding: '9px 16px', borderRadius: 4,
                  background: active ? 'var(--ink)' : 'var(--surface)',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                  color: active ? 'var(--on-ink)' : 'var(--ink-2)',
                  fontSize: 12.5, fontWeight: 600,
                  cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.15s',
                }}>
                {m.label} <span style={{ fontWeight: 400, opacity: 0.7 }}>· {m.note}</span>
              </button>
            )
          })}

          {/* Resolution, best quality only */}
          {imgModel === 'pro' && (['2K', '4K'] as const).map(r => {
            const active = imgResolution === r
            return (
              <button
                key={r}
                type="button"
                onClick={() => setImgResolution(r)}
                disabled={loading}
                style={{
                  padding: '9px 14px', borderRadius: 4,
                  background: active ? 'var(--ink)' : 'var(--surface)',
                  border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                  color: active ? 'var(--on-ink)' : 'var(--ink-2)',
                  fontSize: 12.5, fontWeight: 600,
                  cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.15s',
                }}>
                {r}{r === '4K' ? ` · ${NB_PRO_IMAGE_4K_CR} cr` : ''}
              </button>
            )
          })}
        </div>

        {/* Ratio + count + Generate */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 24, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, color: 'var(--ink-mute)', fontWeight: 500 }}>Ratio</span>
            {RATIOS.map(r => {
              const active = ratio === r.id
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRatio(r.id)}
                  disabled={loading}
                  style={{
                    width: 48, height: 36, borderRadius: 999,
                    background: active ? 'var(--ink)' : 'var(--surface)',
                    border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                    color: active ? 'var(--on-ink)' : 'var(--ink-2)',
                    fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 500,
                    cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.15s',
                  }}>
                  {r.label}
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, color: 'var(--ink-mute)', fontWeight: 500 }}>Count</span>
            {COUNTS.map(n => {
              const active = count === n
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  disabled={loading}
                  style={{
                    width: 36, height: 36, borderRadius: '50%',
                    background: active ? 'var(--ink)' : 'var(--surface)',
                    border: `1px solid ${active ? 'var(--ink)' : 'var(--border)'}`,
                    color: active ? 'var(--on-ink)' : 'var(--ink-2)',
                    fontFamily: 'var(--font-mono)', fontSize: 12.5, fontWeight: 500,
                    cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.15s',
                  }}>
                  {n}
                </button>
              )
            })}
          </div>

          <button
            onClick={generate}
            disabled={!canGenerate || loading}
            style={{
              marginLeft: 'auto',
              padding: '11px 26px', borderRadius: 4,
              background: !canGenerate || loading ? 'var(--ink-faint)' : 'var(--ink)',
              color: 'var(--on-ink)', border: 'none',
              fontSize: 14, fontWeight: 600,
              cursor: !canGenerate || loading ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', gap: 8,
            }}>
            {loading ? <><Loader2 size={14} className="animate-spin" /> Generating…</> : 'Generate'}
          </button>
        </div>

        {/* Cost line */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--ink-mute)', paddingTop: 4, borderTop: '1px solid var(--border-soft)' }}>
          <span>{totalCost} credits · {count} × {perImageCr(imgModel, imgResolution)} cr</span>
          <span>Balance: <strong style={{ color: creditBalance >= totalCost ? 'var(--good)' : 'var(--danger)' }}>{creditBalance}</strong></span>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div style={{
          marginTop: 14, padding: '10px 14px', borderRadius: 6,
          background: 'rgba(184,58,53,0.08)', border: '1px solid var(--danger)',
          color: 'var(--danger)', fontSize: 13,
        }}>{error}</div>
      )}

      {/* Persistent gallery — masonry, like the studios. New renders appear
          on top; history survives reloads. */}
      <div style={{ marginTop: 24, columns: '4 220px', columnGap: 14 }} className="img-grid">
        {loading && Array.from({ length: count }).map((_, i) => (
          <div key={`ph-${i}`} style={{
            breakInside: 'avoid', marginBottom: 14, borderRadius: 8,
            aspectRatio: ratio === '16:9' ? '16/9' : ratio === '1:1' ? '1' : ratio === '9:16' ? '9/16' : ratio === '3:4' ? '3/4' : '4/5',
            background: 'repeating-linear-gradient(135deg, var(--surface-2) 0 10px, var(--surface-3) 10px 20px)',
            border: '1px solid var(--border)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Loader2 size={20} className="animate-spin" color="var(--ink-mute)" />
          </div>
        ))}
        {gallery.map((img, i) => (
          <div key={`${img.url}-${i}`} className="img-card" style={{
            breakInside: 'avoid', marginBottom: 14, borderRadius: 8, overflow: 'hidden',
            border: '1px solid var(--border)', background: 'var(--surface)', position: 'relative', cursor: 'zoom-in',
          }} onClick={() => { setLightbox(img.url); setZoomed(false) }}>
            <img src={img.url} alt={img.prompt || 'generated image'} loading="lazy"
              style={{ width: '100%', display: 'block' }} />
            <div className="img-card-actions" style={{
              position: 'absolute', top: 8, right: 8,
              display: 'flex', gap: 6,
            }}>
              <button type="button" onClick={async e => {
                  e.stopPropagation()
                  try {
                    const res = await fetch(img.url)
                    const blob = await res.blob()
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `image-${Date.now()}.png`
                    a.click()
                    URL.revokeObjectURL(url)
                  } catch { window.open(img.url, '_blank') }
                }}
                style={{
                  width: 32, height: 32, borderRadius: 5,
                  background: 'rgba(20,18,12,0.75)', color: '#fff', border: 'none',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  backdropFilter: 'blur(4px)', cursor: 'pointer',
                }}>
                <Download size={14} />
              </button>
              <button type="button" onClick={e => { e.stopPropagation(); setConfirmDeleteUrl(img.url) }}
                style={{
                  width: 32, height: 32, borderRadius: 5,
                  background: 'rgba(184,58,53,0.85)', color: '#fff', border: 'none',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  backdropFilter: 'blur(4px)', cursor: 'pointer',
                }}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {!loading && !gallery.length && (
          <div style={{
            breakInside: 'avoid', borderRadius: 8, aspectRatio: '4/5',
            border: '1px dashed var(--border)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: 'var(--ink-faint)', fontFamily: 'var(--font-mono)', fontSize: 11,
            letterSpacing: '0.14em', textTransform: 'uppercase',
          }}>
            Your images live here
          </div>
        )}
      </div>

      {/* Lightbox with click-to-zoom */}
      {lightbox && (
        <div onClick={() => setLightbox(null)} style={{
          position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(12,10,8,0.88)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'auto', padding: zoomed ? 0 : 32,
        }}>
          <button onClick={() => setLightbox(null)} style={{
            position: 'fixed', top: 16, right: 16, width: 36, height: 36, borderRadius: 6,
            background: 'rgba(255,255,255,0.12)', border: 'none', color: '#fff', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 201,
          }}><X size={18} /></button>
          <img src={lightbox} alt="preview"
            onClick={e => { e.stopPropagation(); setZoomed(z => !z) }}
            style={zoomed
              ? { width: 'auto', maxWidth: 'none', cursor: 'zoom-out', margin: 'auto' }
              : { maxWidth: '92vw', maxHeight: '92vh', borderRadius: 6, cursor: 'zoom-in' }} />
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDeleteUrl && (
        <div onClick={() => setConfirmDeleteUrl(null)} style={{
          position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(12,10,8,0.72)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: 'var(--surface)', border: '1px solid var(--border)',
            borderRadius: 8, padding: '24px 28px', maxWidth: 340, width: '90%',
            display: 'flex', flexDirection: 'column', gap: 20,
          }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 15, color: 'var(--ink)' }}>Delete this image?</p>
              <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--ink-mute)', lineHeight: 1.5 }}>This will permanently remove it from your gallery.</p>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setConfirmDeleteUrl(null)} style={{
                padding: '8px 18px', borderRadius: 6, border: '1px solid var(--border)',
                background: 'transparent', color: 'var(--ink-2)', fontSize: 13, cursor: 'pointer', fontWeight: 500,
              }}>Cancel</button>
              <button type="button" onClick={() => { deleteImage(confirmDeleteUrl); setConfirmDeleteUrl(null) }} style={{
                padding: '8px 18px', borderRadius: 6, border: 'none',
                background: 'var(--danger)', color: '#fff', fontSize: 13, cursor: 'pointer', fontWeight: 600,
              }}>Delete</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @media (max-width: 900px) {
          .img-page { padding: 24px 16px 90px !important; }
          .img-grid { columns: 2 150px !important; }
        }
        @media (max-width: 640px) {
          .img-h1 { font-size: 36px !important; }
        }
      `}</style>
    </main>
    </>
  )
}
