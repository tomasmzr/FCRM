import { useState, type FormEvent } from 'react'
import { errorText, supabase } from '../lib/supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (error) setErr(errorText(error))
    setBusy(false)
  }

  return (
    <main className="center">
      <img src="logo.svg" alt="" width={72} height={72} className="logo" />
      <h1>FCRM</h1>
      <form onSubmit={submit}>
        <label>Email
          <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>Contraseña
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        {err && <p className="error" role="alert">{err}</p>}
      </form>
    </main>
  )
}
