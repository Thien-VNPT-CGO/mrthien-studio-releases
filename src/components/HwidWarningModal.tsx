import { motion } from 'framer-motion'
import { Copy, MessageCircle, ShieldAlert } from 'lucide-react'
import { useToast } from './Toast'
import Modal from './Modal'

interface Props {
  open: boolean
  onClose: () => void
  hwid: string
  zalo: string
}

export default function HwidWarningModal({ open, onClose, hwid, zalo }: Props) {
  const toast = useToast()
  return (
    <Modal open={open} onClose={onClose} width="max-w-xl" tone="danger">
      <div className="text-center">
        <motion.div
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ repeat: Infinity, duration: 1.6 }}
          className="mx-auto w-20 h-20 rounded-full grid place-items-center bg-gradient-to-br from-brand to-danger shadow-[0_0_50px_-5px_#FF3B30aa]"
        >
          <ShieldAlert size={40} className="text-white" />
        </motion.div>
        <h2 className="mt-5 text-xl font-extrabold tracking-wide bg-gradient-to-r from-brand to-danger bg-clip-text text-transparent">
          CẢNH BÁO BẢO MẬT
        </h2>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-body">
          Mã kích hoạt này đã được liên kết với một thiết bị khác! Mỗi mã chỉ sử dụng trên{' '}
          <b className="text-ink">01 máy tính duy nhất</b>. Nếu bạn vừa đổi máy hoặc cần hỗ trợ chuyển thiết bị, vui lòng liên hệ
          Admin qua Zalo: <b className="text-brand text-base">{zalo}</b>.
        </p>
        <div className="mt-5 rounded-xl border border-line bg-base px-4 py-3 text-left">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">Mã máy (HWID) của bạn</div>
          <div className="mt-1 font-mono text-sm text-ink break-all select-text">{hwid}</div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button className="btn-primary py-3" onClick={() => window.api.app.openExternal(`https://zalo.me/${zalo}`)}>
            <MessageCircle size={18} /> Mở Zalo Admin ({zalo})
          </button>
          <button
            className="btn-ghost py-3"
            onClick={async () => {
              await window.api.app.copy(hwid)
              toast('success', 'Đã copy mã máy (HWID). Hãy gửi cho Admin qua Zalo.')
            }}
          >
            <Copy size={18} /> Copy Mã Máy (HWID)
          </button>
        </div>
        <button onClick={onClose} className="mt-4 text-xs text-ink-muted hover:text-ink">
          Đóng
        </button>
      </div>
    </Modal>
  )
}
