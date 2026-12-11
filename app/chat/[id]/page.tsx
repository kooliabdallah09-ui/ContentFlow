'use client'

import { use } from 'react'
import { ChatView } from '@/components/chat/ChatView'

// A saved chat with Sicnorp, opened from Recent in the sidebar.
export default function SavedChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <ChatView key={id} chatId={id} />
}
