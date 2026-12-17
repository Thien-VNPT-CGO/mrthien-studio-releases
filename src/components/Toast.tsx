import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

type Kind = 'success' | 'error' | 'info'
interface ToastItem {
  id: number
  kind: Kind
  text: string
}

const Ctx = createContext<(kind: Kind, text: string) => void>(() => undefined)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const push = useCallback((kind: Kind, text: string) => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x.slice(-4), { id, kind, text }])
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3500)
  }, [])
  const icon = { success: CheckCircle2, error: AlertTriangle, info: Info }
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2 w-[360px]">
        <AnimatePresence>
          {items.map((t) => {
            const Icon = icon[t.kind]
            return (
              <motion.div
                key={t.id}
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 40 }}
                className={`card flex items-start gap-3 px-4 py-3 shadow-2xl ${
                  t.kind === 'error' ? 'border-danger/50' : t.kind === 'success' ? 'border-ok/40' : 'border-brand/40'
                }`}
              >
                <Icon
                  size={18}
                  className={`mt-0.5 shrink-0 ${t.kind === 'error' ? 'text-danger' : t.kind === 'success' ? 'text-ok' : 'text-brand'}`}
                />
                <p className="text-sm text-ink-body flex-1 leading-snug">{t.text}</p>
                <button onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-ink-muted hover:text-ink">
                  <X size={14} />
                </button>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  )
}

export const useToast = () => useContext(Ctx)
