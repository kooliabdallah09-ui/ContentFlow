// Autosave. Drafts and the files they use stay in this browser (IndexedDB),
// so closing the tab doesn't lose the edit. Nothing is uploaded.

import type { Project } from './model'

const DB = 'contentflow-editor'
const DRAFTS = 'drafts'
const FILES = 'files'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DRAFTS)
      request.result.createObjectStore(FILES)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

export interface Draft { project: Project; savedAt: number }

export async function saveDraft(key: string, project: Project, fileFor: (mediaId: string) => Blob | undefined) {
  const db = await open()
  try {
    const wanted = Object.keys(project.media).map(id => `${key}/${id}`)
    const existing = new Set((await done(db.transaction(FILES).objectStore(FILES).getAllKeys())).map(String))
    const tx = db.transaction([DRAFTS, FILES], 'readwrite')
    const files = tx.objectStore(FILES)
    for (const id of Object.keys(project.media)) {
      const blob = fileFor(id)
      if (blob && !existing.has(`${key}/${id}`)) files.put(blob, `${key}/${id}`)
    }
    // Files this draft no longer lists.
    for (const old of existing) if (old.startsWith(`${key}/`) && !wanted.includes(old)) files.delete(old)
    tx.objectStore(DRAFTS).put({ project, savedAt: Date.now() } satisfies Draft, key)
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error) })
  } finally {
    db.close()
  }
}

export async function loadDraft(key: string): Promise<{ draft: Draft; files: Record<string, Blob> } | null> {
  const db = await open()
  try {
    const draft = (await done(db.transaction(DRAFTS).objectStore(DRAFTS).get(key))) as Draft | undefined
    if (!draft) return null
    const files: Record<string, Blob> = {}
    for (const id of Object.keys(draft.project.media)) {
      const blob = (await done(db.transaction(FILES).objectStore(FILES).get(`${key}/${id}`))) as Blob | undefined
      if (blob) files[id] = blob
    }
    return { draft, files }
  } finally {
    db.close()
  }
}

export async function deleteDraft(key: string) {
  const db = await open()
  try {
    const keys = (await done(db.transaction(FILES).objectStore(FILES).getAllKeys())).map(String)
    const tx = db.transaction([DRAFTS, FILES], 'readwrite')
    tx.objectStore(DRAFTS).delete(key)
    for (const k of keys) if (k.startsWith(`${key}/`)) tx.objectStore(FILES).delete(k)
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error) })
  } finally {
    db.close()
  }
}
