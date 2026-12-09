import { EDITOR_JSX } from '@mindmap-prompt/editor/jsx-config.js'
import { defineConfig, transformWithEsbuild } from 'vite'
import { gui } from '@opencode/plugin/gui/vite'
import { build } from 'esbuild'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
let cleaned = false

export default defineConfig({
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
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
        if (!cleaned && !this.meta?.watchMode) {
          cleaned = true
          await rm(join(root, 'dist'), { recursive: true, force: true })
        }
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
    },
    ...gui({ entry: 'src/gui.jsx' }),
  ],
})
