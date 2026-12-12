// Set-up files for a rented machine are bundled into the Worker as text (see "rules" in wrangler.jsonc).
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
declare module '*.wav' {
  const bytes: ArrayBuffer
  export default bytes
}
