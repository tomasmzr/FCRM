import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useToast } from '../components/Toast'
import { useUpdateSettings } from '../data'
import type { Settings } from '../lib/logic'
import { currentSubscription, disablePush, enablePush, isStandalone, pushSupported } from '../lib/push'
import { errorText, supabase } from '../lib/supabase'

export default function SettingsScreen({ userId, settings: s }: { userId: string; settings: Settings }) {
  const update = useUpdateSettings(userId)
  const qc = useQueryClient()
  const toast = useToast()
  const [push, setPush] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [token, setToken] = useState<string | null>(null)

  useEffect(() => {
    currentSubscription().then((x) => setPush(!!x), () => setPush(false))
  }, [])

  async function run(f: () => Promise<void>) {
    setBusy(true)
    try {
      await f()
    } catch (e) {
      toast(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const togglePush = () => run(async () => {
    if (push) await disablePush()
    else await enablePush()
    setPush(!push)
  })
  const test = () => run(async () => {
    const { data, error } = await supabase.functions.invoke('fcrm-remind', { body: {} })
    if (error) throw error
    toast(data.sent ? 'Enviada. Tiene que llegar en unos segundos.' : 'No se pudo enviar. Desactivá y volvé a activar los avisos.')
  })
  const newToken = () => run(async () => {
    if (s.sync_token_hash && !token && !window.confirm('La clave anterior deja de funcionar y vas a tener que cambiarla en el atajo. ¿Crear otra?')) return
    const { data, error } = await supabase.rpc('fcrm_rotate_sync_token')
    if (error) throw error
    setToken(data as string)
    qc.invalidateQueries({ queryKey: ['settings'] })
  })
  const copy = () => navigator.clipboard.writeText(token!).then(() => toast('Clave copiada'), () => toast('No se pudo copiar. Seleccionala a mano.'))

  return (
    <main className="page">
      <h1>Ajustes</h1>

      <h2>Avisos</h2>
      <section className="card">
        {!pushSupported() || !isStandalone() ? (
          <p>Para recibir avisos, abrí esta página en Safari, tocá Compartir y elegí “Agregar a inicio”. Después entrá desde el ícono.</p>
        ) : null}
        {pushSupported() && (
          <>
            <label className="line">Avisos en este dispositivo
              <input type="checkbox" checked={!!push} disabled={busy || push === null} onChange={togglePush} />
            </label>
            {push && <button className="btn" disabled={busy} onClick={test}>Mandar una prueba</button>}
          </>
        )}
        <label className="line">Hora
          <select className="input auto" value={s.notify_hour} onChange={(e) => update.mutate({ notify_hour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </select>
        </label>
        <label className="line">Personas por día, como máximo
          <select className="input auto" value={s.max_per_day} onChange={(e) => update.mutate({ max_per_day: Number(e.target.value) })}>
            {[1, 2, 3, 5, 10, 20].map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
      </section>

      <h2>Contactos del iPhone</h2>
      <section className="card">
        <p>
          {s.last_sync_at
            ? `Última sincronización: ${new Date(s.last_sync_at).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })}.`
            : 'Todavía no se sincronizaron.'}
        </p>
        <ol>
          <li>
            Creá la clave y copiala.
            {token ? (
              <div className="token"><code>{token}</code><button className="btn small" onClick={copy}>Copiar</button></div>
            ) : (
              <div><button className="btn small" disabled={busy} onClick={newToken}>{s.sync_token_hash ? 'Crear otra clave' : 'Crear clave'}</button></div>
            )}
          </li>
          <li>
            Instalá el atajo y pegá la clave cuando la pida.
            <div><a className="btn small" href="FCRM.shortcut" target="_blank" rel="noreferrer">Instalar atajo</a></div>
          </li>
          <li>En Configuración, Apps, Atajos, Avanzado, activá el permiso para compartir grandes cantidades de datos.</li>
          <li>
            Abrí el atajo con los tres puntos. En “Buscar contactos” activá Limitar con 1, ejecutalo y elegí “Permitir siempre”.
            Repetí con 50, 100 y 200, y después sin límite: si pide el permiso con toda la lista de entrada, iOS falla.
          </li>
          <li>En Atajos, en Automatización, creá una para la app Contactos con “Se cierra” y “Ejecutar inmediatamente”, que ejecute el atajo FCRM.</li>
          <li>Creá otra con “Hora del día”, una vez por día.</li>
        </ol>
      </section>

      <button className="btn" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Salir</button>
    </main>
  )
}
