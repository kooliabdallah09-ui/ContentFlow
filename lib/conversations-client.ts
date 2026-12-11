'use client'

// Saving and loading Sicnorp chats from the browser.
//
// Chats live in the user_conversations table (migration 025). Until that table
// exists the API answers { missingTable: true }, and we keep chats in
// localStorage instead, so the chat works either way. Local chats get an id
// starting with "local-".

import { getSupabase } from '@/lib/auth'
import type { ChatKind, ChatMessage, Conversation, ConversationSummary } from '@/lib/sicnorp'

const LOCAL_KEY = 'sx-chats'
export const CHATS_CHANGED = 'sx:chats-changed'

export async function authToken(): Promise<string | null> {
  const supabase = getSupabase()
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

function readLocal(): Conversation[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]') as Conversation[] } catch { return [] }
}
function writeLocal(all: Conversation[]) {
  // Keep the newest 30, and drop the oldest if the browser runs out of room.
  let list = all.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 30)
  while (list.length) {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(list)); return } catch { list = list.slice(0, -1) }
  }
}
const changed = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHATS_CHANGED)) }

export async function listChats(): Promise<ConversationSummary[]> {
  const local: ConversationSummary[] = readLocal().map(c => ({ id: c.id, title: c.title, kind: c.kind, product: c.product, updated_at: c.updated_at }))
  const token = await authToken()
  if (!token) return local
  try {
    const res = await fetch('/api/conversations', { headers: { Authorization: `Bearer ${token}` } })
    const data = await res.json()
    const remote: ConversationSummary[] = Array.isArray(data.conversations) ? data.conversations : []
    return [...remote, ...local].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 30)
  } catch { return local }
}

export async function loadChat(id: string): Promise<Conversation | null> {
  if (id.startsWith('local-')) return readLocal().find(c => c.id === id) ?? null
  const token = await authToken()
  if (!token) return null
  const res = await fetch(`/api/conversations/${id}`, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) return null
  const data = await res.json()
  return data.conversation ?? null
}

export async function createChat(init: { title: string; kind: ChatKind; product: string | null; messages: ChatMessage[] }): Promise<string> {
  const token = await authToken()
  if (token) {
    try {
      const res = await fetch('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(init),
      })
      const data = await res.json()
      if (res.ok && typeof data.id === 'string') { changed(); return data.id }
    } catch { /* fall back to the browser */ }
  }
  const id = `local-${Date.now().toString(36)}`
  writeLocal([{ id, ...init, updated_at: new Date().toISOString() }, ...readLocal()])
  changed()
  return id
}

export async function saveChat(id: string, patch: { title?: string; product?: string | null; messages?: ChatMessage[] }) {
  if (id.startsWith('local-')) {
    const all = readLocal()
    const i = all.findIndex(c => c.id === id)
    if (i >= 0) { all[i] = { ...all[i], ...patch, product: patch.product ?? all[i].product, updated_at: new Date().toISOString() }; writeLocal(all) }
    changed()
    return
  }
  const token = await authToken()
  if (!token) return
  await fetch(`/api/conversations/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(patch),
  }).catch(() => { /* next save retries with the full list */ })
  if (patch.title) changed()
}

export async function deleteChat(id: string) {
  if (id.startsWith('local-')) { writeLocal(readLocal().filter(c => c.id !== id)); changed(); return }
  const token = await authToken()
  if (!token) return
  await fetch(`/api/conversations/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
  changed()
}
