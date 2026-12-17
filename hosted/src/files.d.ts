// Files bundled into the Worker (see "rules" in wrangler.jsonc): a rented machine's set-up scripts and the companion
// installers as text, the default portrait as bytes.
declare module '*.sh' {
  const text: string
  export default text
}
declare module '*.ps1' {
  const text: string
  export default text
}
declare module '*.py' {
  const text: string
  export default text
}
declare module '*.png' {
  const bytes: ArrayBuffer
  export default bytes
}

declare module '*.txt' { const text: string; export default text }
