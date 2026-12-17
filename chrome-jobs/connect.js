async function connect() {
  if (location.origin !== 'http://127.0.0.1:8766' || location.pathname !== '/jobsearch/connect') return
  const key = location.hash.slice(1)
  if (!/^[\w-]{43}$/.test(key)) return
  history.replaceState(null, '', location.pathname)
  const status = document.querySelector('p')
  let reply = {}
  status.textContent = 'Connected. Keep this tab open while MidSentence reads job listings.'
  while (true) {
    const response = await fetch(location.pathname, {
      method: 'POST', headers: { 'X-MS-Scan': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(reply)
    })
    if (!response.ok) throw Error()
    const command = await response.json()
    if (command.finished) break
    reply = {}
    if (command.seq) {
      const result = await chrome.runtime.sendMessage(command).catch(() => ({ error: true }))
      reply = { seq: command.seq, result }
    } else await new Promise(resolve => setTimeout(resolve, 500))
  }
  status.textContent = 'Disconnected. Check Jobs for scan results. You can close this tab.'
}

connect().catch(() => {
  document.querySelector('p').textContent = 'Connection lost. Check the PC companion and retry the scan.'
})
