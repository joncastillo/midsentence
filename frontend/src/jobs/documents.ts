// The documents a member gets (user, 2026-12-16: "the resume must be constructed as a word document, the research ... as a
// pdf document"; the text forms are for the AI only). A tailored resume becomes a Word file, research typed or uploaded as
// Word or text becomes a PDF. Both are built in the browser; the libraries load only when a file is made.

/** One line of a resume as the writer marks it (hosted/src/coach.ts tailorResume): name, contact, section, entry, bullet. */
export type ResumeBlock =
  | { t: 'name' | 'contact' | 'section' | 'bullet' | 'para'; text: string }
  | { t: 'entry'; role: string; where: string; when: string }
  | { t: 'gap' }

const DATES = /\b(19|20)\d{2}\b|\bpresent\b|\bcurrent\b|\bnow\b/i

/** The resume's lines read as blocks. A resume written before the marks (or by hand) is read by its shape: the first line
 *  is the name, the lines under it the contact details, a short line on its own before a list a section heading. */
export function parseResume(text: string): ResumeBlock[] {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trimEnd())
  const marked = lines.some((l) => /^#{1,3} /.test(l))
  const out: ResumeBlock[] = []
  let head = !marked // unmarked: still in the name and contact lines at the top
  lines.forEach((raw, i) => {
    const l = raw.trim()
    if (!l) {
      if (out.length && out[out.length - 1].t !== 'gap') out.push({ t: 'gap' })
      if (head && out.some((b) => b.t === 'name')) head = false
      return
    }
    if (l.startsWith('### ')) {
      const parts = l.slice(4).split(/\s+\|\s+/).map((p) => p.trim()).filter(Boolean)
      const when = parts.length > 1 && DATES.test(parts[parts.length - 1]) ? parts.pop()! : ''
      out.push({ t: 'entry', role: parts[0] ?? '', where: parts.slice(1).join(', '), when })
    } else if (l.startsWith('## ')) out.push({ t: 'section', text: l.slice(3).trim() })
    else if (l.startsWith('# ')) out.push({ t: 'name', text: l.slice(2).trim() })
    else if (/^[-*•]\s+/.test(l)) out.push({ t: 'bullet', text: l.replace(/^[-*•]\s+/, '') })
    else if (head) out.push({ t: out.some((b) => b.t === 'name') ? 'contact' : 'name', text: l })
    else if (marked && (out.at(-1)?.t === 'name' || out.at(-1)?.t === 'contact')) out.push({ t: 'contact', text: l })
    else {
      const next = lines[i + 1]?.trim() ?? ''
      const alone = (i === 0 || !lines[i - 1].trim()) && l.length <= 40 && !/[.,;:]$/.test(l) && !!next
      out.push(!marked && alone && (l === l.toUpperCase() || l.split(/\s+/).length <= 4) ? { t: 'section', text: l } : { t: 'para', text: l })
    }
  })
  return out.filter((b, i, all) => b.t !== 'gap' || (i > 0 && i < all.length - 1))
}

/** The resume's text as plain lines, without the marks (for comparing two versions). */
export const plainResume = (text: string) => text.replace(/^#{1,3} /gm, '').replace(/ \| /g, ', ')

export const save = (blob: Blob, name: string) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** The resume as a Word document: A4, Calibri, the name large, sections ruled, each job's dates at the right margin. */
export async function resumeDocx(text: string): Promise<Blob> {
  const { AlignmentType, BorderStyle, Document, Packer, Paragraph, Tab, TabStopType, TextRun } = await import('docx')
  const RIGHT = 9638 // A4 width less 2 cm margins, in twentieths of a point
  const blocks = parseResume(text)
  const paras = blocks.flatMap((b) => {
    switch (b.t) {
      case 'name':
        return [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: b.text, bold: true, size: 40 })] })]
      case 'contact':
        return [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: [new TextRun({ text: b.text, size: 19, color: '444444' })] })]
      case 'section':
        return [new Paragraph({
          spacing: { before: 240, after: 80 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '7F7F7F', space: 2 } },
          children: [new TextRun({ text: b.text.toUpperCase(), bold: true, size: 22, characterSpacing: 20 })],
        })]
      case 'entry':
        return [new Paragraph({
          keepNext: true,
          spacing: { before: 140, after: 40 },
          tabStops: [{ type: TabStopType.RIGHT, position: RIGHT }],
          children: [
            new TextRun({ text: b.role, bold: true }),
            ...(b.where ? [new TextRun({ text: `, ${b.where}` })] : []),
            ...(b.when ? [new TextRun({ children: [new Tab(), b.when], color: '555555' })] : []),
          ],
        })]
      case 'bullet':
        return [new Paragraph({ bullet: { level: 0 }, spacing: { after: 30 }, children: [new TextRun(b.text)] })]
      case 'para':
        return [new Paragraph({ spacing: { after: 80 }, children: [new TextRun(b.text)] })]
      default:
        return []
    }
  })
  const doc = new Document({
    styles: { default: { document: { run: { font: 'Calibri', size: 21 }, paragraph: { spacing: { line: 264 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1000, bottom: 1000, left: 1134, right: 1134 } } }, children: paras }],
  })
  return Packer.toBlob(doc)
}

export async function letterDocx(text: string) {
  const { Document, Packer, Paragraph, TextRun } = await import('docx')
  const children = text.trim().split(/\r?\n/).map(line => new Paragraph({
    spacing: { after: 40, line: 265 },
    children: line.split(/(\*\*.+?\*\*)/g).map(part => new TextRun({
      text: part.replace(/^\*\*|\*\*$/g, ''), bold: part.startsWith('**'), font: 'Calibri', size: 23,
    })),
  }))
  const doc = new Document({ sections: [{ properties: { page: { size: { width: 11906, height: 16838 } } }, children }] })
  return Packer.toBlob(doc)
}

export async function downloadLetter(text: string, company: string, title: string) {
  save(await letterDocx(text), ('Cover letter - ' + company + ' - ' + title).slice(0, 160) + '.docx')
}

export async function downloadResumeDocx(text: string, name: string) {
  save(await resumeDocx(text), `${name}.docx`)
}

// The standard PDF fonts hold Western European letters only: other punctuation becomes its plain form, the rest is dropped
const latin = (s: string) =>
  s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/[–—−]/g, '-')
    .replace(/…/g, '...').replace(/[•▪●◦]/g, '-').replace(/ /g, ' ').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '')

/** An A4 study guide. Draw at print resolution and retain real text and source links. */
export async function researchPdf(text: string, title: string): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const d = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const ink = '#122F42', sea = '#006D68', gold = '#FFCC66', coral = '#F37859', mint = '#80DED0'
  const date = new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
  const font = (size: number, bold = false, color = ink) => d.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(color)
  const wrap = (s: string, width: number) => d.splitTextToSize(latin(s), width) as string[]
  const short = (s: string, n: number) => s.length > n ? s.slice(0, n - 3).trim() + '...' : s
  d.setProperties({ title: latin(title), author: 'MidSentence' })
  let y = 0, section = 0, heading = ''
  const page = (continued = false) => {
    if (y) d.addPage()
    const h = continued ? 25 : 46
    d.setFillColor(ink).rect(0,0,210,h,'F')
    font(9,true,mint).text('MIDSENTENCE    /    INTERVIEW PREP     ' + String(section).padStart(2,'0'),16,11)
    if (continued) font(13,true,'#FFFFFF').text(short(latin(heading),60),16,20)
    else {
      d.setFillColor(gold).rect(16,14,26,1,'F')
      font(21,true,'#FFFFFF')
      let lines = wrap(heading,178)
      if (lines.length > 2) {font(15,true,'#FFFFFF'); lines=wrap(heading,178)}
      d.text(lines.slice(0,2),16,24,{lineHeightFactor:1.06})
      font(10,false,'#D2E8EE').text(wrap(short(title,110),176).slice(0,2),16,37)
    }
    y = h + 10
  }
  const room = (height: number) => { if(y+height>276) page(true) }
  const rows = text.replace(/\r/g,'').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'$1\n$2\n').split('\n')
  let tableRow = 0, stage = 0
  for (const row of rows) {
    const s = row.trim().replace(/\*\*|__/g,'')
    if (!s.startsWith('|')) tableRow=0
    if (!s.startsWith('@stage')) stage=0
    if (!s) continue
    if (/^#\s+/.test(s) || !section) {
      heading = /^#\s+/.test(s) ? s.slice(2) : 'Interview preparation'
      section++; page()
      if (/^#\s+/.test(s)) continue
    }
    if (/^#{2,6}\s/.test(s)) {
      font(14,true,sea)
      const lines=wrap(s.replace(/^#+\s+/,''),171)
      room(18+lines.length*6)
      d.setFillColor(coral).roundedRect(16,y+1,1.6,lines.length*6,0.6,0.6,'F')
      font(14,true,sea).text(lines,21,y+5.7,{lineHeightFactor:1.2})
      y+=lines.length*6+5
      continue
    }
    // A question candidates report (config/interview-research.txt): the question, then where it was asked and its source
    if (/^(?:[-*>]\s*)?@question\s*\|/i.test(s)) {
      const [kind = '', question = '', where = '', ...source] = s.split('|').slice(1).map(x=>x.trim())
      const url=/https?:\/\/\S+/.exec(source.join(' '))?.[0]
      if (question) {
        font(12.5)
        const lines=wrap(question,168)
        font(9)
        const label=wrap([kind,where,url && new URL(url).hostname.replace(/^www\./,'')].filter(Boolean).join('  /  '),168)
        if(lines.length<24) room(lines.length*6.15+label.length*4.4+4)
        d.setFillColor(coral).circle(19,y+2.9,1.25,'F')
        for(const l of lines){ room(6.15); font(12.5).text(l,24,y+4.1); y+=6.15 }
        for(const l of label){ room(4.4); font(9,false,sea); if(url) d.textWithLink(l,24,y+3.3,{url}); else d.text(l,24,y+3.3); y+=4.4 }
        y+=3
        continue
      }
    }
    if (/^@stage\s*\|/i.test(s)) {
      const [name, duration, ...body]=s.split('|').slice(1).map(x=>x.trim())
      if (name && duration && body.length && s.length<480) {
        font(12,true)
        const label=wrap(name+' / '+duration,151)
        font(11)
        const description=wrap(body.join(' '),151)
        const height=10+label.length*5.6+description.length*4.8
        room(height)
        d.setDrawColor(mint).setLineWidth(.7).line(22,y,22,y+height)
        d.setFillColor(sea).circle(22,y+5,4.6,'F')
        font(9,true,'#FFFFFF').text(String(++stage),22,y+6.1,{align:'center'})
        font(12,true).text(label,32,y+5.5)
        font(11).text(description,32,y+7+label.length*5.6)
        y+=height
        continue
      }
    }
    if (/^\|.+\|$/.test(s) && s.length < 600) {
      const cells = s.slice(1,-1).split('|').map(x=>x.trim())
      if(cells.every(x=>/^:?-+:?$/.test(x))) continue
      if(cells.length===3) {
        const widths=[45,60,73]
        const header=tableRow===0
        font(10.5,header)
        const parts=cells.map((c,i)=>wrap(c,widths[i]-6))
        const height=6+Math.max(...parts.map(l=>l.length))*4.65
        room(height+(header?16:0))
        d.setFillColor(header?ink:tableRow%2?'#EAF4F2':'#F7F9FA').rect(16,y,178,height,'F')
        let x=16
        parts.forEach((lines,i)=>{
          font(10.5,header,header?'#FFFFFF':i===0?sea:ink).text(lines,x+3,y+6,{lineHeightFactor:1.2})
          x+=widths[i]
        })
        y+=height+0.6
        tableRow++
        continue
      }
    }
    const link=/^https?:\/\/[^\s]+$/i.test(s)
    const tip=s.startsWith('>')
    const bullet=/^[-*•]\s/.test(s)
    const size=link?9:12.5
    font(size,tip)
    const lines=wrap(s.replace(/^[-*•>]\s*/,''),tip?160:bullet?166:176)
    const step=link?4.4:6.15
    if (lines.length<29) room(lines.length*step+(tip?10:2))
    if (tip && lines.length<29) {
      d.setFillColor('#FFF1D2').roundedRect(16,y,178,lines.length*step+8,2,2,'F')
      d.setFillColor(gold).circle(22,y+6,2,'F')
      y+=4
    }
    for(const [i,l] of lines.entries()){
      room(step)
      if(!i && bullet) d.setFillColor(sea).circle(19,y+2.9,1.25,'F')
      font(size,tip,link?sea:ink)
      if(link) d.textWithLink(l,17,y+3.5,{url:s})
      else d.text(l,tip?28:bullet?24:17,y+4.1)
      y+=step
    }
    y+=tip?7:3
  }
  const pages=d.getNumberOfPages()
  for(let i=1;i<=pages;i++){
    d.setPage(i)
    d.setLineWidth(.35).setDrawColor('#BFD4D7').line(16,281,194,281)
    font(9,false,sea).text('MidSentence    /    '+date,16,288)
    font(9,true).text(i+'   /   '+pages,194,288,{align:'right'})
  }
  return d.output('blob')
}

/** The posting as supplied, without any rewriting or summary. */
/** `link` false for a copy shown inside the page: a link in an embedded PDF opens in the app's own window (user,
 * 2026-12-19: "must launch in a separate one"), so the shown copy has none and the page's own links open a new tab. */
export async function jobDescriptionPdf(text: string, title: string, company: string, url = '', link = true) {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({unit:'mm',format:'a4',compress:true})
  const name = ['Job description',company,title].filter(Boolean).join(' - ')
  pdf.setProperties({title:latin(name),author:'MidSentence'})
  let y = 0
  const page = () => {
    if (y) pdf.addPage()
    pdf.setFillColor('#006D68').rect(18,14,10,1.5,'F')
    pdf.setFont('helvetica','bold').setFontSize(9).setTextColor('#006D68').text('JOB DESCRIPTION',32,16)
    pdf.setFont('helvetica','normal').setTextColor('#546575').text('MidSentence',18,286)
    pdf.text(String(pdf.getNumberOfPages()),192,286,{align:'right'})
    y=28
  }
  page()
  const paragraph = (raw:string,size:number,bold:boolean,color:string) => {
    const value=raw.trim().replace(/\t/g,'    ')
    if (!value) { y+=2; return }
    const step=size*.47
    const font=()=>pdf.setFont('helvetica',bold?'bold':'normal').setFontSize(size).setTextColor(color)
    font()
    // Use the browser's system fonts for lines outside the standard PDF font.
    if (/[^\x20-\x7e\xa0-\xff\u2000-\u206f]/.test(value)) {
      const canvas=document.createElement('canvas')
      canvas.width=1740
      canvas.height=Math.ceil(step*10)
      const ctx=canvas.getContext('2d')!
      ctx.font=(bold?'bold ':'')+(size*10*25.4/72)+'px sans-serif'
      ctx.fillStyle=color
      const draw=(line:string)=>{
        if (y+step>278) page()
        ctx.clearRect(0,0,canvas.width,canvas.height)
        ctx.fillText(line,0,step*7.6,canvas.width)
        pdf.addImage(canvas,'PNG',18,y-step*.76,174,step)
        y+=step
      }
      let line=''
      for(const char of value) {
        if(ctx.measureText(line+char).width>canvas.width) {draw(line);line=''}
        line+=char
      }
      draw(line)
    } else {
      const bullet=/^\u2022 /.test(value)
      const lines=pdf.splitTextToSize(latin(bullet?value.slice(2):value),bullet?166:173) as string[]
      if (bold && y+step+6>278) page()
      lines.forEach((line,i)=>{
        if(y+step>278) page()
        if(bullet && !i) pdf.setFillColor(color).circle(21.2,y-size*.12,.55,'F')
        font().text(line,bullet?25:18,y)
        y+=step
      })
      y+=bullet?.6:1.6
      return
    }
    y+=1
  }
  if(title) paragraph(title,19,true,'#122F42')
  if(company) paragraph(company,12,true,'#006D68')
  if(link && /^https?:\/\//i.test(url)) {
    if(y>270) page()
    pdf.setFont('helvetica','normal').setFontSize(10).setTextColor('#006D68').textWithLink('Open original posting',18,y,{url})
    y+=7
  }
  y+=3
  let listed=false
  for (const line of text.trim().split(/\r\n?|\n/)) {
    const value=line.trim()
    const item=/^[-*\u{2022}] /u.test(value)
    if (listed && !item && value) y+=1.6   // room after a list
    listed=item
    const heading=value.length<85 && (/^(#{1,4} |[A-Z][A-Z &/]{4,}$|[^\u2022-].+:$)/.test(value) ||
      /^(about (us|the role|the job|you|the company)|key responsibilities|responsibilities|requirements|qualifications|benefits|what we offer|how to apply|skills and experience)$/i.test(value))
    if (heading) y+=3
    paragraph(value.replace(/^#{1,4} /,'').replace(/^[-*] /,'\u2022 '),heading?12:11,heading,heading?'#006D68':'#203547')
  }
  return pdf.output('blob')
}

export async function downloadJobDescription(text: string, title: string, company: string, url = '') {
  const name = ['Job description',company,title].filter(Boolean).join(' - ')
  save(await jobDescriptionPdf(text,title,company,url),name.slice(0,160)+'.pdf')
}
