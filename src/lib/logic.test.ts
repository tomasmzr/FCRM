import { describe, expect, it } from 'vitest'
import { agoText, birthdayText, byBirthday, daysLeft, daysToBirthday, fold, initials, isBirthday, isDue, leftText, severity, sortContacts, waNumber, type Contact } from './logic'

const c = (o: Partial<Contact>): Contact => ({
  id: '1', name: 'Ana', phones: [], interval_days: 30, last_talked_on: null, added_on: '2026-12-01', paused: false, skipped_on: null, birthday: null, birthday_omitted: false, ...o,
})

describe('plazos', () => {
  it('cuenta desde el alta si nunca hablaron', () => {
    expect(daysLeft(c({}), '2026-12-31')).toBe(0)
    expect(agoText(c({}), '2026-12-02')).toBe('Agregado hace 1 día')
  })
  it('cuenta desde la última charla y cruza de año', () => {
    const x = c({ last_talked_on: '2026-12-25', interval_days: 7 })
    expect(daysLeft(x, '2027-01-03')).toBe(-2)
    expect(leftText(x, '2027-01-03')).toBe('hace 2 días')
    expect(leftText(x, '2026-12-31')).toBe('en 1 día')
  })
})

it('a quién le toca hoy', () => {
  const due = { interval_days: 7, last_talked_on: '2026-12-22' }
  expect(isDue(c(due), '2026-12-31')).toBe(true)
  expect(isDue(c({ ...due, paused: true }), '2026-12-31')).toBe(false)
  expect(isDue(c({ ...due, skipped_on: '2026-12-31' }), '2026-12-31')).toBe(false)
  expect(isDue(c({ ...due, skipped_on: '2026-12-30' }), '2026-12-31')).toBe(true)
})

it('2 días sobre 7 es más grave que 30 sobre 365', () => {
  const weekly = c({ interval_days: 7, last_talked_on: '2026-12-22' })
  const yearly = c({ interval_days: 365, last_talked_on: '2025-12-01' })
  expect(daysLeft(weekly, '2026-12-31')).toBe(-2)
  expect(daysLeft(yearly, '2026-12-31')).toBe(-30)
  expect(severity(weekly, '2026-12-31')).toBeGreaterThan(severity(yearly, '2026-12-31'))
})

describe('waNumber', () => {
  it.each([
    ['+54 9 11 1234-5678', '5491112345678'],
    ['+54 11 1234-5678', '5491112345678'],
    ['011 15 1234-5678', '5491112345678'],
    ['11 1234 5678', '5491112345678'],
    ['15 1234 5678', '5491112345678'],
    ['1234-5678', '5491112345678'],
    ['0351 15 234-5678', '5493512345678'],
    ['5491112345678', '5491112345678'],
    ['+1 (415) 555-0100', '14155550100'],
    ['*611', null],
  ])('%s', (a, b) => expect(waNumber(a)).toBe(b))
})

it('ordena por nombre y por tiempo restante', () => {
  const l = [
    c({ name: 'Zoe', last_talked_on: '2026-11-01' }),
    c({ name: 'élida' }),
    c({ name: 'Ana', paused: true, last_talked_on: '2026-01-01' }),
    c({ name: 'Eva' }),
  ]
  const names = (o: 'nombre' | 'tiempo') => sortContacts(l, o, '2026-12-05').map((x) => x.name)
  expect(names('nombre')).toEqual(['Ana', 'élida', 'Eva', 'Zoe'])
  expect(names('tiempo')).toEqual(['Zoe', 'élida', 'Eva', 'Ana'])
})

it('búsqueda e iniciales', () => {
  expect(fold('José Ñandú')).toBe('jose nandu')
  expect(initials('Ana María Paz')).toBe('AP')
  expect(initials('🎸')).toBe('?')
})

it('cumpleaños', () => {
  const x = c({ birthday: '03-05', last_talked_on: '2026-01-01' })
  expect(isBirthday(x, '2027-03-05')).toBe(true)
  expect(isDue(x, '2027-03-05')).toBe(false)
  expect(isDue(x, '2027-03-06')).toBe(true)
  expect(isBirthday(c({ birthday: '02-29' }), '2027-02-28')).toBe(true)
  expect(isBirthday(c({ birthday: '02-29' }), '2028-02-28')).toBe(false)
  const omitted = { ...x, birthday_omitted: true }
  expect(isBirthday(omitted, '2027-03-05')).toBe(false)
  expect(isDue(omitted, '2027-03-05')).toBe(true)
  expect(byBirthday([omitted])).toEqual([])
  expect(birthdayText('03-05')).toBe('5 de marzo')
})

it('próximos cumpleaños, cruzando el año', () => {
  const at = (id: string, birthday: string | null) => c({ id, birthday })
  const l = [at('dic', '12-25'), at('sin', null), at('ene', '01-02'), at('hoy', '12-26'), at('bis', '02-29')]
  expect(byBirthday(l, '2026-12-26').map((x) => x.id)).toEqual(['hoy', 'ene', 'bis', 'dic'])
  expect(daysToBirthday(l[0], '2026-12-26')).toBe(364)
  expect(daysToBirthday(l[4], '2026-12-26')).toBe(64) // 28/2/2027
  expect(daysToBirthday(l[4], '2027-12-26')).toBe(65) // 29/2/2028
})
