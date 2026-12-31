import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ContactSheet from '../components/ContactSheet'
import { useToast } from '../components/Toast'
import { useContacts, useSwapContact, useUpdateContact } from '../data'
import { agoText, birthdayText, byBirthday, daysLeft, daysToBirthday, fold, initials, isBirthday, isDue, isoDay, leftText, plural, severity, sortContacts, type Contact, type Order } from '../lib/logic'
import { errorText } from '../lib/supabase'

const ORDER_KEY = 'fcrm.orden'
function storedOrder(): Order {
  try {
    return localStorage.getItem(ORDER_KEY) === 'tiempo' ? 'tiempo' : 'nombre'
  } catch {
    return 'nombre'
  }
}

type View = 'hoy' | 'todos' | 'cumples'
const HOME = { hoy: '/', todos: '/todos', cumples: '/cumples' }
const TITLE = { hoy: 'Para hablar', todos: 'Contactos', cumples: 'Cumpleaños' }

/** Las tres listas de contactos: pendientes de hoy, todos (con buscador) y cumpleaños. */
export default function People({ view }: { view: View }) {
  const { data, error, isPending, refetch } = useContacts()
  const [q, setQ] = useState('')
  const [order, setOrder] = useState(storedOrder)
  const { id } = useParams()
  const navigate = useNavigate()
  const update = useUpdateContact()
  const swap = useSwapContact()
  const toast = useToast()

  const list = useMemo(() => {
    const src = data ?? []
    if (view === 'cumples') return byBirthday(src)
    if (view === 'todos') return sortContacts(src.filter((c) => fold(c.name).includes(fold(q.trim()))), order)
    return src.filter((c) => isDue(c)).sort((a, b) => severity(b) - severity(a))
  }, [data, view, q, order])
  const next = useMemo(
    () => (data ?? []).filter((c) => !c.paused && !isBirthday(c) && daysLeft(c) > 0).sort((a, b) => daysLeft(a) - daysLeft(b)).slice(0, 5),
    [data],
  )

  const birthdays = useMemo(() => (view === 'hoy' ? (data ?? []).filter((c) => isBirthday(c)) : []), [data, view])
  const nextBirthdays = useMemo(
    () => (view === 'hoy' ? byBirthday(data ?? []).filter((c) => !isBirthday(c)).slice(0, 5) : []),
    [data, view],
  )
  const noBirthday = useMemo(() => (view === 'cumples' ? (data ?? []).filter((c) => !c.birthday && !c.birthday_omitted) : []), [data, view])
  const omitted = useMemo(() => (view === 'cumples' ? (data ?? []).filter((c) => c.birthday_omitted) : []), [data, view])

  const base = view === 'hoy' ? '/c' : HOME[view]
  const open = data?.find((c) => c.id === id)

  function talked(c: Contact) {
    const prev = c.last_talked_on
    update.mutate({ id: c.id, patch: { last_talked_on: isoDay() } })
    toast(`Anotado: hablaste con ${c.name}`, () => update.mutate({ id: c.id, patch: { last_talked_on: prev } }))
    if (id) navigate(HOME[view])
  }

  function changeOrder(o: Order) {
    setOrder(o)
    try {
      localStorage.setItem(ORDER_KEY, o)
    } catch {
      /* sin almacenamiento: vale hasta cerrar la app */
    }
  }

  function toggleOmit(c: Contact) {
    const set = (birthday_omitted: boolean) => update.mutate({ id: c.id, patch: { birthday_omitted } })
    set(!c.birthday_omitted)
    toast(c.birthday_omitted ? `El cumpleaños de ${c.name} ya no está omitido` : `Omitiste el cumpleaños de ${c.name}`, () => set(c.birthday_omitted))
    navigate(HOME[view])
  }

  function swapFor(c: Contact) {
    swap.mutate(c.id, {
      onSuccess: (next) => {
        if (!next) return toast('No queda nadie más pendiente hoy.')
        toast(`${c.name} queda para otro día`)
        navigate(`/c/${next}`, { replace: true })
      },
    })
  }

  const row = (c: Contact, action: boolean) => (
    <li key={c.id}>
      <Link to={`${base}/${c.id}`}>
        <span className="avatar" aria-hidden>{initials(c.name)}</span>
        <span className="who">
          <strong>{c.name}</strong>
          <small>{agoText(c)}</small>
        </span>
        {!action && <span className={`when ${!c.paused && daysLeft(c) <= 0 ? 'late' : ''}`}>{leftText(c)}</span>}
      </Link>
      {action && <button className="btn small" onClick={() => talked(c)}>Ya hablamos</button>}
    </li>
  )

  const birthdayRow = (c: Contact) => {
    const n = daysToBirthday(c)
    return (
      <li key={c.id}>
        <Link to={`${base}/${c.id}`}>
          <span className="avatar" aria-hidden>{initials(c.name)}</span>
          <span className="who">
            <strong>{c.name}</strong>
            {c.birthday && <small>{birthdayText(c.birthday)}</small>}
          </span>
          {n !== null && <span className={`when ${n === 0 ? 'today' : ''}`}>{n === 0 ? 'hoy' : `en ${plural(n)}`}</span>}
        </Link>
      </li>
    )
  }

  return (
    <main className="page">
      <h1>{TITLE[view]}</h1>
      {view === 'todos' && !!data?.length && (
        <input className="input" type="search" placeholder="Buscar" aria-label="Buscar contacto" value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      {view === 'todos' && !!data?.length && (
        <div className="sort" role="group" aria-label="Ordenar por">
          <button className="chip" aria-pressed={order === 'nombre'} onClick={() => changeOrder('nombre')}>Nombre</button>
          <button className="chip" aria-pressed={order === 'tiempo'} onClick={() => changeOrder('tiempo')}>Tiempo restante</button>
        </div>
      )}
      {isPending && <div className="spinner" />}
      {error && !data && (
        <div className="empty"><p>{errorText(error)}</p><button className="btn" onClick={() => refetch()}>Reintentar</button></div>
      )}
      {data?.length === 0 && (
        <div className="empty">
          <p>Todavía no hay contactos. Llegan solos cuando configures el atajo del iPhone.</p>
          <Link className="btn primary" to="/ajustes">Configurar atajo</Link>
        </div>
      )}
      {!!birthdays.length && (
        <>
          <h2>Cumplen años hoy</h2>
          <ul className="list">{birthdays.map((c) => row(c, c.last_talked_on !== isoDay()))}</ul>
          <h2>Pendientes</h2>
        </>
      )}
      {!!data?.length && !list.length && (
        <p className="empty">{{ hoy: 'Estás al día con todos.', todos: 'Ningún contacto coincide.', cumples: 'No hay cumpleaños por venir.' }[view]}</p>
      )}
      {!!list.length && <ul className="list">{list.map((c) => (view === 'cumples' ? birthdayRow(c) : row(c, view === 'hoy')))}</ul>}
      {view === 'hoy' && !!next.length && (
        <>
          <h2>Próximos</h2>
          <ul className="list">{next.map((c) => row(c, false))}</ul>
        </>
      )}
      {!!nextBirthdays.length && (
        <>
          <h2>Próximos cumpleaños</h2>
          <ul className="list">{nextBirthdays.map(birthdayRow)}</ul>
        </>
      )}
      {!!noBirthday.length && (
        <>
          <h2>Sin cumpleaños cargado ({noBirthday.length})</h2>
          <p className="hint">Agregá la fecha en Contactos del iPhone y entra con la próxima sincronización.</p>
          <ul className="list">{noBirthday.map(birthdayRow)}</ul>
        </>
      )}
      {!!omitted.length && (
        <>
          <h2>Omitidos ({omitted.length})</h2>
          <ul className="list">{omitted.map(birthdayRow)}</ul>
        </>
      )}
      {open && <ContactSheet key={open.id} contact={open} onTalked={() => talked(open)}
        onSwap={isDue(open) ? () => swapFor(open) : undefined} swapping={swap.isPending}
        onOmit={view === 'cumples' ? () => toggleOmit(open) : undefined} onClose={() => navigate(HOME[view])} />}
    </main>
  )
}
