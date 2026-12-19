import type { ReactNode } from 'react'

/* Presentational only: line icons drawn with the current text colour, and the brand mark. */
const PATHS = {
  bookmark: <path d="M6 3h12v18l-6-4-6 4z" />,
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
  inbox: <path d="M4 13 6.5 5h11L20 13v6H4zM4 13h4.5l1 2.5h5l1-2.5H20" />,
  ban: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.7 5.7 12.6 12.6" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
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
  eye: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2 12s3.6-7 10-7c2 0 3.7.7 5.1 1.6M22 12s-3.6 7-10 7c-2 0-3.7-.7-5.1-1.6" />
      <path d="M4 20 20 4" />
    </>
  ),
  // Subtitles: a screen with two lines of text under it.
  captions: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 11h4M13 11h4M7 15h7" />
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
  // The header's buttons on a phone, where their words do not fit (user, 2026-12-12).
  // Claude Code connected, on a phone (user, 2026-12-12: "claude code on could be the anthropic logo"): a starburst drawn
  // after Claude's mark, not Anthropic's artwork.
  claude: <path d="M14.1 12.6L21.2 14.5M13.6 13.6L17.1 17.1M12.6 14.1L14.5 21.2M11.4 14.1L10.1 19.0M10.4 13.6L5.3 18.7M9.9 12.6L5.0 13.9M9.9 11.4L2.8 9.5M10.4 10.4L6.9 6.9M11.4 9.9L9.5 2.8M12.6 9.9L13.9 5.0M13.6 10.4L18.7 5.3M14.1 11.4L19.0 10.1" strokeWidth="2.4" />,
  plug: <path d="M9 3v5m6-5v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8Zm5.5 9v4" />,
  power: <path d="M12 3v8m5.7-4.7a8 8 0 1 1-11.4 0" />,
  trash: <path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  // The companions' pills (user, 2026-12-13): a cloud for a rented machine, a screen for your PC, a link for a paired one.
  cloud: <path d="M7 18h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.1 4.5 4.5 0 0 0 7 18Z" />,
  pc: <path d="M4 5h16v10H4zM9 19h6M12 15v4" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  grip: (
    <>
      <circle cx="9" cy="6" r="1.2" fill="currentColor" />
      <circle cx="15" cy="6" r="1.2" fill="currentColor" />
      <circle cx="9" cy="12" r="1.2" fill="currentColor" />
      <circle cx="15" cy="12" r="1.2" fill="currentColor" />
      <circle cx="9" cy="18" r="1.2" fill="currentColor" />
      <circle cx="15" cy="18" r="1.2" fill="currentColor" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6" />
      <circle cx="12" cy="7.6" r="0.9" fill="currentColor" />
    </>
  ),
  server: (
    <>
      <rect x="4" y="4" width="16" height="7" rx="1.5" />
      <rect x="4" y="13" width="16" height="7" rx="1.5" />
      <path d="M8 7.5h.01M8 16.5h.01" />
    </>
  ),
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

/** The brand mark: a speech bubble that stops at a cursor, mid-sentence. */
export function Logo() {
  return (
    // A speech bubble whose second line stops short at an orange cursor: the sentence, mid-way. Forest green as the panes.
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7.5" fill="#1d3a2c" /><rect x="0.5" y="0.5" width="31" height="31" rx="7" fill="none" stroke="#fff" strokeOpacity="0.16" /><path d="M9.5 6.5h13A4.5 4.5 0 0 1 27 11v7a4.5 4.5 0 0 1-4.5 4.5H14l-5 4.2v-4.3A4.5 4.5 0 0 1 5 18v-7a4.5 4.5 0 0 1 4.5-4.5Z" fill="#f4f7f2" /><path d="M10 12.2h12" stroke="#1d3a2c" strokeWidth="2.4" strokeLinecap="round" /><path d="M10 17h5.2" stroke="#1d3a2c" strokeWidth="2.4" strokeLinecap="round" /><rect x="18.2" y="14.6" width="2.6" height="4.8" rx="1.3" fill="#e8752f" />
    </svg>
  )
}
