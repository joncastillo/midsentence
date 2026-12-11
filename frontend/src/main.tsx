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
