import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const NOTES_PATH = path.resolve(__dirname, '../data/oakridge_notes.json')

let _cachedCatalog = null

export function loadOakridgeNotesCatalog(forceReload = false) {
  if (_cachedCatalog && !forceReload) return _cachedCatalog
  try {
    const raw = fs.readFileSync(NOTES_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    _cachedCatalog = {
      sticky_note: Array.isArray(parsed?.sticky_note) ? parsed.sticky_note : [],
      paper_note: Array.isArray(parsed?.paper_note) ? parsed.paper_note : [],
      newspaper: Array.isArray(parsed?.newspaper) ? parsed.newspaper : [],
    }
  } catch (err) {
    console.warn('[lore_notes] Failed to load data/oakridge_notes.json:', err?.message || err)
    _cachedCatalog = { sticky_note: [], paper_note: [], newspaper: [] }
  }
  return _cachedCatalog
}

export function getLoreNoteContent(docType = 'paper_note', noteId = 0) {
  const cat = loadOakridgeNotesCatalog()
  const key = docType === 'sticky_note' || docType === 'newspaper' ? docType : 'paper_note'
  const list = cat[key] || []
  if (list.length === 0) {
    return {
      docType: key,
      noteId: 0,
      title: key === 'newspaper' ? 'THE OAKRIDGE HERALD' : 'NOTE',
      lines: ['(Blank)'],
    }
  }
  const rawIdx = Number.isFinite(noteId) ? Math.floor(noteId) : 0
  const idx = ((rawIdx % list.length) + list.length) % list.length
  return {
    ...list[idx],
    docType: key,
    noteId: idx,
  }
}

export function getLoreNoteCount(docType = 'paper_note') {
  const cat = loadOakridgeNotesCatalog()
  return (cat[docType] || []).length
}
