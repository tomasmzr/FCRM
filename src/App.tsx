import type { Session } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import { useSettings } from './data'
import { configured, errorText, supabase } from './lib/supabase'
import Login from './screens/Login'
import People from './screens/People'
import SettingsScreen from './screens/Settings'

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const qc = useQueryClient()

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      if (!s) qc.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [qc])

  if (!configured) return <main className="center"><h1>FCRM</h1><p>Faltan las variables de Supabase en .env.local.</p></main>
  if (session === undefined) return <div className="spinner" />
  if (!session) return <Login />
  return <Shell userId={session.user.id} />
}

function Shell({ userId }: { userId: string }) {
  const settings = useSettings()
  if (settings.isPending) return <div className="spinner" />
  if (!settings.data) {
    return (
      <main className="center">
        <h1>FCRM</h1>
        <p>{settings.error ? errorText(settings.error) : 'Esta cuenta no está habilitada para usar FCRM.'}</p>
        {settings.error && <button className="btn primary" onClick={() => settings.refetch()}>Reintentar</button>}
        <button className="btn" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Salir</button>
      </main>
    )
  }
  return (
    <>
      <Routes>
        <Route path="/ajustes" element={<SettingsScreen userId={userId} settings={settings.data} />} />
        <Route path="/todos" element={<People all />} />
        <Route path="/todos/:id" element={<People all />} />
        <Route path="/c/:id" element={<People />} />
        <Route path="*" element={<People />} />
      </Routes>
      <nav className="nav">
        <NavLink to="/" end>Para hablar</NavLink>
        <NavLink to="/todos">Contactos</NavLink>
        <NavLink to="/ajustes">Ajustes</NavLink>
      </nav>
    </>
  )
}
