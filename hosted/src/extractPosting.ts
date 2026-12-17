/** Read a public posting without sending the member's cookies or following unverified redirects. */
export function postingUrl(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /\.(local|internal|localhost|lan|home|test|invalid)$/i.test(url.hostname)) {
    throw new Error('A public HTTPS posting is required.')
  }
  return url
}

export function structuredDescription(value: unknown): string {
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = structuredDescription(item)
      if (text) return text
    }
  } else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if ([obj['@type']].flat().includes('JobPosting') && typeof obj.description === 'string') return obj.description
    return structuredDescription(obj['@graph'])
  }
  return ''
}

function plainText(html: string) {
  return html.replace(/<(?:br|li|p|div|h[1-6])\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&(?:nbsp|amp|quot|lt|gt|apos|#\d+|#x[\da-f]+);/gi, entity => {
      const key = entity.slice(1,-1).toLowerCase()
      if (key.startsWith('#')) {
        const code = Number(key.slice(1).replace(/^x/, '0x'))
        return code <= 0x10ffff ? String.fromCodePoint(code) : ''
      }
      return ({nbsp:' ',amp:'&',quot:'"',lt:'<',gt:'>',apos:"'"} as Record<string,string>)[key]
    }).replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim()
}

export async function extractPosting(link: string) {
  const signal = AbortSignal.timeout(15000)
  let url = postingUrl(link)
  for (let hop = 0; hop <= 4; hop++) {
    const response = await fetch(url, { redirect: 'manual', signal, headers: { Accept: 'text/html' } })
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel()
      url = postingUrl(new URL(location, url).href)
      continue
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) break
    let structured = '', script = '', fallback = ''
    const parsed = new HTMLRewriter()
      .on('script[type="application/ld+json"]', {
        element() { script = '' },
        text(chunk) {
          script += chunk.text
          if (chunk.lastInTextNode && !structured) {
            try { structured = structuredDescription(JSON.parse(script)) } catch { /* malformed metadata */ }
          }
        },
      })
      .on('[itemprop="description"], [data-automation="jobAdDetails"], [data-automation-id="jobPostingDescription"], .job-description, .show-more-less-html__markup, #jobDescriptionText', {
        text(chunk) { fallback += chunk.text + (chunk.lastInTextNode ? '\n' : '') },
      })
      .transform(response)
    const reader = parsed.body!.getReader()
    let bytes = 0
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > 4000000) { await reader.cancel(); break }
    }
    const text = plainText(structured || fallback)
    if (text.length >= 80 && text.length <= 200000) return text
    break
  }
  throw new Error('No readable posting.')
}
