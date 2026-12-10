import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Development only: a bench for the splat interviewer (see splat/SplatTrial.tsx). Never part of the built site.
const SplatTrial = import.meta.env.DEV && location.search.includes('splat-trial') ? lazy(() => import('./splat/SplatTrial.tsx')) : null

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
