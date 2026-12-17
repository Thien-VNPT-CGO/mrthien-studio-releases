import { Check, Copy, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ToolKeyGrant } from '../../shared/types'
import Modal from './Modal'

/** Khách: hiện key tool được cấp riêng cho mã kích hoạt của họ */
export default function ToolKeyGrantModal({ grant, onClose }: { grant: ToolKeyGrant | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => setCopied(false), [grant])
  return (
    <Modal
      open={!!grant}
      onClose={onClose}
      title={`Key của bạn cho ${grant?.tool ?? ''}`}
      icon={<KeyRound size={20} className="text-brand" />}
      width="max-w-lg"
      footer={
        <button className="btn-primary" onClick={onClose}>
          Đã hiểu
        </button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-body">
          Key này được cấp riêng cho mã kích hoạt của bạn. Khi tool hỏi key, hãy copy và dán vào. Lần sau bấm <b className="text-ink">Xem key</b> trên
          thẻ tool để lấy lại.
        </p>
        <div className="flex gap-2">
          <div className="input flex-1 font-mono text-sm text-ink select-all break-all">{grant?.value}</div>
          <button
            className="btn-primary shrink-0"
            onClick={() => {
              if (!grant) return
              void navigator.clipboard.writeText(grant.value)
              setCopied(true)
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Đã copy' : 'Copy'}
          </button>
        </div>
        {grant?.hint && (
          <div className="rounded-xl border border-brand/30 bg-brand/[0.06] px-4 py-3 text-sm text-ink-body">
            <b className="text-ink">Hướng dẫn:</b> {grant.hint}
          </div>
        )}
        <p className="text-[11px] text-ink-muted">Không chia sẻ key cho người khác — key gắn với tài khoản của bạn và có thể bị thu hồi.</p>
      </div>
    </Modal>
  )
}
