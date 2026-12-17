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

async function read({ url, detail }, foreground = false) {
  const target = new URL(url)
  const pattern = paths[target.hostname]?.[Number(detail)]
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !pattern?.test(target.pathname)) return { error: true }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: foreground })
  try {
    await new Promise(resolve => setTimeout(resolve, 150))
    await chrome.tabs.update(tab.id, { url })
    for (let attempt = 0; attempt < (foreground ? 100 : 35); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500))
      const current = await chrome.tabs.get(tab.id)
      if (current.status !== 'complete') continue
      if (foreground) {
        if (!current.url) continue
        const actual = new URL(current.url)
        if (actual.origin !== target.origin || !pattern.test(actual.pathname)) continue
        const identity = u => u.hostname.includes('glassdoor') ? u.searchParams.get('jl') || u.searchParams.get('jobListingId')
          : u.pathname.match(/(\d+)\/?$/)?.[1] || u.pathname
        if (identity(actual) !== identity(target)) break
      }
      if (!current.url || new URL(current.url).origin !== target.origin || !pattern.test(new URL(current.url).pathname)) break
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: extract, args: [target.hostname, detail]
      })
      if (foreground && (frame.result?.description?.length ?? 0) < 80) continue
      if (frame.result) return frame.result
    }
    return { error: true }
  } finally {
    const current = await chrome.tabs.get(tab.id).catch(() => null)
    if (!foreground && current && !current.active && !current.pendingUrl && current.url === url) await chrome.tabs.remove(tab.id)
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

// A member explicitly requested a posting. Leave the tab open for comparison.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (typeof message.posting !== 'string' || sender.origin !== 'https://midsentence.joncastillo.dev' || sender.frameId !== 0) return
  read({url:message.posting,detail:true},true).then(respond,()=>respond({error:true}))
  return true
})
