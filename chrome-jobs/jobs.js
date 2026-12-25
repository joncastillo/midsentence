importScripts('leetcode.js')

const paths = {
  'www.linkedin.com': [/^\/jobs\/search(?:-results)?\/?$/, /^\/jobs\/view\/[^/]+\/?$/],
  'www.seek.com.au': [/^\/[^/]+-jobs\/in-[^/]+$/, /^\/job\/\d+\/?$/],
  'www.glassdoor.com.au': [/^\/Job\/(?:jobs\.htm|[^/]+-jobs[^/]*\.htm)$/, /^\/(job-listing\/|partner\/jobListing.htm)/]
}

// SEEK redirects www.seek.com.au to au.seek.com; saved links still use the old address.
const site = host => host === 'au.seek.com' ? 'www.seek.com.au' : host
const sameSite = (a, b) => a.protocol === b.protocol && !a.port && !b.port && site(a.hostname) === site(b.hostname)
const sameUrl = (a, b) => {
  const [x, y] = [new URL(a), new URL(b)]
  return sameSite(x, y) && x.pathname === y.pathname && x.search === y.search
}

async function extract(host, detail, selectedId, allowPanelFallback, deadline) {
  if (location.hostname !== host) return { error: true }
  const linkedin = host === 'www.linkedin.com'
  // LinkedIn can render the results and selected vacancy in separate documents.
  const documents = [document]
  if (linkedin) {
    for (const doc of documents) {
      for (const frame of doc.querySelectorAll('iframe')) {
        const child = frame.contentDocument
        if (child && (child.location.origin === location.origin || child.URL === 'about:srcdoc') && !documents.includes(child)) documents.push(child)
      }
    }
  }
  const text = (root, selector) => root.querySelector(selector)?.innerText?.trim() || ''
  if (detail) {
    for (const doc of documents) {
      const id = new URL(doc.URL).searchParams.get('currentJobId') || new URL(doc.URL).pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1]
      if (linkedin && id && id !== selectedId) continue
      const description = text(doc, '#job-details, .jobs-description__content, .jobs-box__html-content, [data-view-name="job-details-description"], [data-testid="job-details"], .show-more-less-html__markup, [data-testid="expandable-text-box"], [data-automation="jobAdDetails"], [data-test="jobDescriptionContent"], [class*="JobDetails_jobDescription"]')
      if (description) return { description: description.slice(0, 200000) }
    }
    return null
  }
  const jobs = []
  const seen = new Set()
  if (linkedin) {
    for (const doc of documents) {
      for (const card of doc.querySelectorAll('[role="button"][componentkey^="job-card-component-ref-"]')) {
        const id = /^job-card-component-ref-(\d+)$/.exec(card.getAttribute('componentkey'))?.[1]
        const label = card.querySelector('button[aria-label^="Dismiss "]')?.getAttribute('aria-label')
        const title = /^Dismiss (.+) job$/i.exec(label || '')?.[1]
        // The title paragraph includes a second accessible copy, sometimes with "Selected" or "Verified job".
        const paragraphs = [...card.querySelectorAll('p')]
        const index = title ? paragraphs.findIndex(p => p.textContent.includes(title)) : -1
        const company = index >= 0 && paragraphs[index + 1]?.textContent.trim()
        if (!id || !title || !company || seen.has(id)) continue
        seen.add(id)
        jobs.push({url: location.origin + '/jobs/view/' + id + '/', title: title.slice(0, 250), company: company.slice(0, 250),
          location: paragraphs[index + 2]?.textContent.trim().slice(0, 250) || '',
          listed: card.innerText.match(/\d+ (?:hour|day|week)s? ago/i)?.[0] || ''})
        if (jobs.length >= 30) return {jobs}
      }
    }
    if (jobs.length) return {jobs}
  }
  const selector = 'a[data-automation="jobTitle"], a[href*="/jobs/view/"], a[data-test="job-title"], a[data-test="job-link"]'
  const candidates = selector + (linkedin ? ', a[href*="currentJobId="], [data-job-id], [data-occludable-job-id]' : '')
  for (const node of documents.flatMap(doc => [...doc.querySelectorAll(candidates)])) {
    const card = node.closest('article, li, [role="listitem"], .job-card-container, [data-test="job-card"], [data-job-id], [data-occludable-job-id], [data-entity-urn*="jobPosting"]')
    if (!card) continue
    const a = node.matches('a') ? node : node.querySelector('.job-card-list__title, [data-view-name="job-card-title"], a[href*="/jobs/view/"]')
    if (!a) continue
    const cardId = card.dataset.jobId || card.dataset.occludableJobId
    const href = a.href || (linkedin && /^\d+$/.test(cardId || '') && location.origin + '/jobs/view/' + cardId + '/')
    if (!href) continue
    const link = new URL(href)
    if (link.hostname !== host || link.protocol !== 'https:') continue
    link.hash = ''
    if (host.includes('glassdoor')) {
      const id = link.searchParams.get('jl') || link.searchParams.get('jobListingId')
      if (!id || !/^\d+$/.test(id)) continue
      link.search = '?jl=' + id
    } else {
      if (linkedin) {
        const id = link.searchParams.get('currentJobId') || link.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1]
        if (!/^\d+$/.test(id || '')) continue
        link.pathname = '/jobs/view/' + id + '/'
      }
      link.search = ''
    }
    const title = (text(a, 'strong, [aria-hidden="true"]') || a.innerText || a.getAttribute('aria-label') || '').split('\n')[0].trim()
    const company = text(card, '[data-automation="jobCompany"], .artdeco-entity-lockup__subtitle, .job-card-container__primary-description, [data-test="employer-name"], [class*="EmployerProfile_compactEmployerName"], [data-view-name="job-card-company-name"]')
    if (!title || !company || seen.has(link.href)) continue
    seen.add(link.href)
    jobs.push({
      url: link.href, title: title.slice(0, 250), company: company.slice(0, 250),
      location: text(card, '[data-automation="jobLocation"], .artdeco-entity-lockup__caption, .job-card-container__metadata-wrapper, [data-test="emp-location"]').slice(0, 250),
      listed: text(card, 'time, [data-automation="jobListingDate"], [data-test="job-age"]').slice(0, 60),
      description: text(card, '[data-automation="jobShortDescription"], [data-test="job-description"]').slice(0, 1000)
    })
    if (jobs.length >= 30) break
  }
  if (jobs.length) return { jobs }
  if (linkedin && selectedId && allowPanelFallback) {
    for (const doc of documents) {
      // LinkedIn's button cards have a nested "Dismiss <title> job" control.
      // Select the outer result only. Its panel supplies the canonical posting ID.
      const buttons = 'button, [role="button"]'
      const cards = new Map()
      for (const control of doc.querySelectorAll('button, [role="button"], [aria-label^="Dismiss "], [title^="Dismiss "]')) {
        const label = control.getAttribute('aria-label') || control.title || control.textContent.trim()
        const title = /^Dismiss (.+) job$/i.exec(label)?.[1]
        const dismiss = control.closest(buttons)
        const card = dismiss?.parentElement?.closest(buttons)
        if (title && card && !card.matches('a, [aria-label^="Dismiss "]')) cards.set(card, title)
      }
      // Revisit the first (usually preselected) card after the others so that even
      // two jobs with identical titles can be distinguished by a changed panel ID.
      const ordered = [...cards].slice(0, 30)
      const first = ordered[0]?.[0]
      if (ordered.length > 1) ordered.push(ordered.shift())
      for (const [card, title] of ordered) {
        if (Date.now() >= deadline) break
        if (!card.isConnected) continue
        const lines = card.innerText.split(/\n+/).map(line => line.trim()).filter(Boolean)
        const titleIndex = lines.findIndex(line => line.replace(/\s*\(Verified job\)$/i, '').trim() === title)
        const metadata = lines.slice(titleIndex + 1).filter(line => !/^\(?verified job\)?$/i.test(line))
        if (titleIndex < 0 || !metadata[0]) continue
        const previousId = new URL(location.href).searchParams.get('currentJobId')
        const selected = card.getAttribute('aria-pressed') === 'true' || card.getAttribute('aria-selected') === 'true' ||
          /^Selected,/i.test(card.getAttribute('aria-label') || card.textContent.trim())
        card.click()
        const until = Math.min(deadline, Date.now() + 1800)
        do {
          const id = new URL(location.href).searchParams.get('currentJobId')
          const panelLink = [...doc.querySelectorAll('a[href*="/jobs/view/"]')].find(a =>
            a.origin === location.origin && a.pathname.replace(/\/$/, '') === '/jobs/view/' + id && a.innerText.trim() === title)
          if (/^\d+$/.test(id || '') && (id !== previousId || selected) && panelLink) {
            if (!seen.has(id)) {
              seen.add(id)
              const job = {url: panelLink.origin + panelLink.pathname, title, company: metadata[0].slice(0,250),
                location: (metadata[1] || '').slice(0,250), listed: card.innerText.match(/\d+ (?:hour|day|week)s? ago/i)?.[0] || ''}
              if (card === first) jobs.unshift(job)
              else jobs.push(job)
            }
            break
          }
          await new Promise(resolve => setTimeout(resolve, 100))
        } while (Date.now() < until)
      }
      if (jobs.length) return { jobs }
      // The selected title and employer can both be plain links without headings or legacy classes.
      const panelId = new URL(location.href).searchParams.get('currentJobId')
      const posting = [...doc.querySelectorAll('a[href*="/jobs/view/"]')].find(a => a.origin === location.origin &&
        a.pathname.replace(/\/$/, '') === '/jobs/view/' + panelId && a.innerText.trim())
      for (let section = posting?.parentElement; section && !section.matches('body,html'); section = section.parentElement) {
        if (section.querySelector('[aria-label^="Dismiss "], [title^="Dismiss "]')) break
        const employer = section.querySelector('a[href*="/company/"]')
        const company = employer?.innerText.trim() || employer?.getAttribute('aria-label')?.match(/^Company, (.+?)\.?$/i)?.[1]
        if (company && /^\d+$/.test(panelId || '')) return {jobs:[{url:posting.origin + posting.pathname,
          title:posting.innerText.trim(), company, location:''}]}
      }
      const heading = doc.querySelector('.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, h1:has(a[href*="/jobs/view/"])')
      const titleLink = heading?.querySelector('a[href]')
      if (!heading || !/^\d+$/.test(selectedId)) continue
      if (titleLink && new URL(titleLink.href).pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1] !== selectedId) continue
      const company = text(doc, '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name')
      const title = heading.innerText.trim()
      if (company && title) return { jobs: [{url: location.origin + '/jobs/view/' + selectedId + '/', title, company,
        location: text(doc, '.job-details-jobs-unified-top-card__tertiary-description-container').split('·')[0].trim()}] }
    }
  }
  if (/no (matching )?(jobs|results) (found|match)|we couldn.t find any jobs/i.test(document.body.innerText)) return { jobs: [] }
  return null
}

async function read({ url, detail }) {
  const target = new URL(url)
  const pattern = paths[site(target.hostname)]?.[Number(detail)]
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !pattern?.test(target.pathname)) return { error: true }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  try {
    await new Promise(resolve => setTimeout(resolve, 150))
    await chrome.tabs.update(tab.id, { url })
    const deadline = Date.now() + 20000
    for (let attempt = 0; Date.now() < deadline; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500))
      const current = await chrome.tabs.get(tab.id)
      if (!current.url || current.url === 'about:blank') continue
      const landed = new URL(current.url)
      if (/^\/(login|uas\/login|authwall|checkpoint)(\/|$)/.test(landed.pathname)) return {error:'signin'}
      const linkedin = target.hostname === 'www.linkedin.com'
      const selectedId = landed.searchParams.get('currentJobId') || landed.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1]
      const splitDetail = linkedin && detail && paths[target.hostname][0].test(landed.pathname) && selectedId
      if (!sameSite(landed, target) || !(pattern.test(landed.pathname) || splitDetail)) return {error:'redirect'}
      if (linkedin && detail && selectedId !== target.pathname.match(/(?:^|[/-])(\d+)\/?$/)?.[1]) return {error:'redirect'}
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: extract, args: [landed.hostname, detail, selectedId || null, attempt >= 3, deadline]
      }).catch(() => [])
      if (frame?.result) return frame.result
      if (linkedin && detail) {
        const [posting] = await chrome.scripting.executeScript({target:{tabId:tab.id}, func:postingText, args:[url]}).catch(() => [])
        if (typeof posting?.result === 'string' && posting.result) return {description:posting.result}
      }
    }
    const access = await chrome.permissions.contains({origins:[target.origin + '/*']})
    return { error: access ? (detail ? 'description' : 'results') : 'access' }
  } finally {
    const current = await chrome.tabs.get(tab.id).catch(() => null)
    if (current && !current.active && !current.pendingUrl && current.url && sameUrl(current.url, url)) await chrome.tabs.remove(tab.id)
  }
}

chrome.runtime.onMessage.addListener((command, sender, respond) => {
  if (sender.url?.split('#')[0] !== 'http://127.0.0.1:8766/jobsearch/connect' || sender.frameId !== 0) return
  read(command).then(respond, () => respond({ error: true }))
  return true
})

chrome.runtime.onMessage.addListener(({prepare}, sender, respond) => {
  if (!prepare || sender.origin !== 'https://midsentence.joncastillo.dev' || sender.frameId !== 0) return
  async function stage() {
    const url = new URL(prepare.url)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    const tab = await chrome.tabs.create({url:url.href})
    const key = 'form-' + tab.id
    const expires = Date.now() + 900000
    await chrome.alarms.create(key, {when:expires})
    await chrome.storage.session.set({[key]: {...prepare, expires}})
    return true
  }
  stage().then(respond, () => respond(false))
  return true
})
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove('form-' + id))
chrome.alarms.onAlarm.addListener(({name}) => {
  if (name.startsWith('form-')) chrome.storage.session.remove(name)
})

// Runs in the posting tab. Restrict extraction to the selected vacancy, never the entire page.
function postingText(expected) {
  const target = new URL(expected)
  const identity = u => u.hostname.includes('glassdoor') ? u.searchParams.get('jl') || u.searchParams.get('jobListingId')
    : u.pathname.match(/(\d+)\/?$/)?.[1] || u.searchParams.get('currentJobId') || u.pathname
  if (document.querySelector('input[type=password]') || /\/(login|authwall|checkpoint|signin)(\/|$)/i.test(location.pathname)) return {error:'signin'}
  if (location.origin !== target.origin || identity(new URL(location.href)) !== identity(target)) return {error:'redirect'}
  const render = node => {
    const copy = node.cloneNode(true)
    copy.querySelectorAll('button,script,style,nav,svg,[hidden]').forEach(n=>n.remove())
    copy.querySelectorAll('li').forEach(n=>n.prepend('• '))
    // Headings keep their place in the PDF: the site's own, and a paragraph that is only bold words
    copy.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(n=>n.prepend('## '))
    copy.querySelectorAll('p,div').forEach(n=>{
      const only=n.children.length===1 && /^(STRONG|B)$/.test(n.children[0].tagName) && n.textContent.trim()===n.children[0].textContent.trim()
      if(only && n.textContent.trim().length<=80) n.prepend('## ')
    })
    copy.querySelectorAll('br,p,div,li,h1,h2,h3,h4,h5,h6,section').forEach(n=>n.after('\n'))
    return copy.textContent.replace(/[ \t]+/g,' ').replace(/ *\n\s*/g,'\n').trim()
  }
  const selectors = ['[data-automation="jobAdDetails"]','#job-details','.jobs-description__content',
    '.jobs-box__html-content','.description__text .show-more-less-html__markup',
    '[data-test="jobDescriptionContent"]','[class*="JobDetails_jobDescription"]','[itemprop="description"]',
    '[data-testid="expandable-text-box"]','.show-more-less-html__markup','[data-testid="job-details"]',
    '[data-view-name="job-details-description"]','[data-automation="jobAdDescription"]']
  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      const value = render(node)
      if (value.length >= 80) return value.slice(0,200000)
    }
  }
  // Some LinkedIn layouts render the heading as plain text rather than an h2.
  const heading = [...document.querySelectorAll('h1,h2,h3,h4,[role=heading],p,strong,span')].find(n=>
    n.childElementCount<3 && /^(about the job|job description|about the role)$/i.test(n.textContent.trim()))
  if (heading) {
    let section=heading.parentElement
    for(let level=0;level<5 && section && !section.matches('body,main,html,[role=main]');level++,section=section.parentElement) {
      if (section.querySelector('form,nav,[role=navigation]')) break
      const value=render(section)
      if (value.length>=80 && value.length<=200000) return value
    }
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent)
      for (const item of [data].flat().flatMap(o=>o?.['@graph'] || [o])) {
        if (![item?.['@type']].flat().includes('JobPosting') || typeof item.description!=='string') continue
        const template = document.createElement('template')
        template.innerHTML = item.description
        const value = render(template.content)
        if (value.length>=80) return value.slice(0,200000)
      }
    } catch { /* The site may still be preparing its structured data. */ }
  }
  return ''
}

const pendingReads = new Map()
async function readPosting(url, source, key, signal) {
  const target = new URL(url)
  if (target.protocol!=='https:' || target.username || target.password || target.port ||
      !paths[site(target.hostname)]?.[1].test(target.pathname)) return {error:'link'}
  const tab = await chrome.tabs.create({url:target.href,active:true,openerTabId:source.id,windowId:source.windowId})
  const deadline=Date.now()+10000
  let previous='', reason='loading', reported=''
  const finish=async result=>{
    const current=await chrome.tabs.get(tab.id).catch(()=>null)
    if (current?.active && !signal.aborted && result.error!=='signin')
      await chrome.tabs.update(source.id,{active:true}).catch(()=>{})
    return result
  }
  while (!signal.aborted && Date.now()<deadline) {
    await new Promise(resolve=>setTimeout(resolve,350))
    if(signal.aborted) break
    const current=await chrome.tabs.get(tab.id).catch(()=>null)
    if(!current) return {error:'closed'}
    if (!current.url || current.url==='about:blank') {
      // Chrome hides the address of a site the extension has no access to.
      const allowed=await chrome.permissions.contains({origins:[target.origin+'/*']})
      reason=!allowed?'access':current.status==='complete' && !current.url?'moved':'loading'
      continue
    }
    const landed=new URL(current.url)
    if(!sameSite(landed,target)) { reason='redirect'; continue }
    const expected=new URL(target)
    expected.hostname=landed.hostname
    const frames=await chrome.scripting.executeScript({target:{tabId:tab.id},func:postingText,args:[expected.href]}).catch(()=>[])
    const value=frames[0]?.result
    if (typeof value==='string' && value && value===previous) return finish({description:value})
    previous=typeof value==='string'?value:''
    reason=value?.error || (value===undefined?'access':previous?'checking':'missing')
    if(reason==='signin') return {error:reason}
    if(reason!==reported) {
      reported=reason
      chrome.tabs.sendMessage(source.id,{progress:reason,key}).catch(()=>{})
    }
  }
  return finish({error:reason})
}

chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if (sender.origin!=='https://midsentence.joncastillo.dev' || sender.frameId!==0 || !sender.tab) return
  const key=sender.tab.id+':'+message.key
  if(message.cancelPosting){pendingReads.get(key)?.abort();return}
  if(typeof message.posting!=='string') return
  const controller=new AbortController()
  pendingReads.set(key,controller)
  readPosting(message.posting,sender.tab,message.key,controller.signal).then(respond,()=>respond({error:'access'}))
    .finally(()=>pendingReads.delete(key))
  return true
})
