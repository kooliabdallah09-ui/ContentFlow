'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { ChatView } from '@/components/chat/ChatView'

// A new chat with Sicnorp. Home's box sends you here with what you typed:
// /chat?q=...&mode=ad|img|copy|spy|plan&tool=<id>&product=...

function NewChat() {
  const p = useSearchParams()
  return (
    <ChatView
      start={{
        q: p.get('q') ?? undefined,
        mode: p.get('mode') ?? undefined,
        tool: p.get('tool') ?? undefined,
        product: p.get('product') ?? undefined,
      }}
    />
  )
}

export default function ChatPage() {
  return <Suspense fallback={null}><NewChat /></Suspense>
}
