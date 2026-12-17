import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useOverlay } from '../lib/overlay'

interface Props {
  open: boolean
  onClose?: () => void
  title?: ReactNode
  icon?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: string
  tone?: 'default' | 'danger'
}

export default function Modal({ open, onClose, title, icon, children, footer, width = 'max-w-lg', tone = 'default' }: Props) {
  useOverlay(open)
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className={`card w-full ${width} max-h-[88vh] flex flex-col shadow-2xl ${
              tone === 'danger' ? 'border-danger/60 shadow-[0_0_60px_-10px_#FF3B3088]' : ''
            }`}
          >
            {title && (
              <div className="flex items-center gap-3 px-6 pt-5 pb-4 border-b border-line">
                {icon}
                <h3 className="text-base font-bold text-ink flex-1">{title}</h3>
                {onClose && (
                  <button onClick={onClose} className="text-ink-muted hover:text-ink rounded-lg p-1 hover:bg-base-soft">
                    <X size={18} />
                  </button>
                )}
              </div>
            )}
            <div className="px-6 py-5 overflow-y-auto">{children}</div>
            {footer && <div className="px-6 py-4 border-t border-line flex justify-end gap-2">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
