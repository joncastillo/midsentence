const paths = {
  'www.linkedin.com': [/^\/jobs\/search\/?$/, /^\/jobs\/view\/[^/]+\/?$/],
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
  const pattern = paths[site(target.hostname)]?.[Number(detail)]
  if (target.protocol !== 'https:' || target.username || target.password || target.port || !pattern?.test(target.pathname)) return { error: true }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  try {
    await new Promise(resolve => setTimeout(resolve, 150))
    await chrome.tabs.update(tab.id, { url })
    for (let attempt = 0; attempt < 35; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500))
      const current = await chrome.tabs.get(tab.id)
      if (current.status !== 'complete') continue
      if (!current.url) break
      const landed = new URL(current.url)
      if (!sameSite(landed, target) || !pattern.test(landed.pathname)) break
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: extract, args: [landed.hostname, detail]
      })
      if (frame.result) return frame.result
    }
    return { error: true }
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
