/**
 * User template storage: one JSON file per template under `<dataDir>/templates`.
 * All templates are user-saved templates (no auto-cached/pinned distinction),
 * normalized through `toTemplate()` into a flat `{ id, title, updatedAt, nodes, matrix? }` shape.
 */
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { SAFE_ID, toTemplate } from '../model.js'
import { badRequest } from '../error.js'
import { createWriteQueue, writeAtomic } from './fs.js'

const MAX_BYTES = 512 * 1024

/**
 * @typedef {{
 *   id: string,
 *   title: string,
 *   updatedAt: number,
 *   nodes: any[],
 *   matrix?: { rowHeader: string, columns: any[], rows: any[] },
 * }} SavedTemplate
 */

/**
 * @param {string} dir
 */
export function createTemplateStore(dir) {
  const serialize = createWriteQueue()
  const fileOf = id => {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) throw badRequest('模板 id 只能包含字母、数字、- 和 _', 'Template id may only contain letters, digits, - and _')
    return join(dir, `${id}.json`)
  }

  return {
    dir,
    list() {
      return serialize(async () => {
        let names = []
        try {
          names = await readdir(dir)
        } catch (error) {
          if (error?.code === 'ENOENT') return []
          throw error
        }
        const validFiles = names.filter(name => name.endsWith('.json') && SAFE_ID.test(name.slice(0, -5)))
        const loaded = await Promise.all(validFiles.map(async name => {
          try {
            const raw = JSON.parse(await readFile(join(dir, name), 'utf8'))
            if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) return null
            const id = name.slice(0, -5)
            const clean = toTemplate(raw, { id, title: raw.title || id })
            return {
              ...clean,
              updatedAt: Number(raw.updatedAt) || 0,
            }
          } catch (error) {
            if (error?.code !== 'ENOENT') {
              console.warn(`[mindmap-prompt] ignoring unreadable template ${name}: ${error?.message || error}`)
            }
            return null
          }
        }))
        return loaded.filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt)
      })
    },
    save(template) {
      return serialize(async () => {
        if (!template || typeof template !== 'object' || !Array.isArray(template.nodes)) {
          throw badRequest('模板格式不正确', 'Invalid template format')
        }
        const id = String(template.id || '')
        const file = fileOf(id)
        const clean = toTemplate(template, { id, title: template.title })
        const record = { ...clean, updatedAt: Date.now() }
        const body = JSON.stringify(record, null, 2)
        if (Buffer.byteLength(body) > MAX_BYTES) throw badRequest('模板过大（上限 512 KiB）', 'Template is too large (512 KiB limit)')
        await writeAtomic(file, body)
        return record
      })
    },
    remove(id) {
      return serialize(async () => {
        await rm(fileOf(id), { force: true })
        return { id }
      })
    },
  }
}
