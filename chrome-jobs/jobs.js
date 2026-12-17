const paths = {
  'www.linkedin.com': [/^\/jobs\/search\/?$/, /^\/jobs\/view\/[^/]+\/?$/],
  'www.seek.com.au': [/^\/[^/]+-jobs\/in-[^/]+$/, /^\/job\/\d+\/?$/],
  'www.glassdoor.com.au': [/^\/Job\/(?:jobs\.htm|[^/]+-jobs[^/]*\.htm)$/, /^\/(job-listing\/|partner\/jobListing.htm)/]
}

function extract(host, detail) {
  if (location.hostname !== host) return { error: true }
  const text = (root, selector) => root.querySelector(selector)?.innerText?.trim() || ''
  if (detail) {
    const description = text(document, '#job-details, .jobs-description__content, .show-more-less-html__markup, [data-testid="expandable-text-box"], [data-automation="jobAdDetails"], [data-test="jobDescriptionContent"], [class*="JobDetails_jobDescription"]')
    return description ? { description: description.slice(0, 200000) } : null
  }
  const jobs = []
  const seen = new Set()
  const selector = 'a[data-automation="jobTitle"], a[href*="/jobs/view/"], a[data-test="job-title"], a[data-test="job-link"]'
  for (const a of document.querySelectorAll(selector)) {
    const card = a.closest('article, li[data-occludable-job-id], li[data-test="jobListing"], .job-card-container, li, [data-test="job-card"]')
    if (!card || !a.href) continue
    const link = new URL(a.href)
    if (link.hostname !== host || link.protocol !== 'https:') continue
    link.hash = ''
    if (host.includes('glassdoor')) {
      const id = link.searchParams.get('jl') || link.searchParams.get('jobListingId')
      if (!id || !/^\d+$/.test(id)) continue
      link.search = '?jl=' + id
    } else link.search = ''
    const title = (text(a, 'strong, [aria-hidden="true"]') || a.innerText || a.getAttribute('aria-label') || '').split('\n')[0].trim()
    const company = text(card, '[data-automation="jobCompany"], .artdeco-entity-lockup__subtitle, .job-card-container__primary-description, [data-test="employer-name"], [class*="EmployerProfile_compactEmployerName"]')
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
  if (/no (matching )?(jobs|results) (found|match)|we couldn.t find any jobs/i.test(document.body.innerText)) return { jobs: [] }
  return null
}

async function read({ url, detail }) {
  const target = new URL(url)
  const pattern = paths[target.hostname]?.[Number(detail)]
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !pattern?.test(target.pathname)) return { error: true }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  try {
    await new Promise(resolve => setTimeout(resolve, 150))
    await chrome.tabs.update(tab.id, { url })
    for (let attempt = 0; attempt < 35; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500))
      const current = await chrome.tabs.get(tab.id)
      if (current.status !== 'complete') continue
      if (!current.url || new URL(current.url).origin !== target.origin || !pattern.test(new URL(current.url).pathname)) break
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: extract, args: [target.hostname, detail]
      })
      if (frame.result) return frame.result
    }
    return { error: true }
  } finally {
    const current = await chrome.tabs.get(tab.id).catch(() => null)
    if (current && !current.active && !current.pendingUrl && current.url === url) await chrome.tabs.remove(tab.id)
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
  if (location.origin !== target.origin || identity(new URL(location.href)) !== identity(target)) return ''
  const render = node => {
    const copy = node.cloneNode(true)
    copy.querySelectorAll('button,script,style,nav,svg,[hidden]').forEach(n=>n.remove())
    copy.querySelectorAll('li').forEach(n=>n.prepend('• '))
    copy.querySelectorAll('br,p,div,li,h1,h2,h3,h4,h5,h6,section').forEach(n=>n.after('\n'))
    return copy.textContent.replace(/[ \t]+/g,' ').replace(/ *\n\s*/g,'\n').trim()
  }
  const selectors = ['[data-automation="jobAdDetails"]','#job-details','.jobs-description__content',
    '.jobs-box__html-content','.description__text .show-more-less-html__markup',
    '[data-test="jobDescriptionContent"]','[class*="JobDetails_jobDescription"]','[itemprop="description"]',
    '[data-testid="expandable-text-box"]','.show-more-less-html__markup']
  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      const value = render(node)
      if (value.length >= 80) return value.slice(0,200000)
    }
  }
  const heading = [...document.querySelectorAll('h1,h2,h3,h4,[role=heading]')].find(n=>/^(about the job|job description|about the role)$/i.test(n.innerText.trim()))
  if (heading) {
    const section = heading.closest('section') || heading.parentElement
    const value = render(section)
    if (value.length>=80 && value.length<=200000) return value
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

async function readPosting(url, source) {
  const target = new URL(url)
  if (target.protocol!=='https:' || target.username || target.password || target.port ||
      !paths[target.hostname]?.[1].test(target.pathname)) return {error:true}
  const tab = await chrome.tabs.create({url:target.href,active:true,openerTabId:source.id,windowId:source.windowId})
  let previous=''
  for (let attempt=0;attempt<120;attempt++) {
    await new Promise(resolve=>setTimeout(resolve,500))
    const current = await chrome.tabs.get(tab.id)
    if (!current.url || new URL(current.url).origin!==target.origin) continue
    const frames = await chrome.scripting.executeScript({target:{tabId:tab.id},func:postingText,args:[target.href]}).catch(()=>[])
    const description=frames[0]?.result
    if (description && description===previous) {
      if (current.active) await chrome.tabs.update(source.id,{active:true}).catch(()=>{})
      return {description}
    }
    previous=description
  }
  return {error:true}
}

chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if (typeof message.posting!=='string' || sender.origin!=='https://midsentence.joncastillo.dev' || sender.frameId!==0 || !sender.tab) return
  readPosting(message.posting,sender.tab).then(respond,()=>respond({error:true}))
  return true
})
