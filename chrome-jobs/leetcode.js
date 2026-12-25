// A company's LeetCode problems (user, 2026-12-25), read in the member's own signed-in LeetCode tab. The page's "Search for a
// company" filters one list its backend gives whole (companyTags); a company's problems are the list "<slug>-all", and the
// same with -thirty-days, -three-months and -six-months for what was asked lately. Each problem's statement, examples,
// signature and starting code come from "question". Only what this account may see is read; nothing is submitted.
const LEET = 'https://leetcode.com'
const LEET_MOST = 1000 // problems of one company, the most asked first
const LEET_CODE = ['cpp', 'java', 'python3', 'javascript', 'typescript', 'csharp', 'c', 'golang', 'kotlin', 'swift', 'rust', 'ruby', 'php', 'dart', 'scala']
const leetPause = ms => new Promise(resolve => setTimeout(resolve, ms))

const leetName = s => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ')
  .replace(/\b(pty|ltd|limited|inc|incorporated|llc|plc|corp|corporation|company|co|group|holdings|australia|anz|the)\b/g, ' ').replace(/[^a-z0-9]+/g, '')
/** The company on LeetCode, or the ones with a similar name to choose from: a name is never guessed. */
function leetCompany(tags, name, slug) {
  const wanted = leetName(name) || name.toLowerCase().trim()
  const found = tags.find(t => slug ? t.slug === slug : leetName(t.name) === wanted || t.slug.replace(/-/g, '') === wanted)
  if (found) return { found }
  const close = tags.filter(t => { const n = leetName(t.name); return n.length > 2 && wanted.length > 2 && (n.includes(wanted) || wanted.includes(n)) })
  return { choices: close.sort((a, b) => b.questionCount - a.questionCount).slice(0, 8) }
}

// Runs in the LeetCode tab: its own address, its own sign-in
async function leetRequest(query, variables) {
  if (location.origin !== 'https://leetcode.com') return { error: 'redirect' }
  const csrf = /(?:^|; )csrftoken=([^;]+)/.exec(document.cookie)?.[1]
  const r = await fetch('/graphql/', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(csrf && { 'x-csrftoken': csrf }) }, body: JSON.stringify({ query, variables }) }).catch(() => null)
  if (!r?.ok) return { error: r?.status === 429 ? 'busy' : 'refused' }
  const data = (await r.json().catch(() => null))?.data
  return data ? { data } : { error: 'refused' }
}

async function readLeetCode({ company, slug, quiet, here }, say) {
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  await leetPause(150)
  await chrome.tabs.update(tab.id, { url: LEET + '/problemset/' })
  const ask = async (query, variables = {}) => {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: leetRequest, args: [query, variables] }).catch(() => [])
    return frame?.result || { error: 'refused' }
  }
  let keep = false // left open and shown when the member has something to do there
  const show = async error => {
    if (!quiet) { keep = true; await chrome.tabs.update(tab.id, { active: true }).catch(() => {}) }
    return { error }
  }
  try {
    let who = null
    for (const end = Date.now() + 25000; Date.now() < end && !who?.data;) {
      await leetPause(700)
      const now = await chrome.tabs.get(tab.id).catch(() => null)
      if (!now) return { error: 'closed' }
      if (now.status === 'complete') who = await ask('query{userStatus{isSignedIn isPremium}}')
    }
    if (!who?.data) return (await chrome.permissions.contains({ origins: [LEET + '/*'] })) ? show('refused') : { error: 'access' }
    if (!who.data.userStatus?.isSignedIn) return show('signin')

    await say('Finding the company on LeetCode')
    const tags = (await ask('query{companyTags{name slug questionCount}}')).data?.companyTags
    if (!tags?.length) return { error: 'refused' }
    const { found, choices } = leetCompany(tags, company, slug)
    if (!found) return { error: 'company', choices }

    // MidSentence already has this company's problems: one small request says whether this account may see them, and no more
    if (here?.includes(found.slug)) {
      const { data } = await ask('query($s:String!){favoriteQuestionList(favoriteSlug:$s,limit:1,skip:0){questions{titleSlug}}}', { s: found.slug + '-all' })
      if (data?.favoriteQuestionList?.questions?.length) return { here: { name: found.name, slug: found.slug } }
      return { error: who.data.userStatus.isPremium ? 'empty' : 'premium', name: found.name, count: found.questionCount }
    }

    const list = async favorite => {
      const out = []
      for (let more = true; more && out.length < 5000;) {
        const { data } = await ask('query($s:String!,$skip:Int){favoriteQuestionList(favoriteSlug:$s,limit:100,skip:$skip){questions{questionFrontendId title titleSlug difficulty paidOnly frequency topicTags{name}} hasMore}}', { s: favorite, skip: out.length })
        const page = data?.favoriteQuestionList
        out.push(...(page?.questions || []))
        more = !!page?.hasMore && page.questions.length > 0
        await leetPause(300)
      }
      return out
    }
    await say('Reading the list of problems for ' + found.name)
    const all = await list(found.slug + '-all')
    if (!all.length) return { error: who.data.userStatus.isPremium ? 'empty' : 'premium', name: found.name, count: found.questionCount }
    const recent = {}
    for (const [end, label] of [['six-months', '6 months'], ['three-months', '3 months'], ['thirty-days', '30 days']])
      for (const q of await list(found.slug + '-' + end)) recent[q.titleSlug] = label
    const rank = { '30 days': 3, '3 months': 2, '6 months': 1 }
    const wanted = all.filter(q => /^[\w-]+$/.test(q.titleSlug))
      .sort((a, b) => (rank[recent[b.titleSlug]] || 0) - (rank[recent[a.titleSlug]] || 0) || (b.frequency || 0) - (a.frequency || 0)).slice(0, LEET_MOST)

    const problems = []
    let stopped = ''
    for (let i = 0; i < wanted.length && !stopped; i += 10) {
      const part = wanted.slice(i, i + 10)
      if (!await say('Reading problems: ' + i + ' of ' + wanted.length)) return { error: 'closed' }
      const query = 'query(' + part.map((_, n) => '$s' + n + ':String!').join(',') + '){' +
        part.map((_, n) => 'q' + n + ':question(titleSlug:$s' + n + '){content exampleTestcaseList metaData hints codeSnippets{langSlug code}}').join(' ') + '}'
      const variables = Object.fromEntries(part.map((q, n) => ['s' + n, q.titleSlug]))
      let got = await ask(query, variables)
      if (got.error) { await leetPause(5000); got = await ask(query, variables) }
      if (got.error) { stopped = got.error; break }
      part.forEach((q, n) => {
        const d = got.data['q' + n] || {}
        problems.push({
          id: String(q.questionFrontendId), title: q.title, slug: q.titleSlug, difficulty: q.difficulty[0].toUpperCase() + q.difficulty.slice(1).toLowerCase(),
          frequency: q.frequency || 0, recent: recent[q.titleSlug] || '', topics: (q.topicTags || []).map(t => t.name), hints: d.hints || [],
          html: d.content || '', inputs: d.exampleTestcaseList || [], meta: d.metaData || '',
          code: Object.fromEntries((d.codeSnippets || []).filter(c => LEET_CODE.includes(c.langSlug)).map(c => [c.langSlug, c.code])),
        })
      })
      await leetPause(400)
    }
    if (!problems.length) return { error: stopped || 'refused' }
    return { set: { company: { name: found.name, slug: found.slug }, at: new Date().toISOString(), total: all.length, stopped, problems } }
  } finally {
    if (!keep) await chrome.tabs.remove(tab.id).catch(() => {})
  }
}

chrome.runtime.onMessage.addListener(({ leetcode, key }, sender, respond) => {
  if (!leetcode || sender.origin !== 'https://midsentence.joncastillo.dev' || sender.frameId !== 0 || !sender.tab) return
  const say = step => chrome.tabs.sendMessage(sender.tab.id, { progress: step, key }).then(() => true, () => false) // false: the page is gone
  readLeetCode(leetcode, say).then(respond, () => respond({ error: 'refused' }))
  return true
})
