export interface Contact {
  id: string
  name: string
  phones: string[]
  interval_days: number
  last_talked_on: string | null
  added_on: string
  paused: boolean
  skipped_on: string | null
  /** MM-DD */
  birthday: string | null
  birthday_omitted: boolean
}

export interface Settings {
  notify_hour: number
  max_per_day: number
  default_days: number
  last_sync_at: string | null
  sync_token_hash: string | null
}

/** Fecha local como YYYY-MM-DD. */
export function isoDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000

/** Días desde la última charla (o desde que se agregó, si nunca se registró una). */
export function daysSince(c: Contact, today = isoDay()): number {
  return Math.max(0, dayNumber(today) - dayNumber(c.last_talked_on ?? c.added_on))
}

/** Días que faltan para el aviso; 0 o negativo = ya toca. */
export function daysLeft(c: Contact, today = isoDay()): number {
  return dayNumber(c.last_talked_on ?? c.added_on) + c.interval_days - dayNumber(today)
}

/** Gravedad del atraso, relativa al plazo. Mismo criterio que fcrm_claim_due_reminders. */
export const severity = (c: Contact, today = isoDay()): number => -daysLeft(c, today) / c.interval_days

/**
 * Días hasta el próximo cumpleaños (0 = hoy), o null si no está cargado o se omitió.
 * Los del 29/2 se festejan el 28 en años no bisiestos: mismo criterio que fcrm_is_birthday.
 */
export function daysToBirthday(c: Contact, today = isoDay()): number | null {
  if (!c.birthday || c.birthday_omitted) return null
  const year = Number(today.slice(0, 4))
  const inYear = (y: number) => {
    const leap = new Date(y, 1, 29).getMonth() === 1
    return dayNumber(`${y}-${c.birthday === '02-29' && !leap ? '02-28' : c.birthday}`) - dayNumber(today)
  }
  const n = inYear(year)
  return n >= 0 ? n : inYear(year + 1)
}

export const isBirthday = (c: Contact, today = isoDay()): boolean => daysToBirthday(c, today) === 0

/** Los que tienen cumpleaños cargado, del más cercano al más lejano. */
export function byBirthday(list: Contact[], today = isoDay()): Contact[] {
  return list
    .flatMap((c) => { const n = daysToBirthday(c, today); return n === null ? [] : [{ c, n }] })
    .sort((a, b) => a.n - b.n)
    .map((x) => x.c)
}

export const birthdayText = (md: string): string =>
  new Date(2000, Number(md.slice(0, 2)) - 1, Number(md.slice(3))).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' })

/** Le toca hoy: vencido, sin pausar y sin haberlo cambiado por otro. Los cumpleaños van aparte. */
export const isDue = (c: Contact, today = isoDay()): boolean => !c.paused && c.skipped_on !== today && !isBirthday(c, today) && daysLeft(c, today) <= 0

export const plural = (n: number) => (n === 1 ? '1 día' : `${n} días`)

export function agoText(c: Contact, today = isoDay()): string {
  const n = daysSince(c, today)
  if (!c.last_talked_on) return n === 0 ? 'Agregado hoy' : `Agregado hace ${plural(n)}`
  return n === 0 ? 'Hablaron hoy' : `Hablaron hace ${plural(n)}`
}

export function leftText(c: Contact, today = isoDay()): string {
  if (c.paused) return 'Pausado'
  const n = daysLeft(c, today)
  if (n > 0) return `en ${plural(n)}`
  return n === 0 ? 'hoy' : `hace ${plural(-n)}`
}

export type Order = 'nombre' | 'tiempo'
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })

/** Por nombre, o por días restantes (primero los más vencidos; los pausados, al final). */
export function sortContacts(list: Contact[], order: Order, today = isoDay()): Contact[] {
  const byName = (a: Contact, b: Contact) => collator.compare(a.name, b.name)
  if (order === 'nombre') return [...list].sort(byName)
  return [...list].sort((a, b) => Number(a.paused) - Number(b.paused) || daysLeft(a, today) - daysLeft(b, today) || byName(a, b))
}

/** Sin tildes ni mayúsculas, para buscar. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function initials(name: string): string {
  const w = name.replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean)
  return ((w[0]?.[0] ?? '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase()
}

/**
 * Número en el formato de wa.me (código de país, sin signos). Los que no traen "+"
 * se toman como argentinos, y los de 8 dígitos como de Buenos Aires.
 */
export function waNumber(phone: string): string | null {
  let d = phone.replace(/\D/g, '')
  if (phone.trim().startsWith('+') || d.startsWith('00')) {
    d = d.replace(/^00/, '')
    if (d.startsWith('54') && d[2] !== '9') d = `549${d.slice(2)}`
    return d.length >= 8 ? d : null
  }
  if (/^549?\d{10}$/.test(d)) return `549${d.slice(-10)}`
  d = d.replace(/^0/, '')
  if (/^15\d{8}$/.test(d)) d = `11${d.slice(2)}`
  else if (d.length === 8) d = `11${d}`
  else if (d.length === 12) d = d.replace(/^(11|[23]\d{2}|[23]\d{3})15(\d+)$/, '$1$2') // área + 15 + número
  return d.length === 10 ? `549${d}` : null
}
