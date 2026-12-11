import type { ReactNode } from 'react'

/* Presentational only: line icons drawn with the current text colour, and the brand mark. */
const PATHS = {
  practice: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </>
  ),
  interview: (
    <>
      <rect x="3" y="6" width="12" height="12" rx="2.5" />
      <path d="m15 10.5 6-3.5v10l-6-3.5" />
    </>
  ),
  progress: (
    <>
      <path d="M4 5v14h16" />
      <path d="m8 15 3-4 3 2 4-6" />
    </>
  ),
  models: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h8M20 7h-2" />
      <circle cx="15" cy="7" r="2.5" />
      <path d="M4 17h2M12 17h8" />
      <circle cx="9" cy="17" r="2.5" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  next: <path d="M5 12h14m-6-6 6 6-6 6" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />,
  sound: (
    <>
      <path d="M4 10v4h3l5 4V6l-5 4H4Z" />
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  retry: <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5" />,
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </>
  ),
  upload: <path d="M12 16V5m-5 5 5-5 5 5M5 19h14" />,
  spark: <path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z" />,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}

/** The brand mark: a speech bubble that stops on a dash, mid-sentence. */
export function Logo() {
  return (
    // Opening quotation marks and the line where the sentence stops short. Kept plain: a painted icon was tried and rejected.
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="#1c1e22" /><path d="M13.2 8C9.6 9.2 7 12 7 15.6a3.6 3.6 0 1 0 3.6-3.6c-.3 0-.6.04-.9.1.6-1.3 2-2.3 4.1-2.9Z" fill="#fff" /><path d="M23.2 8c-3.600 1.200-6.200 4-6.200 7.600a3.600 3.600 0 1 0 3.600-3.600c-.3 0-.6.04-.9.1.6-1.300 2-2.300 4.100-2.900Z" fill="#fff" /><rect x="7" y="22.500" width="18" height="2.500" rx="1.250" fill="#6f8cff" />
    </svg>
  )
}
