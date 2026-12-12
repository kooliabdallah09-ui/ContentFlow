// Request cleaning shared by the Spy routes.
import type { SpyProduct } from './types'

export function cleanKeywords(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(',')
  return [...new Set(arr.map(k => String(k).trim().toLowerCase().slice(0, 60)).filter(Boolean))].slice(0, 3)
}

export function cleanCountry(v: unknown): string {
  const c = String(v ?? '').toUpperCase()
  return /^[A-Z]{2}$/.test(c) ? c : 'FR'
}

export function cleanProduct(v: unknown): SpyProduct | null {
  if (!v || typeof v !== 'object') return null
  const p = v as Record<string, unknown>
  const name = typeof p.name === 'string' ? p.name.trim().slice(0, 120) : ''
  if (!name) return null
  return {
    name,
    category: typeof p.category === 'string' ? p.category.slice(0, 80) : null,
    description: typeof p.description === 'string' ? p.description.slice(0, 400) : null,
  }
}
