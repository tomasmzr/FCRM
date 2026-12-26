import type { Session } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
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
  const { pathname } = useLocation()
  // Arrancar arriba al cambiar de sección, pero no al abrir o cerrar una ficha (/c/:id es parte del inicio).
  const section = pathname.split('/')[1].replace(/^c$/, '')
  useEffect(() => { window.scrollTo(0, 0) }, [section])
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
        <Route path="/todos/:id?" element={<People key="todos" view="todos" />} />
        <Route path="/cumples/:id?" element={<People key="cumples" view="cumples" />} />
        <Route path="/c/:id" element={<People key="hoy" view="hoy" />} />
        <Route path="*" element={<People key="hoy" view="hoy" />} />
      </Routes>
      <nav className="nav">
        <NavLink to="/" end aria-label="Para hablar" className={({ isActive }) => (isActive || pathname.startsWith('/c/') ? 'active' : '')}>
          <Icon d="M12 4c-5 0-9 3.200-9 7.300 0 2.300 1.300 4.300 3.300 5.700L5.500 20.500l4-1.800c.8.200 1.600.300 2.500.300 5 0 9-3.300 9-7.500S17 4 12 4zM12 8v4l2.500 1.500" />
        </NavLink>
        <NavLink to="/todos" aria-label="Contactos">
          <Icon d="M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 19.500c0-3.300 2.900-5.500 6.500-5.500s6.500 2.200 6.500 5.500M16 5a3.300 3.300 0 0 1 0 6.200M18 14.300c2.100.700 3.500 2.500 3.500 5.200" />
        </NavLink>
        <NavLink to="/cumples" aria-label="Cumpleaños">
          <Icon d="M4 20.500v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7M2.500 20.500h19M4 16c1.300 0 1.300 1 2.700 1s1.300-1 2.600-1 1.400 1 2.700 1 1.300-1 2.700-1 1.300 1 2.600 1 1.400-1 2.700-1M8 11.500V8M12 11.500V8M16 11.500V8M8 5v-.500M12 5v-.500M16 5v-.500" />
        </NavLink>
        <NavLink to="/ajustes" aria-label="Ajustes">
          <Icon d="M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
        </NavLink>
      </nav>
    </>
  )
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}
