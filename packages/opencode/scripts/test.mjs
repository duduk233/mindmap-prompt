import { EDITOR_JSX } from '@mindmap-prompt/editor/jsx-config.js'
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

await build({
  absWorkingDir: root,
  entryPoints: ['test/client-entry.mjs'],
  outfile: 'test/.build/client.mjs',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  logLevel: 'warning',
  ...EDITOR_JSX,
  external: ['react'],
})
const tests = spawnSync(process.execPath, ['--test', 'test/*.test.mjs'], { cwd: root, stdio: 'inherit' })
if (tests.error) throw tests.error
process.exitCode = tests.status ?? 1
