// Injected into the confirmed top frame. Keep this function self-contained.
function fillApplication(packet, destination) {
  if (location.href !== destination || location.protocol !== 'https:' || packet.expires <= Date.now()) return -1
  const values = packet.fields
  const names = {
    'First name': /^(first name|given name|firstname|givenname)$/,
    'Last name': /^(last name|family name|surname|lastname|familyname)$/,
    Email: /^(e ?mail( address)?)$/,
    Phone: /^(tel|phone|mobile|telephone|mobile phone)( number)?$/,
    LinkedIn: /^linked ?in( profile)?( url| link)?$/,
    GitHub: /^git ?hub( profile)?( url| link)?$/,
    full: /^(full name|your name|name)$/,
    resume: /^(attach |upload )?(resume|cv|resume cv|cv resume|curriculum vitae)$/,
    letter: /^(attach |upload )?cover ?letter$/
  }
  const used = new Set()
  for (const input of document.querySelectorAll('input')) {
    if (!['text','email','tel','url','file'].includes(input.type) || input.matches(':disabled') ||
      input.readOnly || input.value || !input.checkVisibility({opacityProperty:true,visibilityProperty:true}) ||
      input.closest('[inert],[aria-hidden=true]') || input.getBoundingClientRect().width < 4) continue
    const label = input.labels?.[0]?.innerText || input.getAttribute('aria-label') ||
      input.placeholder || input.autocomplete || input.name || input.id
    const key = label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z]+/g,' ').trim().replace(/ (required|optional)$/,'')
    const field = Object.keys(names).find(k=>names[k].test(key))
    if (!field || used.has(field)) continue
    if (input.type === 'file') {
      const content = packet.files[field]
      if (!content || (input.accept && !/docx|wordprocessingml|\*\/\*/i.test(input.accept))) continue
      const data = new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(content), c=>c.charCodeAt(0))],
        field === 'resume' ? 'Resume.docx' : 'Cover letter.docx',
        {type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
      input.files = data.files
    } else {
      const value = field === 'full' ? [values['First name'],values['Last name']].filter(Boolean).join(' ') : values[field]
      if (!value?.trim() || (input.maxLength >= 0 && value.length > input.maxLength)) continue
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value.trim())
    }
    used.add(field)
    for (const type of ['input','change']) input.dispatchEvent(new Event(type,{bubbles:true}))
  }
  return used.size
}
