import { useEffect, useState } from 'react'
import { researchPdf } from './documents'

/** Research as the document it is (user, 2026-12-17: "research should show the pdf, not text"; the words are for the AI).
 *  With `url` the PDF kept on the site is shown; with `text` one is made from the words, the same as saving would. */
export function ResearchPdf({ title, name, url, text }: { title: string; name: string; url?: string; text?: string }) {
  const [made, setMade] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    setMade('')
    setError('')
    if (url || !text?.trim()) return
    let active = true, object = ''
    researchPdf(text, title).then((blob) => {
      if (active) setMade((object = URL.createObjectURL(blob)))
    }).catch(() => { if (active) setError('The PDF could not be made from this research. Reload the page and try again.') })
    return () => {
      active = false
      if (object) URL.revokeObjectURL(object)
    }
  }, [url, text, title])
  const src = url ?? made
  if (!src) return <p role={error ? 'alert' : 'status'}>{error || 'Preparing PDF...'}</p>
  return (
    <>
      <iframe className="research-pdf" title={`Interview research: ${title}`} src={src + '#view=FitH&navpanes=0'} />
      <div className="controls">
        <a className="button" href={src} download={name}>Download PDF</a>
        <a href={src} target="_blank" rel="noopener noreferrer">Open PDF in a new tab</a>
      </div>
    </>
  )
}
