import { useEffect, useState, type FormEvent } from 'react'
import { Logo } from '../Icons'

export type User = { id: number; name: string; is_admin: boolean }
type Policy = { can_register: boolean; needs_invite: boolean }

async function post(path: string, body?: unknown): Promise<User> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  if (!r.ok) {
    const data = await r.json().catch(() => ({}))
    const d = (data as { detail?: unknown }).detail
    throw new Error(typeof d === 'string' ? d : r.status === 422 ? 'Use a name and a password of at least 6 characters.' : 'Something went wrong.')
  }
  return r.json() as Promise<User>
}

export const authApi = {
  me: async (): Promise<User | null> => {
    const r = await fetch('/api/auth/me')
    return r.ok ? ((await r.json()) as User) : null
  },
  logout: () => post('/api/auth/logout').catch(() => null),
}

/** Sign in or create an account. Accounts live on this computer only; each person keeps their own resume and progress. */
export function SignIn({ onUser }: { onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [invite, setInvite] = useState('')
  const [askInvite, setAskInvite] = useState(false) // an existing account joining with its invite code
  const [policy, setPolicy] = useState<Policy>({ can_register: false, needs_invite: false })

  useEffect(() => {
    fetch('/api/auth/policy')
      .then((r) => (r.ok ? (r.json() as Promise<Policy>) : null))
      .then((p) => p && setPolicy(p))
      .catch(() => {})
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    post(`/api/auth/${mode}`, { name, password, invite_code: mode === 'register' || askInvite ? invite : '' })
      .then(onUser)
      .catch((err: Error) => {
        setError(err.message)
        if (mode === 'login' && /invite code/i.test(err.message)) setAskInvite(true)
      })
      .finally(() => setBusy(false))
  }

  return (
    <div className="signin">
      <img className="signin-photo" src="/signin.jpg" alt="" width={832} height={1024} />
      <form className="panel signin-card" onSubmit={submit}>
        <div className="brand">
          <Logo />
          <h1 className="wordmark">MidSentence</h1>
        </div>
        <p className="lede">Practise your interview answers aloud, with a coach who tells you how to make each one better.</p>
        <h2 className="visually-hidden">{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
        <label className="field">
          <span className="field-label">Your name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            required
            maxLength={60}
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'signin-error' : undefined}
          />
        </label>
        <label className="field">
          <span className="field-label">Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'register' ? (policy.needs_invite ? 8 : 6) : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={[mode === 'register' ? 'signin-hint' : '', error ? 'signin-error' : ''].join(' ').trim() || undefined}
          />
          {mode === 'register' && (
            <span className="field-hint" id="signin-hint">
              {policy.needs_invite ? 'At least 8 characters.' : 'At least 6 characters.'} Your resume and progress are saved under this name.
            </span>
          )}
        </label>
        {((mode === 'register' && policy.needs_invite) || (mode === 'login' && askInvite)) && (
          <label className="field">
            <span className="field-label">Invite code</span>
            <input value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" required maxLength={200} />
          </label>
        )}
        {error && <p className="error" role="alert" id="signin-error">{error}</p>}
        <button className="primary big" disabled={busy}>
          {mode === 'login' ? 'Sign in' : 'Create my account'}
        </button>
        {(policy.can_register || mode === 'register') && (
          <button type="button" className="link" onClick={() => (setMode(mode === 'login' ? 'register' : 'login'), setError(null))}>
            {mode === 'login' ? 'New here? Create an account' : 'I already have an account'}
          </button>
        )}
      </form>
    </div>
  )
}
