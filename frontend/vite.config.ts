import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** sw.js with the files of this build written in (what the web app needs to open without its server). */
const serviceWorker = (): Plugin => ({
  name: 'openhealth-sw',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter(f => f.startsWith('assets/')).sort()
    const page = bundle['index.html']
    const source = fs.readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
    const build = createHash('sha256').update(source + files.join() + (page?.type === 'asset' ? page.source : '')).digest('hex').slice(0, 12)
    this.emitFile({
      type: 'asset', fileName: 'sw.js',
      source: source.replace("['__FILES__']", JSON.stringify([...files, 'icon.svg'].map(f => './' + f))).replace('__BUILD__', build),
    })
  },
})

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Relative asset paths: the same build works at the root or under BASE_PATH (web/ sets <base>)
  base: './',
  // MapLibre is its own chunk (about 1 MB, 270 kB gzipped), loaded only when a map is shown
  build: { chunkSizeWarningLimit: 1100 },
  server: {
    port: 5173,
    fs: { allow: ['..'] }, // core/ lives beside frontend/
    proxy: { '/api': 'http://localhost:3000' },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
