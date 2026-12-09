/**
 * Editable prompt templates: a user override lives at
 * `<dataDir>/prompts/<name>.md` and is read on every call (edits apply
 * without a restart); without one, the default from core/prompts.js.
 */
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_PROMPTS, PROMPT_INFO, PROMPT_NAMES } from '../prompts.js'
import { badRequest } from '../error.js'
import { createWriteQueue, writeAtomic } from './fs.js'

const MAX = 40000
const VALID_NAMES = new Set(PROMPT_NAMES)

/** @param {string} dir absolute path of the prompts directory */
export function createPromptStore(dir) {
  const serialize = createWriteQueue()
  const file = name => join(dir, `${name}.md`)
  const check = name => {
    if (!VALID_NAMES.has(name)) throw badRequest(`未知的提示词模板：${String(name)}`)
    return name
  }
  const read = async name => {
    try {
      const text = await readFile(file(name), 'utf8')
      return text.trim() ? { content: text, custom: true } : { content: DEFAULT_PROMPTS[name], custom: false }
    } catch (error) {
      if (error?.code !== 'ENOENT') console.warn(`[mindmap-prompt] ignoring unreadable ${file(name)}: ${error?.message || error}`)
      return { content: DEFAULT_PROMPTS[name], custom: false }
    }
  }
  const resetFile = async name => {
    check(name)
    await rm(file(name), { force: true })
    return { name, ...await read(name) }
  }

  return {
    dir,
    all() {
      return serialize(async () => {
        const entries = await Promise.all(PROMPT_NAMES.map(async name => [name, (await read(name)).content]))
        return Object.fromEntries(entries)
      })
    },
    list() {
      return serialize(() => Promise.all(PROMPT_INFO.map(async info => ({
        ...info,
        ...await read(info.name),
        defaultContent: DEFAULT_PROMPTS[info.name],
        path: file(info.name),
      }))))
    },
    save(name, content) {
      return serialize(async () => {
        check(name)
        if (typeof content !== 'string') throw badRequest('模板内容必须是文本')
        if (content.length > MAX) throw badRequest(`模板太长（超过 ${MAX} 字）`)
        if (!content.trim() || content.trim() === DEFAULT_PROMPTS[name].trim()) return resetFile(name)
        await writeAtomic(file(name), content)
        return { name, ...await read(name) }
      })
    },
    reset(name) {
      return serialize(() => resetFile(name))
    },
  }
}
