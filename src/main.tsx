import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { legacyFamilyLink } from './domain/family'
import './styles.css'
import './coast.css'
import './health.css'
import './biweekly.css'
import './pages/review.css'

// 舊書籤只做相容轉址，不帶登入資訊或查詢參數。
function migrateBookmark() {
  const target = legacyFamilyLink(import.meta.env.BASE_URL, location.hash)
  if (target) location.replace(target)
  return !!target
}
if (!migrateBookmark()) {
  window.addEventListener('hashchange', migrateBookmark)
  registerSW({ immediate: true })
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
