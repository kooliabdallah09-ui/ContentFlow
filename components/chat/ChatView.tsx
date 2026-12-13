'use client'

// The conversation page: you talk to Sicnorp, Imalaya's marketing expert, and
// everything gets made right here as cards in the chat.
//
// - Typing "/" lists every tool. Tools that run in the chat (video ad, photos,
//   clip, voiceover, hooks, captions, copy an ad, Spy, campaign) become a chip
//   on your next message; workspace tools (editor, library, planner...) show a
//   card that opens their page.
// - Sicnorp answers with a few sentences of advice plus cards. Nothing is spent
//   until a card's button is pressed.
// - Each chat is saved (user_conversations, or the browser until migration 025
//   is applied) and listed under Recent in the sidebar.

import { describeOnScreen } from '@/lib/on-screen-text'
import { ProductMenu, shortName } from '@/components/ProductMenu'
import './chat.css'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useCredits } from '@/lib/CreditsContext'
import { useVisibleTools, ToolIcon } from '@/components/AllTools'
import type { Workspace } from '@/lib/sicnorp-workspace'
import type { Tool } from '@/lib/tools'
import { CHAT_TOOLS, SICNORP, newId, type Card, type ChatKind, type ChatMessage, type ChatUsage, CHAT_MSG_CR } from '@/lib/sicnorp'
import { authToken, createChat, deleteChat, loadChat, saveChat } from '@/lib/conversations-client'
import { SicnorpMark } from './SicnorpMark'
import { spySummary } from './SpyCard'
import { CardView, IC, Svg, type CardCtx, type ProductImage } from './Cards'

export interface ChatStart { q?: string; mode?: string; tool?: string; product?: string }

const TOOL_KIND: Record<string, ChatKind> = { ugc: 'ad', image: 'img', video: 'ad', teardown: 'copy', spy: 'spy', campaign: 'plan' }
const isUrl = (s: string) => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s.trim()) && !/\s/.test(s.trim())
const WORD_MS = 22

// What Sicnorp needs to remember about a card, in one line of text.
function cardSummary(c: Card): string {
  switch (c.type) {
    case 'questions': return `[[card Asked: ${c.questions.map(q => `${q.label} (${q.options.map(o => o.label).join(' / ')})`).join('; ')}${c.answered ? `. User chose: ${Object.values(c.answered).join(', ')}` : ''}]]`
    case 'ad-plan': return `[[card Video ad plan${c.variant ? ` (variant ${c.variant})` : ''} for ${c.productName}${c.productId ? ` [productId ${c.productId}]` : ''}${c.moreProductIds?.length ? ` plus [moreProductIds ${c.moreProductIds.join(', ')}]` : ''}: ${c.creator}${c.creatorId ? ` [creatorId ${c.creatorId}]` : ''}, ${c.angle}, ${c.scene}, ${c.duration}s${c.look === 'ps2' ? ', look ps2 (PS2 game)' : ''}. Lines: ${c.beats.map(b => b.line).join(' | ')}.${c.onScreen ? ` On screen: ${describeOnScreen(c.onScreen, c.duration)}.` : ''} Status: ${c.stage === 'done' ? 'made' : c.stage && c.stage !== 'idle' ? c.stage : 'not made yet'}]]`
    case 'photos': return `[[card Photo card${c.productId ? ` [productId ${c.productId}]` : ''}${c.moreProductIds?.length ? ` [moreProductIds ${c.moreProductIds.join(', ')}]` : ''}${c.creatorId ? ` [creatorId ${c.creatorId}]` : ''}: ${c.prompt}. ${c.stage === 'done' ? 'Made.' : 'Not made yet.'}]]`
    case 'clip': return `[[card Clip card: ${c.prompt}. ${c.stage === 'done' ? 'Made.' : 'Not made yet.'}]]`
    case 'voice': return `[[card Voiceover card (${c.voiceId}): ${c.text}]]`
    case 'hooks': return `[[card Hooks shown: ${c.hooks.map(h => `${h.label}: ${h.line}`).join(' | ')}]]`
    case 'captions': return `[[card Captions shown: ${c.posts.map(p => `${p.platform}: ${p.text}`).join(' | ')}]]`
    case 'campaign': return `[[card Campaign card: ${c.brief}${c.stage === 'done' ? ' (planned)' : ''}]]`
    case 'creator': return `[[card AI creator ${c.name} (${[c.gender, c.ageRange, c.styles.join('/'), c.hairColor && `${c.hairColor} hair`, c.hairstyle, c.eyeColor && `${c.eyeColor} eyes`, ...(c.features ?? [])].filter(Boolean).join(', ')}; look: ${c.description}): ${c.stage === 'done' ? `CREATED [creatorId ${c.creatorId}]` : c.stage === 'pick' ? 'portraits made, user is picking' : 'proposed, not created yet'}]]`
    case 'scene': return `[[card Scene: ${c.description}. ${c.stage === 'done' ? `CREATED [sceneId ${c.sceneId}]` : 'Not created yet.'}]]`
    case 'brand': return `[[card Brand profile update: ${Object.entries(c.fields).map(([k, v]) => `${k}=${v}`).join('; ')}. ${c.stage === 'done' ? 'SAVED' : 'Not saved yet.'}]]`
    case 'memory': return `[[card Memory: ${c.changes.map(n => `${n.undone ? 'undone by the user: ' : n.forgot ? 'forgot: ' : 'noted: '}${n.text}`).join('; ')}]]`
    case 'ads': return '[[card Showed the latest ads]]'
    case 'spy': return '[[card Showed the Spy list of competitor ads]]'
    case 'spy-scan': return spySummary(c)
    case 'teardown': return '[[card Showed the ad teardown box]]'
    case 'open': return `[[card Offered to open ${c.label}]]`
    case 'error': return `[[card Error: ${c.message}]]`
  }
}

// Openers built from the account, so the first screen isn't the same for everyone.
function starters(ws: Workspace | null, product: string | null): string[] {
  const p = product || ws?.products[0]?.name || null
  const own = ws?.creators.filter(c => !c.seed) ?? []
  const out: string[] = []
  if (p) out.push(`What should I test next for ${p}?`)
  else out.push('Help me plan my first ad')
  if (ws && !own.length) out.push(ws.freeCreator ? 'Create my first AI creator' : 'Design a new AI creator for my ads')
  else if (own[0] && p) out.push(`A ${p} ad with ${own[0].name}`)
  if (ws && ws.ads.length) out.push('Look at my last ads with me')
  else if (p) out.push(`3 hooks for ${p}`)
  if (ws && !ws.brand?.targetAudience) out.push('Set up my brand profile')
  return out.slice(0, 3)
}

function helloLine(ws: Workspace | null, product: string | null): string {
  if (!ws) return 'Your marketing expert. Tell me what you sell, or type / for a tool.'
  const made = ws.ads.filter(a => a.status === 'completed').length
  const p = product || ws.products[0]?.name
  if (made && p) return `Your marketing expert. I've seen your last ${made === 1 ? 'ad' : `${made} ads`} for ${ws.ads[0].product}. Where do you want to take ${p} next?`
  if (p) return `Your marketing expert. Tell me what you're after with ${p}, or type / for a tool.`
  return 'Your marketing expert. Tell me what you sell, or type / for a tool.'
}

function RichText({ text, animate }: { text: string; animate: boolean }) {
  let n = 0
  return (
    <p className="sx-text">
      {text.split(/(\*\*[^*]+\*\*)/).map((part, pi) => {
        const bold = part.startsWith('**') && part.endsWith('**')
        const t = bold ? part.slice(2, -2) : part
        const words = t.split(/(\s+)/).map((w, wi) => /^\s+$/.test(w) || !w ? w : animate
          ? <span key={wi} className="sx-w" style={{ animationDelay: `${(n++) * WORD_MS}ms` }}>{w}</span>
          : <span key={wi}>{w}</span>)
        return bold ? <b key={pi}>{words}</b> : <span key={pi}>{words}</span>
      })}
    </p>
  )
}

function SicnorpMessage({ m, fresh, isLast, ctxFor, onSuggest }: {
  m: ChatMessage; fresh: boolean; isLast: boolean
  ctxFor: (msgId: string, index: number) => CardCtx
  onSuggest: (s: string) => void
}) {
  const words = (m.text ?? '').split(/\s+/).length
  const [revealed, setRevealed] = useState(!fresh)
  useEffect(() => {
    if (!fresh) return
    const t = setTimeout(() => setRevealed(true), Math.min(2400, words * WORD_MS + 250))
    return () => clearTimeout(t)
  }, [fresh, words])
  return (
    <>
      <div className="sx-a">
        <div className="sx-av"><SicnorpMark size={30} /></div>
        <div className="sx-who">{SICNORP} <small>· marketing expert</small></div>
        <div className="sx-body">
          {m.text ? <RichText text={m.text} animate={fresh} /> : null}
          {revealed ? (m.cards ?? []).map((c, i) => <CardView key={i} card={c} ctx={ctxFor(m.id, i)} />) : null}
        </div>
      </div>
      {revealed && isLast && m.suggestions?.length ? (
        <div className="sx-sugs">
          {m.suggestions.map((s, i) => <button key={s} className="sx-opt" style={{ '--i': i } as React.CSSProperties} onClick={() => onSuggest(s)}>{s}</button>)}
        </div>
      ) : null}
    </>
  )
}

export function ChatView({ chatId, start }: { chatId?: string; start?: ChatStart }) {
  const router = useRouter()
  const { refresh: refreshCredits } = useCredits()
  const tools = useVisibleTools()

  const [id, setId] = useState<string | null>(chatId ?? null)
  const [title, setTitle] = useState('New chat')
  const [product, setProduct] = useState<string | null>(start?.product || null)
  const [productImage, setProductImage] = useState<ProductImage | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loaded, setLoaded] = useState(!chatId)
  const [notFound, setNotFound] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [text, setText] = useState('')
  const [command, setCommand] = useState<string | null>(null)
  const [hi, setHi] = useState(0)
  const [attachOpen, setAttachOpen] = useState(false)
  const [pickOpen, setPickOpen] = useState(false)
  const [lined, setLined] = useState(false)
  const [ws, setWs] = useState<Workspace | null>(null)
  const [usage, setUsage] = useState<ChatUsage | null>(null)

  // The account (products, creators, scenes, latest ads) for the personal
  // suggestions and the pickers on cards. Sicnorp reads it server-side too.
  const loadWs = useCallback(async () => {
    try {
      const token = await authToken()
      if (!token) return
      const r = await fetch('/api/chat/sicnorp/workspace', { headers: { Authorization: `Bearer ${token}` } })
      if (r.ok) {
        const d = await r.json()
        setWs(d)
        if (d.usage) setUsage(d.usage)
      }
    } catch { /* suggestions fall back to generic ones */ }
  }, [])
  useEffect(() => { const t = setTimeout(() => { void loadWs() }, 0); return () => clearTimeout(t) }, [loadWs])

  // Latest values for async code (sends that await the network).
  const msgsRef = useRef(messages)
  const idRef = useRef(id)
  const productRef = useRef(product)
  const titleRef = useRef(title)
  useLayoutEffect(() => {
    msgsRef.current = messages; idRef.current = id; productRef.current = product; titleRef.current = title
  }, [messages, id, product, title])
  const creating = useRef<Promise<string> | null>(null)
  const started = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const boxRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Load a saved chat.
  useEffect(() => {
    if (!chatId) return
    let gone = false
    loadChat(chatId).then(c => {
      if (gone) return
      if (!c) { setNotFound(true); setLoaded(true); return }
      setMessages(Array.isArray(c.messages) ? c.messages : [])
      setTitle(c.title || 'New chat')
      setProduct(c.product)
      setLoaded(true)
    })
    return () => { gone = true }
  }, [chatId])

  // Save after every change (debounced).
  useEffect(() => {
    if (!loaded || !id || !messages.length) return
    const t = setTimeout(() => {
      setSaving(true)
      saveChat(id, { messages, product: productRef.current, title: titleRef.current }).finally(() => setSaving(false))
    }, 700)
    return () => clearTimeout(t)
  }, [messages, id, loaded])

  // Keep the newest message in view: jump down on a new message, and follow
  // the thread as cards appear and grow, unless the user scrolled up to read.
  const stick = useRef(true)
  const autoAt = useRef(0)   // when we last scrolled for the user; their own scrolls come after
  const threadRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    stick.current = true
    autoAt.current = Date.now()
    requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: loaded && messages.length > 1 ? 'smooth' : 'auto' }))
  }, [messages.length, thinking, loaded])
  useEffect(() => {
    const el = scrollRef.current, inner = threadRef.current
    if (!el || !inner || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (!stick.current) return
      autoAt.current = Date.now()
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    })
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])

  const push = useCallback((m: Omit<ChatMessage, 'id' | 'at'>) => {
    const msg: ChatMessage = { ...m, id: newId(), at: new Date().toISOString() }
    setFresh(f => new Set(f).add(msg.id))
    setMessages(list => [...list, msg])
    return msg.id
  }, [])

  const ensureChat = useCallback(async (firstText: string, kind: ChatKind) => {
    if (idRef.current) return idRef.current
    if (!creating.current) {
      const t = firstText.replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat'
      setTitle(t)
      creating.current = createChat({ title: t, kind, product: productRef.current, messages: [] }).then(newChatId => {
        setId(newChatId)
        idRef.current = newChatId
        // Change the address without remounting, so nothing in flight is lost.
        window.history.replaceState(null, '', `/chat/${newChatId}`)
        return newChatId
      })
    }
    return creating.current
  }, [])

  const history = (skipId: string) => msgsRef.current.filter(m => m.id !== skipId).map(m => ({
    role: m.role === 'user' ? 'user' as const : 'assistant' as const,
    content: [m.command ? `/${m.command}` : '', m.text ?? '', ...(m.cards ?? []).map(cardSummary)].filter(Boolean).join('\n'),
  }))

  // Workspace tools and the ad teardown box answer locally, no AI call.
  const localAnswer = useCallback((tool: Tool) => {
    if (tool.id === 'teardown') {
      push({ role: 'sicnorp', text: "Drop the competitor's video below. I'll break down why it works, then we **remake the idea for your product** instead of copying it shot for shot.", cards: [{ type: 'teardown' }] })
      return true
    }
    if (!CHAT_TOOLS[tool.id]) {
      push({ role: 'sicnorp', text: `${tool.label} works best on its own page, so here's the way in. This chat stays saved in Recent.`, cards: [{ type: 'open', toolId: tool.id, href: tool.href, label: tool.label, sub: tool.sub }] })
      return true
    }
    return false
  }, [push])

  const send = useCallback(async (raw: string, cmd?: string | null) => {
    const useCmd = cmd ?? null
    let message = raw.trim()
    if (!message && useCmd) message = CHAT_TOOLS[useCmd]?.label ? `${CHAT_TOOLS[useCmd].label}` : ''
    if (!message || thinking) return
    const userMsgId = push({ role: 'user', text: message, command: useCmd ?? undefined })
    setText(''); setCommand(null)
    setThinking(true)
    const chat = ensureChat(message, TOOL_KIND[useCmd ?? ''] ?? (useCmd ? 'chat' : 'chat'))
    try {
      // A product link: read the page first so Sicnorp knows the product.
      if (isUrl(message)) {
        const url = /^https?:\/\//i.test(message) ? message : `https://${message}`
        const token = await authToken()
        const r = await fetch(`/api/product-url?url=${encodeURIComponent(url)}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
        const p = await r.json().catch(() => ({}))
        if (r.ok && p.productName) {
          setProduct(p.productName)
          productRef.current = p.productName
          message = `Here's my product page: ${url}\nProduct: ${p.productName}\n${p.productDescription ?? ''}\n${p.benefits ? `Benefits: ${p.benefits}` : ''}${p.price ? `\nPrice: ${p.price}` : ''}\nLook at it and tell me what you'd make first.`
        } else {
          message = `Here's my product page: ${url} (I couldn't read it automatically). Ask me what the product is.`
        }
      }
      await chat
      const token = await authToken()
      const res = await fetch('/api/chat/sicnorp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ history: history(userMsgId), message, command: useCmd, product: productRef.current }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Sicnorp could not answer. Try again.')
      const cards: Card[] = Array.isArray(data.cards) ? data.cards : []
      const plan = cards.find(c => c.type === 'ad-plan')
      if (plan && plan.type === 'ad-plan' && !productRef.current) { setProduct(plan.productName); productRef.current = plan.productName }
      const suggestions: string[] = Array.isArray(data.suggestions) ? data.suggestions.filter((x: unknown) => typeof x === 'string').slice(0, 3) : []
      push({ role: 'sicnorp', text: data.text, cards, suggestions: suggestions.length ? suggestions : undefined })
      if (data.usage) {
        setUsage(data.usage)
        if (data.usage.charged) refreshCredits()
      }
      // A card may have changed the account (new creator, brand...): refresh what we know.
      if (cards.some(c => c.type === 'creator' || c.type === 'scene' || c.type === 'brand')) void loadWs()
    } catch (e) {
      push({ role: 'sicnorp', text: '', cards: [{ type: 'error', message: e instanceof Error ? e.message : 'Something went wrong.' }] })
    } finally {
      setThinking(false)
    }
  }, [thinking, push, ensureChat, loadWs, refreshCredits])

  const pickTool = useCallback(async (tool: Tool) => {
    setText('')
    if (CHAT_TOOLS[tool.id] && tool.id !== 'teardown') {
      setCommand(tool.id)
      requestAnimationFrame(() => boxRef.current?.focus())
      return
    }
    push({ role: 'user', text: tool.label, command: tool.id })
    await ensureChat(tool.label, TOOL_KIND[tool.id] ?? 'chat')
    localAnswer(tool)
  }, [push, ensureChat, localAnswer])

  // Arriving from Home: run what was typed there.
  useEffect(() => {
    if (started.current || chatId || !start) return
    started.current = true
    // Only a tool the user explicitly picked becomes a /command. The Home tab
    // (Video ad, Photos...) is just where they were: typing "hey" starts a
    // plain conversation with Sicnorp, who decides with them what to make.
    const cmd = start.tool || undefined
    const tool = cmd ? tools.find(t => t.id === cmd) : undefined
    setTimeout(() => {
      if (start.q?.trim()) void send(start.q, cmd && CHAT_TOOLS[cmd] && cmd !== 'teardown' ? cmd : null)
      else if (tool) void pickTool(tool)
      else if (cmd && CHAT_TOOLS[cmd]) setCommand(cmd)
    }, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools])

  const ctxFor = useCallback((msgId: string, index: number): CardCtx => ({
    product,
    productImage,
    ws,
    reloadWs: () => { void loadWs() },
    fresh: fresh.has(msgId),
    token: authToken,
    refreshCredits: () => { void refreshCredits() },
    update: patch => setMessages(list => list.map(m => m.id !== msgId ? m : {
      ...m, cards: (m.cards ?? []).map((c, i) => i === index ? ({ ...c, ...patch } as Card) : c),
    })),
    say: (t, c) => {
      if (t.endsWith(': ')) { setText(t); requestAnimationFrame(() => { boxRef.current?.focus(); boxRef.current?.setSelectionRange(t.length, t.length) }); return }
      void send(t, c ?? null)
    },
    note: (t, suggestions) => { push({ role: 'sicnorp', text: t, suggestions }) },
  }), [product, productImage, ws, loadWs, fresh, refreshCredits, send, push])

  // "/" menu
  const slash = text.startsWith('/') && !/\s/.test(text.trim())
  const term = slash ? text.slice(1).toLowerCase() : ''
  const menu = useMemo(() => {
    if (!slash) return []
    const match = (t: Tool) => !term || `${t.id} ${t.label} ${t.sub} ${CHAT_TOOLS[t.id]?.label ?? ''}`.toLowerCase().includes(term)
    const run = tools.filter(t => CHAT_TOOLS[t.id] && match(t))
    const open = tools.filter(t => !CHAT_TOOLS[t.id] && match(t))
    return [...run, ...open]
  }, [slash, term, tools])

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (slash && menu.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => (h + 1) % menu.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h - 1 + menu.length) % menu.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); void pickTool(menu[hi]); return }
      if (e.key === 'Escape') { setText(''); return }
    }
    if (e.key === 'Backspace' && !text && command) { setCommand(null); return }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text, command) }
  }

  // Grow the box with its text.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(200, el.scrollHeight)}px`
  }, [text])

  function onFile(f: File | undefined) {
    if (!f || !f.type.startsWith('image/')) return
    if (f.size > 10 * 1024 * 1024) { alert('That photo is over 10 MB. Try a smaller one.'); return }
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      setProductImage({ base64: url.split(',')[1] ?? '', mimeType: f.type, preview: url })
    }
    reader.readAsDataURL(f)
    setAttachOpen(false)
  }

  async function removeChat() {
    if (!id) { router.push('/dashboard'); return }
    if (!window.confirm('Delete this chat? What you made stays in your Library.')) return
    await deleteChat(id)
    router.push('/dashboard')
  }

  const lastSicnorp = [...messages].reverse().find(m => m.role === 'sicnorp')?.id
  const cmdTool = command ? tools.find(t => t.id === command) : null
  const ready = !!text.trim() || !!command

  return (
    <div className="sx">
      <header className={`sx-top${lined ? ' lined' : ''}`}>
        <span className="sx-title">{title}</span>
        {product ? <span className="sx-chip"><Svg d="M20.6 9L12 2 3.4 9 12 22z" />{product}</span> : null}
        <div className="sx-top-r">
          {id ? <span className={`sx-saved${saving ? ' busy' : ''}`}>{saving ? 'Saving' : 'Saved'}</span> : null}
          <button className="sx-ib" title="New chat" onClick={() => router.push('/dashboard')}><Svg d="M12 5v14M5 12h14" /></button>
          {id ? <button className="sx-ib" title="Delete chat" onClick={removeChat}><Svg d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></button> : null}
        </div>
      </header>

      <div className="sx-scroll" ref={scrollRef} onScroll={e => {
        const el = e.target as HTMLDivElement
        setLined(el.scrollTop > 4)
        if (Date.now() - autoAt.current > 900) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160
      }}>
        <div className="sx-thread" ref={threadRef}>
          {notFound ? (
            <div className="sx-hello"><SicnorpMark size={52} /><b>This chat is gone</b><span>It may have been deleted. Start a new one from Home.</span></div>
          ) : !loaded ? null : (
            <div className="sx-hello">
              <SicnorpMark size={52} />
              <b>{SICNORP}</b>
              <span>{helloLine(ws, product)}</span>
              {!messages.length && !thinking ? (
                <div className="sx-starters">
                  {starters(ws, product).map(s => <button key={s} className="sx-opt" onClick={() => send(s)}>{s}</button>)}
                  <button className="sx-opt" onClick={() => send("What's working in my niche right now?", 'spy')}>What&apos;s working in my niche?</button>
                </div>
              ) : null}
            </div>
          )}

          {messages.map(m => m.role === 'user' ? (
            <div key={m.id} className="sx-u" style={fresh.has(m.id) ? undefined : { animation: 'none' }}>
              {m.command ? <span className="sx-cmd">/{m.command}</span> : null}{m.text}
            </div>
          ) : (
            <SicnorpMessage key={m.id} m={m} fresh={fresh.has(m.id)} isLast={m.id === lastSicnorp && m.id === messages[messages.length - 1]?.id} ctxFor={ctxFor} onSuggest={s => send(s)} />
          ))}

          {thinking ? (
            <div className="sx-a">
              <div className="sx-av"><SicnorpMark size={30} mood="think" /></div>
              <div className="sx-who">{SICNORP} <small>· marketing expert</small></div>
              <div className="sx-body"><span className="sx-thinking">Thinking…</span></div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="sx-dock">
        <div className="sx-comp">
          {slash && menu.length ? (
            <div className="sx-menu" role="listbox">
              {menu.map((t, i) => {
                const firstOpen = !CHAT_TOOLS[t.id] && (i === 0 || CHAT_TOOLS[menu[i - 1].id])
                return (
                  <div key={t.id}>
                    {i === 0 && CHAT_TOOLS[t.id] ? <h5>Run in this chat</h5> : null}
                    {firstOpen ? <h5>Opens its own page</h5> : null}
                    <button className={`sx-mi${i === hi ? ' hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => pickTool(t)} role="option" aria-selected={i === hi}>
                      <i><ToolIcon d={t.icon} /></i>
                      <span><b>{t.label}</b><small>{t.sub}</small></span>
                      {CHAT_TOOLS[t.id] ? <kbd>/{t.id}</kbd> : <span className="open">Open ↗</span>}
                    </button>
                  </div>
                )
              })}
            </div>
          ) : null}
          {attachOpen ? (
            <div className="sx-menu" style={{ right: 'auto', width: 300 }}>
              <button className="sx-mi" onClick={() => fileRef.current?.click()}><i><Svg d={IC.image} /></i><span><b>Product photo</b><small>Used as the reference in what you make</small></span></button>
              <button className="sx-mi" onClick={() => { setAttachOpen(false); setText('https://'); boxRef.current?.focus() }}><i><Svg d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></i><span><b>Product link</b><small>Shopify, TikTok Shop, Amazon</small></span></button>
              <button className="sx-mi" onClick={() => { setAttachOpen(false); const t = tools.find(x => x.id === 'teardown'); if (t) void pickTool(t) }}><i><Svg d={IC.copy} /></i><span><b>A competitor&apos;s video</b><small>Break it down and remake it</small></span></button>
            </div>
          ) : null}
          <textarea
            ref={boxRef}
            value={text}
            rows={1}
            placeholder={cmdTool ? `${CHAT_TOOLS[cmdTool.id]?.label ?? cmdTool.label}: say what you want, or just press Enter` : `Ask ${SICNORP} for an ad, a change, or type / for a tool`}
            onChange={e => { setText(e.target.value); setHi(0); setAttachOpen(false) }}
            onKeyDown={onKey}
            aria-label={`Message ${SICNORP}`}
          />
          <div className="sx-cbar">
            <button className="sx-ib" title="Attach" onClick={() => setAttachOpen(o => !o)}><Svg d="M12 5v14M5 12h14" /></button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { onFile(e.target.files?.[0]); e.target.value = '' }} />
            {cmdTool ? <span className="sx-chip sx-cmdchip">/{cmdTool.id}<button onClick={() => setCommand(null)} aria-label="Remove tool">×</button></span> : null}
            {productImage ? (
              <span className="sx-chip" style={{ paddingLeft: 3 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="sx-thumb" src={productImage.preview} alt="" style={{ width: 22, height: 22 }} />
                Product photo<button onClick={() => setProductImage(null)} aria-label="Remove photo">×</button>
              </span>
            ) : null}
            <span className="sx-pickw">
              <span className="sx-chip">
                <button className="sx-pick" aria-haspopup="dialog" aria-expanded={pickOpen} title={product ? `${product}. Click to change.` : undefined} onClick={() => { setAttachOpen(false); setPickOpen(o => !o) }}>
                  <Svg d="M20.6 9L12 2 3.4 9 12 22z" /><b>{product ? shortName(product) : 'Choose a product'}</b><Svg d="M6 9l6 6 6-6" />
                </button>
                {product ? <button onClick={() => setProduct(null)} aria-label="Clear product">×</button> : null}
              </span>
              {/* A saved product brings its own photo, so it takes over from an attached one. */}
              {pickOpen ? <ProductMenu products={ws?.products ?? null} value={product} onPick={name => { setProduct(name); setProductImage(null) }} onClose={() => setPickOpen(false)} /> : null}
            </span>
            <div className="r">
              <span>/ for a tool</span>
              <button className={`sx-send${ready ? ' ready' : ''}`} onClick={() => send(text, command)} aria-label="Send" disabled={thinking}><Svg d="M12 19V5M5 12l7-7 7 7" /></button>
            </div>
          </div>
        </div>
        <div className={`sx-hint${usage && usage.used >= usage.free ? ' paid' : ''}`}>{usageLine(usage)}</div>
      </div>
    </div>
  )
}

/** The line under the box: free messages left today, or the per-message price past them. */
function usageLine(u: ChatUsage | null): string {
  if (!u || u.used < Math.ceil(u.free * 0.5)) return "Chatting is free. Nothing is spent until you press a card's button."
  const left = u.free - u.used
  if (left > 0) return `${left} free message${left === 1 ? '' : 's'} left today. After that, ${CHAT_MSG_CR} credit per message.`
  return `Today's ${u.free} free messages are used. Each message now costs ${CHAT_MSG_CR} credit. Back to free tomorrow.`
}
