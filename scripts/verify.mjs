/**
 * Repository hygiene & release-readiness checks (zero external dependencies):
 * 1. Publishable package LICENSE files stay in sync with root LICENSE.
 * 2. Publishable package entrypoints (`main`, `exports`, `files`) exist after build.
 * 3. Source, docs, and config files contain no unresolved merge conflict markers
 *    or stray standalone `debugger` statements.
 */
import { access, readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

const exists = async path => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const rootLicense = await readFile(join(root, 'LICENSE'), 'utf8')
const rootPkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const workspaces = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : []

for (const rel of workspaces) {
  const dir = join(root, rel)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  if (pkg.private) continue

  const pkgLicense = await readFile(join(dir, 'LICENSE'), 'utf8')
  if (pkgLicense !== rootLicense) {
    failures.push(`${rel}/LICENSE differs from root LICENSE`)
  }

  const filesPrefixes = (pkg.files ?? []).map(f => f.replace(/^\.\//, '').replace(/\/$/, ''))
  const inFiles = target => {
    const clean = target.replace(/^\.\//, '')
    if (clean === 'package.json') return true
    return filesPrefixes.some(prefix => clean === prefix || clean.startsWith(`${prefix}/`))
  }

  const targets = new Set()
  if (typeof pkg.main === 'string') {
    targets.add(pkg.main)
    if (!inFiles(pkg.main)) failures.push(`${rel}: main "${pkg.main}" is not covered by files whitelist`)
  }
  if (pkg.exports && typeof pkg.exports === 'object') {
    for (const value of Object.values(pkg.exports)) {
      if (typeof value === 'string') {
        targets.add(value)
        if (!inFiles(value)) failures.push(`${rel}: export "${value}" is not covered by files whitelist`)
      }
    }
  }
  for (const entry of pkg.files ?? []) targets.add(entry)

  for (const target of targets) {
    if (!await exists(join(dir, target))) {
      failures.push(`${rel}: missing declared package asset "${target}" (did you run npm run build?)`)
    }
  }
}

const SCAN_EXT = /\.(?:js|mjs|cjs|jsx|css|json|md|yml|yaml)$/
const JS_EXT = /\.(?:js|mjs|cjs|jsx)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', '.build', '.git', 'release'])

async function checkFile(full) {
  const text = await readFile(full, 'utf8')
  const rel = full.slice(root.length + 1)
  if (/^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(text)) {
    failures.push(`${rel}: contains unresolved merge conflict marker`)
  }
  if (JS_EXT.test(rel) && /^\s*debugger\s*;?\s*$/m.test(text)) {
    failures.push(`${rel}: contains stray debugger statement`)
  }
}

async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await scan(full)
      continue
    }
    if (!SCAN_EXT.test(entry.name)) continue
    await checkFile(full)
  }
}

for (const rootFile of ['package.json', 'README.md', 'CONTRIBUTING.md']) {
  const full = join(root, rootFile)
  if (await exists(full)) await checkFile(full)
}
if (await exists(join(root, '.github'))) await scan(join(root, '.github'))
if (await exists(join(root, 'docs'))) await scan(join(root, 'docs'))
await scan(join(root, 'packages'))
await scan(join(root, 'scripts'))

if (failures.length) {
  console.error('Verification failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('verify: all repository and release-manifest checks passed.')
