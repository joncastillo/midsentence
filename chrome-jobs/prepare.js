// Leave the browser's default link action intact when autofill isn't installed.
document.addEventListener('ms-fill-probe', event => {
  try {
    if (chrome.runtime.id && chrome.runtime.getManifest().permissions.includes('activeTab')) event.preventDefault()
  } catch { /* invalidated by an extension reload */ }
})
document.addEventListener('ms-prepare', async event => {
  const packet = JSON.parse(event.detail)
  const ok = await chrome.runtime.sendMessage({ prepare: packet }).catch(() => false)
  document.dispatchEvent(new CustomEvent(packet.id, { detail: ok }))
})

document.addEventListener('ms-read-posting', async event => {
  if (!navigator.userActivation.isActive || window !== window.top) return
  const {id,url} = JSON.parse(event.detail)
  if (!/^ms-posting-[a-f0-9-]{36}$/.test(id)) return
  try {
    if (!chrome.runtime.id) return
    event.preventDefault()
    const result = await chrome.runtime.sendMessage({posting:url,key:id})
    if(result?.error) document.dispatchEvent(new CustomEvent(id+'-status',{detail:result.error}))
    document.dispatchEvent(new CustomEvent(id,{detail:result?.description || ''}))
  } catch {
    document.dispatchEvent(new CustomEvent(id,{detail:''}))
  }
})

// A company's LeetCode problems (leetcode.js); the answer is JSON text, so the page gets a copy and no live object
document.addEventListener('ms-leetcode', async event => {
  if (!navigator.userActivation.isActive || window !== window.top) return
  const { id, company, slug, quiet, here } = JSON.parse(event.detail)
  if (!/^ms-leetcode-[a-f0-9-]{36}$/.test(id) || typeof company !== 'string') return
  let result
  try {
    if (!chrome.runtime.id) return
    event.preventDefault()
    result = await chrome.runtime.sendMessage({ leetcode: { company, slug: slug || '', quiet: !!quiet, here: Array.isArray(here) ? here : [] }, key: id })
  } catch { /* the extension was reloaded meanwhile */ }
  document.dispatchEvent(new CustomEvent(id, { detail: JSON.stringify(result || { error: 'refused' }) }))
})

chrome.runtime.onMessage.addListener(({progress,key})=>{
  if(progress && /^ms-(posting|leetcode)-[a-f0-9-]{36}$/.test(key))
    document.dispatchEvent(new CustomEvent(key+'-status',{detail:progress}))
})
document.addEventListener('ms-cancel-posting',event=>{
  chrome.runtime.sendMessage({cancelPosting:true,key:event.detail}).catch(()=>{})
})
