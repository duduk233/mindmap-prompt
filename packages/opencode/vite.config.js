import { EDITOR_JSX } from '@mindmap-prompt/editor/jsx-config.js'
import { defineConfig, transformWithEsbuild } from 'vite'
import { gui } from '@opencode/plugin/gui/vite'
import { build } from 'esbuild'
import { utimes } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
// The package exports a DOM-only browser entry (`index.dom.js`) that creates an
// element at module top level. OpenCode's main process evaluates the GUI bundle
// without a DOM to validate it, so resolve the DOM-free entry in both builds.
const decodeNamedCharacterReference = require.resolve('decode-named-character-reference')

export default defineConfig({
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  resolve: {
    alias: {
      'decode-named-character-reference': decodeNamedCharacterReference,
    },
  },
  plugins: [
    {
      name: 'mindmap-react-jsx',
      enforce: 'pre',
      transform(code, id) {
        if (!/\/packages\/editor\/src\/.+\.jsx$/.test(id)) return
        return transformWithEsbuild(code, id, {
          loader: 'jsx',
          ...EDITOR_JSX,
        })
      },
    },
    {
      name: 'mindmap-server',
      async buildStart() {
        const { metafile } = await build({
          absWorkingDir: root,
          entryPoints: { index: 'src/host/index.js', rpc: 'src/rpc.js' },
          outdir: 'dist',
          bundle: true,
          format: 'esm',
          platform: 'node',
          target: 'node22',
          external: ['@opencode/*'],
          metafile: true,
        })
        for (const source of Object.keys(metafile.inputs)) this.addWatchFile(source)
      },
      async writeBundle() {
        // Touch dist/index.js after gui-experimental.cjs is written so OpenCode's
        // watcher reloads the server and re-fetches the fresh GUI bundle together.
        const now = new Date()
        await utimes(join(root, 'dist/index.js'), now, now).catch(() => {})
      },
    },
    ...gui({ entry: 'src/gui.jsx' }),
  ],
})
