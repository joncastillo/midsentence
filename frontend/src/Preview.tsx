import { useState } from 'react'
import './preview.css'

// Three layout directions for the redesign, each in light and dark, for the owner to choose from (open the site with
// ?preview). Nothing here is wired to the app: it is a picture of the Practice home and of a question.
const SECTIONS = [
  { id: 'elevator_pitch', n: '01', title: 'Elevator pitch', note: '16 questions', done: 3, total: 16 },
  { id: 'behavioral', n: '02', title: 'Behavioural', note: '145 questions in 19 groups', done: 12, total: 145 },
  { id: 'technical', n: '03', title: 'Technical and role', note: 'Written from your resume', done: 0, total: 4 },
]
const QUESTIONS = ['Tell me about a time you worked as part of a team to achieve something you couldn’t have done alone.', 'Describe a time you worked closely with someone whose style was very different from yours.', 'Give me an example of a time you helped a teammate who was struggling.', 'Tell me about a time a team you were on wasn’t working well together.']
const NAV = ['Practice', 'Interview', 'Profile', 'Progress']
const NAMES = { a: 'A · Gallery', b: 'B · Soft cards', c: 'C · Workspace' } as const
type Dir = keyof typeof NAMES

function Meter({ done, total }: { done: number; total: number }) {
  return (
    <span className="pv-meter">
      <i style={{ width: `${(100 * done) / total}%` }} />
    </span>
  )
}

function Question() {
  return (
    <div className="pv-question">
      <img className="pv-her" src="/interviewer.jpg" alt="" />
      <div className="pv-qbody">
        <span className="pv-label">Behavioural · Teamwork · 1 of 8</span>
        <h3>{QUESTIONS[0]}</h3>
        <p className="pv-tip">Set up the team goal in a sentence, then spend most of your answer on what you personally did. Aim for 60–150 seconds.</p>
        <div className="pv-actions">
          <button className="pv-primary">Start</button>
          <button>Skip</button>
          <span className="pv-level" aria-hidden="true">{[5, 9, 14, 8, 12, 6, 3, 2, 2, 2].map((h, i) => <i key={i} style={{ height: h * 2 }} />)}</span>
        </div>
      </div>
    </div>
  )
}

function Home({ dir }: { dir: Dir }) {
  if (dir === 'c')
    return (
      <div className="pv-split">
        <aside className="pv-list">
          {SECTIONS.map((s) => (
            <div key={s.id} className="pv-group">
              <div className="pv-grouphead">
                <img src={`/art/${s.id}.jpg`} alt="" />
                <div>
                  <b>{s.title}</b>
                  <span>{s.done} of {s.total} passed</span>
                </div>
              </div>
              {s.id === 'behavioral' && QUESTIONS.map((q, i) => <button key={q} className={`pv-row ${i === 0 ? 'on' : ''}`}>{q}</button>)}
            </div>
          ))}
        </aside>
        <Question />
      </div>
    )
  return (
    <>
      <div className="pv-hero">
        <div>
          <span className="pv-label">Continue</span>
          <h2>Behavioural questions</h2>
          <p>Teamwork and collaboration · question 2 of 8 · best so far 2.6</p>
          <button className="pv-primary">Resume practice</button>
        </div>
        <img src="/art/behavioral.jpg" alt="" />
      </div>
      <div className="pv-cards">
        {SECTIONS.map((s) => (
          <button key={s.id} className="pv-card">
            <img src={`/art/${s.id}.jpg`} alt="" />
            <span className="pv-label">{s.n}</span>
            <b>{s.title}</b>
            <span className="pv-note">{s.note}</span>
            <Meter done={s.done} total={s.total} />
          </button>
        ))}
      </div>
      <Question />
    </>
  )
}

export function Preview() {
  const [dir, setDir] = useState<Dir>('a')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  return (
    <div className="pv-page">
      <div className="pv-chooser">
        {(Object.keys(NAMES) as Dir[]).map((d) => (
          <button key={d} aria-pressed={dir === d} onClick={() => setDir(d)}>{NAMES[d]}</button>
        ))}
        <span />
        <button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</button>
        <button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button>
      </div>
      <div className={`pv pv-${dir}`} data-theme={theme}>
        <nav className="pv-nav">
          <span className="pv-brand"><i />MidSentence</span>
          <div className="pv-links">{NAV.map((n, i) => <a key={n} className={i === 0 ? 'on' : ''}>{n}</a>)}</div>
          <span className="pv-user">Companion off · Ana</span>
        </nav>
        <main className="pv-main"><Home dir={dir} /></main>
      </div>
    </div>
  )
}
