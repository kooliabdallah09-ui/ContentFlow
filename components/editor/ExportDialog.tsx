// Export: choose quality, render in the browser, then download it or put it in
// the Library.

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Check, Download, FolderPlus, HardDriveUpload, X } from 'lucide-react'
import { totalDuration, type Project } from '@/lib/editor/model'
import type { LoadedMedia } from '@/lib/editor/media'
import { END_CARD_SECONDS } from '@/lib/end-card'
import { Icon, IconButton, Segmented, c, clock } from './ui'

interface Props {
  project: Project
  media: (id: string) => LoadedMedia | undefined
  thumbnail: string | null
  onSaveToLibrary: (blob: Blob, title: string, onProgress: (p: number) => void) => Promise<void>
  onSaveToDrive: (blob: Blob, filename: string, onProgress: (p: number) => void) => Promise<void>
  onClose: () => void
}

type Place = 'library' | 'drive'

const fileSafe = (name: string) => name.trim().replace(/[^a-zA-Z0-9-_ ]/g, '').replace(/\s+/g, '-').toLowerCase() || 'contentflow-edit'

export default function ExportDialog({ project, media, thumbnail, onSaveToLibrary, onSaveToDrive, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [name, setName] = useState(project.name)
  const [short, setShort] = useState<720 | 1080>(1080)
  const [fps, setFps] = useState<30 | 60>(30)
  const [progress, setProgress] = useState<{ value: number; step: string } | null>(null)
  const [result, setResult] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<{ to: Place; percent: number } | null>(null)
  const [saved, setSaved] = useState<Place[]>([])
  const outro = project.outro?.enabled ? project.outro : null
  const seconds = totalDuration(project) + (outro ? END_CARD_SECONDS : 0)

  useEffect(() => {
    dialog.current?.showModal()
    return () => abort.current?.abort()
  }, [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])

  const download = (url: string) => {
    const a = document.createElement('a')
    a.href = url
    a.download = `${fileSafe(name)}.mp4`
    a.click()
  }

  async function run(then: 'download' | 'library') {
    const controller = new AbortController()
    abort.current = controller
    setError(null)
    setResult(null)
    setSaved([])
    setProgress({ value: 0, step: 'Getting ready' })
    try {
      let card: Blob | null = null
      if (outro) {
        setProgress({ value: 0, step: 'Drawing the outro' })
        const { renderEndCardVideo } = await import('@/lib/end-card-render')
        card = await renderEndCardVideo({ ...outro.props, logoUrl: outro.showLogo ? outro.logoUrl : null }, project.aspect, {
          signal: controller.signal,
          onProgress: p => setProgress({ value: p * 0.1, step: 'Drawing the outro' }),
        })
      }
      const { exportProject } = await import('@/lib/editor/export')
      const base = card ? 0.1 : 0
      const rendered = await exportProject(project, media, {
        short, fps, outro: card, signal: controller.signal,
        onProgress: (p, step) => setProgress({ value: base + p * (1 - base), step }),
      })
      const url = URL.createObjectURL(rendered.blob)
      setResult({ blob: rendered.blob, url })
      if (then === 'library') void save('library', rendered.blob)
      else download(url)
    } catch (err) {
      if (controller.signal.aborted) return
      console.error('[editor] export failed', err)
      setError(err instanceof Error ? err.message : 'The export didn’t finish. Try again.')
    } finally {
      if (abort.current === controller) setProgress(null)
    }
  }

  async function save(to: Place, blob: Blob) {
    setError(null)
    setSaving({ to, percent: 0 })
    const onPercent = (percent: number) => setSaving({ to, percent })
    try {
      if (to === 'library') await onSaveToLibrary(blob, name.trim() || 'Edited video', onPercent)
      else await onSaveToDrive(blob, `${fileSafe(name)}.mp4`, onPercent)
      setSaved(done => [...done, to])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'It couldn’t be saved. Try again.')
    } finally {
      setSaving(null)
    }
  }

  const busy = progress !== null
  const saveLabel = (to: Place, place: string) =>
    saved.includes(to) ? `Saved to ${place}` : saving?.to === to ? (saving.percent < 100 ? `Uploading ${saving.percent}%` : 'Saving') : `Save to ${place}`
  return (
    <dialog ref={dialog} className={c('export')} onCancel={e => { e.preventDefault(); if (!busy && !saving) onClose() }} aria-label="Export video">
      <div className={c('dlg-head')}><h2>{result ? 'Your video is ready' : 'Export video'}</h2><IconButton icon={X} label={busy ? 'Cancel export' : 'Close'} onClick={() => { abort.current?.abort(); onClose() }} /></div>
      <div className={c('dlg-body')}>
        {result
          ? <video src={result.url} controls playsInline className={c('dlg-media')} />
          : thumbnail ? <img src={thumbnail} alt="" className={c('dlg-media')} /> : <span />}
        <div className={c('dlg-fields')}>
          <label className={c('field')}>Name<input value={name} onChange={e => setName(e.target.value)} disabled={busy} /></label>
          {!result && (
            <>
              <div className={c('field')}>Quality<Segmented label="Quality" options={[720, 1080] as const} value={short} format={v => `${v}p`} onChange={v => !busy && setShort(v)} /></div>
              <div className={c('field')}>Frames per second<Segmented label="Frames per second" options={[30, 60] as const} value={fps} onChange={v => !busy && setFps(v)} /></div>
            </>
          )}
          {result && (
            <>
              <button type="button" className={c('secondary block')} disabled={saving !== null || saved.includes('library')} onClick={() => save('library', result.blob)}>
                <Icon icon={saved.includes('library') ? Check : FolderPlus} />{saveLabel('library', 'Library')}
              </button>
              <button type="button" className={c('secondary block')} onClick={() => download(result.url)}><Icon icon={Download} />Download MP4</button>
              <button type="button" className={c('secondary block')} disabled={saving !== null || saved.includes('drive')} onClick={() => save('drive', result.blob)}>
                <Icon icon={saved.includes('drive') ? Check : HardDriveUpload} />{saveLabel('drive', 'Google Drive')}
              </button>
            </>
          )}
          {error && <p className={c('error')} role="alert">{error}</p>}
        </div>
      </div>
      {busy && <div className={c('progress')} role="progressbar" aria-valuenow={Math.round(progress.value * 100)}><i style={{ width: `${progress.value * 100}%` }} /></div>}
      <div className={c('dlg-foot')}>
        <span>{busy ? `${progress.step}, ${Math.round(progress.value * 100)}%. Keep this tab open.` : saving ? 'Saving. Keep this tab open.' : `${clock(seconds)}, made on your device. No watermark.`}</span>
        <div className={c('dlg-acts')}>
          {result ? (
            <>
              {saved.includes('library') && <Link href="/library" className={c('secondary')}>Open Library</Link>}
              <button type="button" className={c('primary')} disabled={saving !== null} onClick={onClose}>Done</button>
            </>
          ) : busy ? <button type="button" className={c('primary')} disabled>Exporting</button> : (
            <>
              <button type="button" className={c('secondary')} disabled={!project.video.length} onClick={() => run('download')}><Icon icon={Download} />Download MP4</button>
              <button type="button" className={c('primary')} disabled={!project.video.length} onClick={() => run('library')}><Icon icon={FolderPlus} />Save to Library</button>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
