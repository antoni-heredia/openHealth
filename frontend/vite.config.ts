import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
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
