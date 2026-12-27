import { useEffect, useRef, useState } from 'react'
import { useUpdateContact } from '../data'
import { agoText, birthdayText, isBirthday, isoDay, waNumber, type Contact } from '../lib/logic'

const PRESETS = [7, 15, 30, 60, 90, 180]

interface Props {
  contact: Contact
  onTalked: () => void
  /** solo si hoy le toca */
  onSwap?: () => void
  swapping: boolean
  /** solo desde la sección de cumpleaños */
  onOmit?: () => void
  onClose: () => void
}

export default function ContactSheet({ contact: c, onTalked, onSwap, swapping, onOmit, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const update = useUpdateContact()
  const [days, setDays] = useState(String(c.interval_days))
  const save = (patch: Parameters<typeof update.mutate>[0]['patch']) => update.mutate({ id: c.id, patch })

  useEffect(() => {
    const d = ref.current
    d?.showModal()
    return () => d?.close()
  }, [])

  function saveDays(n: number) {
    if (!Number.isInteger(n) || n < 1 || n > 3650) return setDays(String(c.interval_days))
    setDays(String(n))
    if (n !== c.interval_days) {
      const prev = String(c.interval_days)
      update.mutate({ id: c.id, patch: { interval_days: n } }, { onError: () => setDays(prev) })
    }
  }

  const chats = [...new Map(c.phones.map((p) => [waNumber(p), p])).entries()].filter(([n]) => n)

  return (
    <dialog ref={ref} className="sheet" aria-labelledby="sheet-name"
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="sheet-body">
        <header>
          <div>
            <h2 id="sheet-name">{c.name}</h2>
            <small>{agoText(c)}</small>
            {c.birthday && <small className="block">{isBirthday(c) ? 'Cumple años hoy' : `Cumple el ${birthdayText(c.birthday)}`}</small>}
          </div>
          <button className="btn small" onClick={onClose}>Cerrar</button>
        </header>

        <button className="btn primary" onClick={onTalked}>Ya hablamos</button>
        {chats.map(([n, p]) => (
          <a key={n} className="btn" href={`https://wa.me/${n}`} target="_blank" rel="noreferrer">
            Abrir WhatsApp{chats.length > 1 ? ` (${p})` : ''}
          </a>
        ))}

        {onOmit && <button className="btn" onClick={onOmit}>{c.birthday_omitted ? 'Dejar de omitir su cumpleaños' : 'Omitir su cumpleaños'}</button>}
        {onSwap && <button className="btn" disabled={swapping} onClick={onSwap}>Cambiar a otro</button>}

        <fieldset>
          <legend>Avisarme si pasan</legend>
          <div className="chips">
            {PRESETS.map((n) => (
              <button key={n} type="button" className="chip" aria-pressed={c.interval_days === n} onClick={() => saveDays(n)}>{n}</button>
            ))}
            <label className="inline">
              <input className="input num" type="number" inputMode="numeric" min={1} max={3650} value={days} aria-label="Días sin hablar"
                onChange={(e) => setDays(e.target.value)} onBlur={(e) => saveDays(Number(e.currentTarget.value))}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              días
            </label>
          </div>
        </fieldset>

        <label className="line">Última charla
          <input className="input date" type="date" max={isoDay()} value={c.last_talked_on ?? ''}
            onChange={(e) => { if (!e.target.value || e.target.value <= isoDay()) save({ last_talked_on: e.target.value || null }) }} />
        </label>
        <label className="line">Pausar recordatorios (salvo cumpleaños)
          <input type="checkbox" checked={c.paused} onChange={(e) => save({ paused: e.target.checked })} />
        </label>
      </div>
    </dialog>
  )
}
