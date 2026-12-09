/**
 * Atomic disk writes with temp-file cleanup, serialized write queues, and a
 * concurrency-safe JSON file store with external-change detection (`mtimeMs + size + ino`).
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Write `content` to `file` atomically via a sibling temp file, cleaning up
 * the temp file if writing or renaming fails.
 * @param {string} file
 * @param {string} content
 */
export async function writeAtomic(file, content) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Serialize async operations so concurrent read-modify-write mutations never
 * interleave or clobber each other.
 */
export function createWriteQueue() {
  let tail = Promise.resolve()
  return fn => {
    const run = tail.then(fn)
    tail = run.catch(() => {})
    return run
  }
}

/**
 * Concurrency-safe JSON file store backed by a single serialized queue and
 * `(mtimeMs, size, ino)` cache validation. All reads and writes go through the queue
 * so cold-start reads can never overwrite newer writes, and external edits by
 * another process/host are picked up automatically on the next operation.
 * @template T
 * @param {string} file
 * @param {{ parse: (raw: any) => T, defaultValue: () => T, pretty?: boolean }} options
 */
export function createJsonFileStore(file, { parse, defaultValue, pretty = false }) {
  const queue = createWriteQueue()
  /** @type {T | undefined} */
  let cache
  /** @type {{ mtimeMs: number, size: number, ino: number } | null} */
  let cachedStat = null

  const readDisk = async () => {
    try {
      const info = await stat(file)
      if (cache !== undefined && cachedStat && info.mtimeMs === cachedStat.mtimeMs && info.size === cachedStat.size && info.ino === cachedStat.ino) {
        return cache
      }
      const parsed = parse(JSON.parse(await readFile(file, 'utf8')))
      cache = parsed
      cachedStat = { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino }
      return cache
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.warn(`[mindmap-prompt] ignoring unreadable ${file}: ${error?.message || error}`)
      }
      cache = defaultValue()
      cachedStat = null
      return cache
    }
  }

  return {
    file,
    read() {
      return queue(() => readDisk())
    },
    /**
     * @template R
     * @param {(current: T) => Promise<{ next: T, result: R, changed?: boolean }> | { next: T, result: R, changed?: boolean }} mutator
     * @returns {Promise<R>}
     */
    update(mutator) {
      return queue(async () => {
        const current = await readDisk()
        const { next, result, changed = true } = await mutator(current)
        if (changed) {
          const content = pretty ? JSON.stringify(next, null, 2) : JSON.stringify(next)
          await writeAtomic(file, content)
          const info = await stat(file).catch(() => null)
          cache = next
          cachedStat = info ? { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino } : null
        }
        return result
      })
    },
  }
}
