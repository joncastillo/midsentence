import { defaultLimits, type LetterLimits } from './letterLimits'
import { jobsApi } from './jobsApi'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { LABEL, modelLabel, useWriters } from '../writers'
import { coachModel } from '../practice/practiceApi'

type Task = 'Question' | 'Chat' | 'Resume' | 'Letter' | 'Research' | 'Judge'
type Choices = Partial<Record<Task, string>>
const Models = createContext<{ saving:boolean; controls:(disabled:boolean)=>ReactNode; choices: Choices; choose: (task: Task, value: string) => void } | null>(null)

export function JobModels({ children, initial=defaultLimits }: { children: ReactNode; initial?:LetterLimits }) {
  const [choices, set] = useState<Choices>({})
  const [limits,setLimits]=useState(initial)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  async function save(next:LetterLimits) {
    const before=limits
    setLimits(next)
    setSaving(true)
    setError('')
    try { setLimits(await jobsApi.saveLetterLimits(next)) }
    catch { setLimits(before); setError('Could not save review settings. Please try again.') }
    finally { setSaving(false) }
  }
  const controls=(disabled:boolean)=><>
    <label className="job-model">Target score
      <select disabled={disabled || saving} value={limits.target} onChange={e=>void save({...limits,target:Number(e.target.value)})}>
        {Array.from({length:21},(_,i)=><option key={i} value={80+i}>{80+i}%</option>)}
      </select>
    </label>
    <label className="job-model">Maximum revisions
      <select disabled={disabled || saving} value={limits.revisions} onChange={e=>void save({...limits,revisions:Number(e.target.value)})}>
        {Array.from({length:11},(_,i)=><option key={i} value={i}>{i || '0 · Score only'}</option>)}
      </select>
    </label>
    {error && <small role="alert">{error}</small>}
  </>
  return <Models.Provider value={{ saving, controls, choices, choose: (task, value) => set(old => ({ ...old, [task]: value })) }}>{children}</Models.Provider>
}

export function useJobModel(task: Task) {
  const { choices, choose, saving, controls } = useContext(Models)!
  const value = choices[task] || ''
  const web = task === 'Research'
  const picker = (disabled: boolean) => <TaskModel task={task} value={value} disabled={disabled} onChange={v=>choose(task,v)} />
  return { picker, saving, controls, model: () => value || (web || task === 'Judge' ? '' : coachModel()) }
}

export function TaskModel({ task, value, disabled, onChange }: {
  task: Task | 'Story coach' | 'Interviewer' | 'Vision'
  value: string
  disabled: boolean
  onChange: (v: string) => void
}) {
  const writers = useWriters()
  const web = task === 'Research'
  const providers = writers?.order.filter(p => !writers.off.includes(p) && writers.providers[p]?.ready && (task!=='Vision'||p!=='codex') && (!web || p === 'codex' || p === 'claude_code')) ?? []
  const first = providers[0]
  const available = providers.some(p => writers?.providers[p].models.some(m => value === 'pick:' + p + ':' + m.id))
  return (
    <label className="job-model" title="Applies only to this task. An explicit choice disables automatic fallback.">
      {task} model
      <select disabled={disabled} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{task === 'Vision' ? 'Available vision writer' : task === 'Judge' ? 'Same as letter' : web ? 'Default web writer' : 'Current writer'}{task !== 'Judge' && task!=='Vision' && first && writers ? ' · ' + LABEL[first] + ' · ' + modelLabel(writers, first) : ''}</option>
        {value && !available && <option value={value} disabled>Unavailable · {value.slice(5)}</option>}
        {providers.map(p => <optgroup key={p} label={LABEL[p]}>
          {writers!.providers[p].models.map(m => <option key={m.id} value={'pick:' + p + ':' + m.id}>{LABEL[p]} · {m.label}</option>)}
        </optgroup>)}
      </select>
    </label>
  )
}
