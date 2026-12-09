/** Remove generated build artifacts, test bundles, and packed tarballs. */
import { readFile, readdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootPkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const workspaces = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : []

for (const ws of workspaces) {
  for (const sub of ['dist', 'test/.build']) {
    await rm(join(root, ws, sub), { recursive: true, force: true })
  }
}

for (const dir of [root, ...workspaces.map(ws => join(root, ws))]) {
  let entries = []
  try { entries = await readdir(dir) } catch { continue }
  for (const name of entries) {
    if (name.endsWith('.tgz')) await rm(join(dir, name), { force: true })
  }
}

console.log('clean: removed generated dist/, test/.build/, and *.tgz artifacts.')
