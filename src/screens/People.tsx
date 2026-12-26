import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ContactSheet from '../components/ContactSheet'
import { useToast } from '../components/Toast'
import { useContacts, useSwapContact, useUpdateContact } from '../data'
import { agoText, daysLeft, fold, initials, isBirthday, isDue, isoDay, leftText, severity, type Contact } from '../lib/logic'
import { errorText } from '../lib/supabase'

/** "Para hablar" (solo los vencidos) o, con `all`, todos los contactos con buscador. */
export default function People({ all = false }: { all?: boolean }) {
  const { data, error, isPending, refetch } = useContacts()
  const [q, setQ] = useState('')
  const { id } = useParams()
  const navigate = useNavigate()
  const update = useUpdateContact()
  const swap = useSwapContact()
  const toast = useToast()

  const list = useMemo(() => {
    const src = data ?? []
    if (all) return src.filter((c) => fold(c.name).includes(fold(q.trim())))
    return src.filter((c) => isDue(c)).sort((a, b) => severity(b) - severity(a))
  }, [data, all, q])
  const next = useMemo(
    () => (data ?? []).filter((c) => !c.paused && !isBirthday(c) && daysLeft(c) > 0).sort((a, b) => daysLeft(a) - daysLeft(b)).slice(0, 5),
    [data],
  )

  const birthdays = useMemo(() => (all ? [] : (data ?? []).filter((c) => isBirthday(c))), [data, all])

  const base = all ? '/todos' : '/c'
  const open = data?.find((c) => c.id === id)

  function talked(c: Contact) {
    const prev = c.last_talked_on
    update.mutate({ id: c.id, patch: { last_talked_on: isoDay() } })
    toast(`Anotado: hablaste con ${c.name}`, () => update.mutate({ id: c.id, patch: { last_talked_on: prev } }))
    if (id) navigate(all ? '/todos' : '/')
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

  return (
    <main className="page">
      <h1>{all ? 'Contactos' : 'Para hablar'}</h1>
      {all && !!data?.length && (
        <input className="input" type="search" placeholder="Buscar" aria-label="Buscar contacto" value={q} onChange={(e) => setQ(e.target.value)} />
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
        <p className="empty">{all ? 'Ningún contacto coincide.' : 'Estás al día con todos.'}</p>
      )}
      {!!list.length && <ul className="list">{list.map((c) => row(c, !all))}</ul>}
      {!all && !!next.length && (
        <>
          <h2>Próximos</h2>
          <ul className="list">{next.map((c) => row(c, false))}</ul>
        </>
      )}
      {open && <ContactSheet key={open.id} contact={open} onTalked={() => talked(open)}
        onSwap={isDue(open) ? () => swapFor(open) : undefined} swapping={swap.isPending} onClose={() => navigate(all ? '/todos' : '/')} />}
    </main>
  )
}
