/**
 * Bundles packages/editor/test/entry.mjs -> test/.build/editor.mjs with JSX
 * transformed to the editor's bound React (`h` / `Fragment`) for Node tests.
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EDITOR_JSX } from '../src/jsx-config.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

await build({
  absWorkingDir: root,
  entryPoints: ['test/entry.mjs'],
  outfile: 'test/.build/editor.mjs',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  ...EDITOR_JSX,
  loader: { '.js': 'jsx', '.jsx': 'jsx' },
  logLevel: 'warning',
})
