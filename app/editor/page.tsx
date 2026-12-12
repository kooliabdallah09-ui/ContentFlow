'use client'
import { Suspense } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'

// The editor uses canvas, media and browser storage throughout.
const Editor = dynamic(() => import('@/components/editor/Editor'), { ssr: false })

function EditorInner() {
  const params = useSearchParams()
  const videoUrl = params.get('videoUrl') ?? ''
  const wanted = params.get('aspect')
  const aspect = wanted === '1:1' || wanted === '16:9' ? wanted : '9:16'
  // A different video is a different edit.
  return <Editor key={videoUrl} videoUrl={videoUrl} aspect={aspect} adId={params.get('ad') ?? ''} />
}

export default function EditorPage() {
  return (
    <Suspense>
      <EditorInner />
    </Suspense>
  )
}
