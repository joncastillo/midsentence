import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/imperial-script/latin-400.css' // the name and the page title only (--font-brand)
import 'flag-icons/css/flag-icons.min.css'
import './index.css'
import App from './App.tsx'
import { applyTheme } from './theme'

// Development only: a bench for the splat interviewer (see splat/SplatTrial.tsx). Never part of the built site.
const SplatTrial = import.meta.env.DEV && location.search.includes('splat-trial') ? lazy(() => import('./splat/SplatTrial.tsx')) : null

applyTheme() // before the first paint

// A part of the page that can no longer be loaded: an update removed it, or the connection dropped. Said plainly; never
// reloaded by itself, which could cut off an answer being recorded. (Deploys keep earlier files for two weeks: scripts/keep_assets.mjs.)
window.addEventListener('vite:preloadError', (e) => {
  (e as Event & { payload: Error }).payload.message = 'This part of MidSentence could not be loaded. Reload the page and try again.'
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {SplatTrial ? (
      <Suspense fallback={null}>
        <SplatTrial />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
