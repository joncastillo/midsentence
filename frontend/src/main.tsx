import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/fraunces/full.css'
import 'flag-icons/css/flag-icons.min.css'
import './index.css'
import App from './App.tsx'

// Development only: a bench for the splat interviewer (see splat/SplatTrial.tsx). Never part of the built site.
const SplatTrial = import.meta.env.DEV && location.search.includes('splat-trial') ? lazy(() => import('./splat/SplatTrial.tsx')) : null

// The redesign directions for the owner to choose from: the site opened with ?preview (see Preview.tsx).
const Preview = location.search.includes('preview') ? lazy(() => import('./Preview.tsx').then((m) => ({ default: m.Preview }))) : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {Preview ? (
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    ) : SplatTrial ? (
      <Suspense fallback={null}>
        <SplatTrial />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
