import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages 網址為 https://jeff082chen.github.io/fit-log/
// Service worker 預先快取 App 本身，沒有網路時也能開啟；資料由 IndexedDB 保存（見 src/data/persist.ts）。
export default defineConfig({
  base: '/fit-log/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false, // 使用 public/manifest.webmanifest
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,webp,webmanifest}'], navigateFallback: 'index.html' },
    }),
  ],
})
