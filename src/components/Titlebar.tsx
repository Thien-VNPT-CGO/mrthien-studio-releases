import { Copy, Minimize2, Minus, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import logo from '../assets/logo.png'
import { UpdatePill } from './UpdateNotice'

export default function Titlebar({ onExitFocus }: { onExitFocus?: () => void }) {
  const [max, setMax] = useState(false)
  useEffect(() => window.api.win.onMaximized(setMax), [])
  return (
    <div className="drag h-9 shrink-0 flex items-center bg-base border-b border-line pl-3">
      <img src={logo} className="w-5 h-5 rounded-full" alt="" />
      <span className="ml-2 text-xs font-semibold text-ink-muted tracking-wide">
        Mr.Thiên <span className="text-brand">—</span> Studio Đa Ngành AI
      </span>
      {onExitFocus && (
        <button
          onClick={onExitFocus}
          title="Thoát chế độ chỉ hiển thị khung Flow"
          className="no-drag ml-3 flex items-center gap-1.5 rounded-md border border-brand/40 bg-brand/10 px-2 py-1 text-[11px] font-semibold text-brand hover:bg-brand/20"
        >
          <Minimize2 size={12} /> Thoát toàn màn hình
        </button>
      )}
      <UpdatePill />
      <div className="no-drag ml-auto flex h-full">
        <button
          onClick={() => window.api.win.minimize()}
          title="Thu nhỏ xuống khay hệ thống (chạy nền)"
          className="w-12 h-full grid place-items-center text-ink-muted hover:bg-base-soft hover:text-ink"
        >
          <Minus size={15} />
        </button>
        <button
          onClick={async () => {
            const r = await window.api.win.toggleMaximize()
            if (r.ok) setMax(r.data)
          }}
          className="w-12 h-full grid place-items-center text-ink-muted hover:bg-base-soft hover:text-ink"
        >
          {max ? <Copy size={13} /> : <Square size={12} />}
        </button>
        <button
          onClick={() => window.api.win.close()}
          title="Ẩn xuống khay hệ thống — chuột phải biểu tượng khay để thoát hẳn"
          className="w-12 h-full grid place-items-center text-ink-muted hover:bg-danger hover:text-white"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  )
}
