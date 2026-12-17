async function showForm() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
  const key = 'form-' + tab.id
  const packet = (await chrome.storage.session.get(key))[key]
  if (!packet || packet.expires <= Date.now() || !tab.url?.startsWith('https://')) return
  const get = id => document.getElementById(id)
  get('role').textContent = packet.role
  get('site').textContent = new URL(tab.url).host
  get('files').textContent = [packet.files.resume && 'Resume',packet.files.letter && 'Cover letter'].filter(Boolean).join(', ') || 'No attachments'
  get('review').hidden = false
  get('forget').onclick = async () => { await chrome.storage.session.remove(key); window.close() }
  get('fill').onclick = async () => {
    get('fill').disabled = true
    try {
      const [{result}] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:fillApplication,args:[packet,tab.url]})
      get('status').textContent = result < 0 ? 'Reopen the extension to check the page or prepare again.' :
        'Filled ' + result + ' fields. Check them and complete any remaining questions.'
    } catch { get('status').textContent = 'Unable to access this form. Complete it manually.' }
  }
}
showForm()
