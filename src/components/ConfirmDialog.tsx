import { AlertTriangle } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import Modal from './Modal'

interface Options {
  title: string
  message: ReactNode
  confirmText?: string
  danger?: boolean
}

const Ctx = createContext<(o: Options) => Promise<boolean>>(async () => false)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<Options | null>(null)
  const resolver = useRef<(v: boolean) => void>()
  const confirm = useCallback((o: Options) => {
    setOpts(o)
    return new Promise<boolean>((res) => (resolver.current = res))
  }, [])
  const done = (v: boolean) => {
    resolver.current?.(v)
    setOpts(null)
  }
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Modal
        open={!!opts}
        onClose={() => done(false)}
        title={opts?.title}
        icon={<AlertTriangle className={opts?.danger ? 'text-danger' : 'text-brand'} size={20} />}
        width="max-w-md"
        footer={
          <>
            <button className="btn-ghost" onClick={() => done(false)}>
              Hủy
            </button>
            <button className={opts?.danger ? 'btn-danger' : 'btn-primary'} onClick={() => done(true)}>
              {opts?.confirmText ?? 'Đồng ý'}
            </button>
          </>
        }
      >
        <div className="text-sm text-ink-body leading-relaxed">{opts?.message}</div>
      </Modal>
    </Ctx.Provider>
  )
}

export const useConfirm = () => useContext(Ctx)
