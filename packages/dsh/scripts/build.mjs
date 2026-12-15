// Builds dist/index.js (host, Node ESM) and dist/client.js (browser IIFE that
// registers with dsh's window.__ModuleLoader__). Supports `--test-only` to
// emit only `test/.build/client.mjs` without touching `dist/`.
import { EDITOR_JSX } from '@mindmap-prompt/editor/jsx-config.js'
import { build, context, transform } from 'esbuild'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const watch = args.has('--watch')
const testOnly = args.has('--test-only')

/** Minify imported `.css` files at build time and inline them as strings. */
const inlineMinifiedCss = {
  name: 'inline-minified-css',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async ({ path }) => {
      const raw = await readFile(path, 'utf8')
      const { code } = await transform(raw, { loader: 'css', minify: true })
      return { contents: `export default ${JSON.stringify(code.trim())}`, loader: 'js' }
    })
  },
}

const jsx = {
  ...EDITOR_JSX,
  loader: { '.js': 'jsx', '.jsx': 'jsx' },
  plugins: [inlineMinifiedCss],
}

const hostConfig = {
  absWorkingDir: root,
  entryPoints: ['src/host/index.js'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  logLevel: 'warning',
}

const clientConfig = {
  absWorkingDir: root,
  entryPoints: ['src/client/entry.jsx'],
  outfile: 'dist/client.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  logLevel: 'warning',
  ...jsx,
}

const testBundleConfig = {
  absWorkingDir: root,
  entryPoints: ['test/client-entry.mjs'],
  outfile: 'test/.build/client.mjs',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'warning',
  ...jsx,
}

if (testOnly) {
  await build(testBundleConfig)
} else if (watch) {
  await rm(join(root, 'dist'), { recursive: true, force: true })
  const [hostCtx, clientCtx] = await Promise.all([context(hostConfig), context(clientConfig)])
  await Promise.all([hostCtx.watch(), clientCtx.watch()])
  console.log('watching src/ -> dist/index.js, dist/client.js')
} else {
  // Build to temp files and rename into place so a running dsh desktop's plugin
  // reload never observes a missing or partially-written dist file.
  const tmp = await mkdtemp(join(dirname(root), '.dsh-build-'))
  try {
    await Promise.all([
      build({ ...hostConfig, outfile: join(tmp, 'index.js') }),
      build({ ...clientConfig, outfile: join(tmp, 'client.js') }),
    ])
    await mkdir(join(root, 'dist'), { recursive: true })
    await Promise.all([
      rename(join(tmp, 'index.js'), join(root, 'dist/index.js')),
      rename(join(tmp, 'client.js'), join(root, 'dist/client.js')),
    ])
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
  console.log('built dist/index.js, dist/client.js')
}
