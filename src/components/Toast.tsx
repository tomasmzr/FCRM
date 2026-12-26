import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'

type Show = (text: string, undo?: () => void) => void
const Ctx = createContext<Show>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ id: number; text: string; undo?: () => void } | null>(null)
  const timer = useRef<number>(undefined)
  const show = useCallback<Show>((text, undo) => {
    window.clearTimeout(timer.current)
    setT({ id: Date.now(), text, undo })
    timer.current = window.setTimeout(() => setT(null), undo ? 6000 : 3500)
  }, [])
  return (
    <Ctx.Provider value={show}>
      {children}
      <div role="status">
        {/* popover: se dibuja por encima de la ficha abierta (dialog modal) */}
        {t && (
          <div className="toast" popover="manual" key={t.id} ref={(el) => { if (el && !el.matches(':popover-open')) el.showPopover() }}>
            <span>{t.text}</span>
            {t.undo && <button onClick={() => { t.undo!(); setT(null) }}>Deshacer</button>}
          </div>
        )}
      </div>
    </Ctx.Provider>
  )
}

// oxlint-disable-next-line react/only-export-components
export const useToast = () => useContext(Ctx)
