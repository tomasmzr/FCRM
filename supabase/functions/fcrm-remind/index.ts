// FCRM · avisos push. Dos formas de llamarla:
//  - pg_cron, cada hora, con x-cron-secret: manda los avisos que correspondan hoy.
//  - la app, con la sesión del usuario: manda una notificación de prueba.
// Secretos propios (el proyecto se comparte): FCRM_VAPID_PUBLIC_KEY, FCRM_VAPID_PRIVATE_KEY,
// FCRM_VAPID_SUBJECT, FCRM_CRON_SECRET. Se publica con --no-verify-jwt: la autorización se hace acá.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2'
import webpush from 'npm:web-push@3.6.7'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

interface Payload { title: string; body: string; url: string; tag: string }
interface Due { user_id: string; contact_id: string; name: string; days: number; talked: boolean; birthday: boolean }

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
webpush.setVapidDetails(
  Deno.env.get('FCRM_VAPID_SUBJECT')!,
  Deno.env.get('FCRM_VAPID_PUBLIC_KEY')!,
  Deno.env.get('FCRM_VAPID_PRIVATE_KEY')!,
)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const secret = Deno.env.get('FCRM_CRON_SECRET')
  if (secret && req.headers.get('x-cron-secret') === secret) {
    const { data, error } = await db.rpc('fcrm_claim_due_reminders')
    if (error) {
      console.error('claim', error.message)
      return json({ error: 'claim failed' }, 500)
    }
    let sent = 0
    for (const d of data as Due[]) {
      const dias = d.days === 1 ? '1 día' : `${d.days} días`
      sent += await send(d.user_id, {
        title: d.birthday ? `Hoy cumple años ${d.name}` : `Hablale a ${d.name}`,
        body: d.birthday ? 'Buen día para saludar.' : d.talked ? `Hace ${dias} que no hablan.` : `Pasaron ${dias} y todavía no registraste una charla.`,
        url: `#/c/${d.contact_id}`,
        tag: d.contact_id,
      })
    }
    return json({ due: (data as Due[]).length, sent })
  }

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
  const { data: { user } } = await db.auth.getUser(jwt)
  if (!user) return json({ error: 'unauthorized' }, 401)
  const sent = await send(user.id, {
    title: 'Notificación de prueba', body: 'FCRM ya puede avisarte en este dispositivo.', url: '#/ajustes', tag: 'test',
  })
  return json({ sent })
})

async function send(userId: string, payload: Payload): Promise<number> {
  const { data: subs } = await db.from('fcrm_push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId)
  let sent = 0
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 12 },
      )
      sent++
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode
      if (code === 404 || code === 410) await db.from('fcrm_push_subscriptions').delete().eq('id', s.id)
      else console.error('push error', code, (e as Error).message)
    }
  }))
  return sent
}
