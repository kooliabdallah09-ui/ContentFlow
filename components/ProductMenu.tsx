'use client'

// The little window that picks which saved product you're talking about. Used by
// the box on Home and the message box in a chat.

import { useEffect } from 'react'
import Link from 'next/link'
import type { WsProduct } from '@/lib/sicnorp-workspace'
import './product-menu.css'

/** "DÉPART Tee – Last Ferry | SHOP" → "DÉPART Tee" */
export const shortName = (n: string) => n.split(/\s+[–—|]\s+/)[0] || n

export function ProductMenu({ products, value, onPick, onClose }: {
  /** null while they load */
  products: WsProduct[] | null
  value: string | null
  onPick: (name: string) => void
  onClose: () => void
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  return (
    <>
      <div className="pm-away" onClick={onClose} />
      <div className="pm" role="dialog" aria-label="Choose a product">
        <div className="pm-h"><span>Your products</span><Link href="/generate/products">Add a product</Link></div>
        {products?.length ? (
          <div className="pm-g">
            {products.map(p => (
              <button key={p.id} type="button" className={p.name === value ? 'on' : ''} aria-pressed={p.name === value} title={p.name} onClick={() => { onPick(p.name); onClose() }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <span>{p.photo ? <img src={p.photo} alt="" loading="lazy" /> : null}</span>
                <em>{shortName(p.name)}</em>
              </button>
            ))}
          </div>
        ) : <p>{products ? 'No saved products yet. Add one, or paste a product link.' : 'Loading your products…'}</p>}
      </div>
    </>
  )
}
