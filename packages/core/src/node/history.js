/**
 * Recent sent prompt history: a rolling list stored on the host as
 * `<dataDir>/history.json` (newest first, capped at `limit`).
 */
import { normalizeHistoryEntry } from '../model.js'
import { badRequest } from '../error.js'
import { createJsonFileStore } from './fs.js'

const MAX_ENTRY_BYTES = 512 * 1024

/**
 * @param {string} file absolute path of history.json
 * @param {number} [limit]
 */
export function createHistoryStore(file, limit = 30) {
  const store = createJsonFileStore(file, {
    defaultValue: () => ({ entries: [] }),
    parse(raw) {
      const entries = Array.isArray(raw?.entries)
        ? raw.entries
            .filter(e => e && typeof e === 'object' && typeof e.id === 'string')
            .map(e => {
              try { return normalizeHistoryEntry(e) } catch { return null }
            })
            .filter(Boolean)
        : []
      return { entries }
    },
  })

  return {
    file,
    async list() {
      const data = await store.read()
      return [...data.entries]
    },
    save(input) {
      return store.update(current => {
        const entry = normalizeHistoryEntry(input)
        if (Buffer.byteLength(JSON.stringify(entry)) > MAX_ENTRY_BYTES) throw badRequest('历史记录过大', 'History entry is too large')
        const filtered = current.entries.filter(
          item => item.id !== entry.id && !(item.prompt && item.prompt === entry.prompt && item.title === entry.title),
        )
        const entries = [entry, ...filtered].slice(0, limit)
        return { next: { entries }, result: entry }
      })
    },
    remove(id) {
      return store.update(current => {
        if (typeof id !== 'string' || !id) throw badRequest('缺少历史记录 id', 'Missing history entry id')
        const entries = current.entries.filter(item => item.id !== id)
        return {
          next: { entries },
          result: { id },
          changed: entries.length !== current.entries.length,
        }
      })
    },
  }
}
