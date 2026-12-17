import { ExternalLink, Loader2, Power, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { EmbedLayoutRect, ToolEmbedState } from '../../shared/types'
import { useOverlayCount } from '../lib/overlay'

interface Props {
  state: ToolEmbedState
  onStop: () => void
  onDetach: () => void
  onClose: () => void
}

/**
 * Khung chứa tool .exe được nhúng vào cửa sổ Studio.
 * Component đo vị trí vùng nội dung rồi gửi xuống main process; cửa sổ tool
 * được đặt đè đúng lên vùng này. Khi có modal/lớp phủ thì tạm ẩn cửa sổ tool.
 */
export default function EmbeddedToolView({ state, onStop, onDetach, onClose }: Props) {
  const overlays = useOverlayCount()
  const bodyRef = useRef<HTMLDivElement>(null)
  const failed = state.state === 'failed'

  useEffect(() => {
    let last = ''
    const tick = () => {
      let rects: EmbedLayoutRect[] = []
      if (overlays === 0 && document.visibilityState === 'visible' && bodyRef.current) {
        const r = bodyRef.current.getBoundingClientRect()
        if (r.width > 20 && r.height > 20) {
          rects = [{ id: state.id, x: r.left, y: r.top, width: r.width, height: r.height }]
        }
      }
      const key = rects
        .map((r) => `${r.id}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`)
        .join('|')
      if (key !== last) {
        last = key
        window.api.embed.layout(rects)
      }
    }
    tick()
    const timer = setInterval(tick, 100)
    window.addEventListener('resize', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('resize', tick)
      window.api.embed.layout([])
    }
  }, [state.id, overlays])

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex items-center gap-2 px-4 py-2 border-b border-line bg-base-card/60 shrink-0">
        <span className={failed ? 'w-2 h-2 rounded-full bg-danger' : 'w-2 h-2 rounded-full bg-ok animate-pulse'} />
        <span className="text-sm font-bold text-ink truncate">{state.name}</span>
        <span className="text-xs text-ink-muted whitespace-nowrap">
          {failed ? 'Không nhúng được' : state.state === 'finding' ? 'Đang nhúng vào Studio…' : 'Đang chạy trong Studio'}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {!failed && (
            <button className="btn-ghost btn-sm" onClick={onDetach} title="Tách tool ra cửa sổ riêng">
              <ExternalLink size={14} /> Tách cửa sổ
            </button>
          )}
          <button className="btn-danger btn-sm" onClick={onStop} title="Tắt tool">
            <Power size={14} /> Tắt
          </button>
        </div>
      </div>

      <div ref={bodyRef} className="flex-1 min-h-0 relative bg-[#0D0D10]">
        {failed ? (
          <div className="absolute inset-0 grid place-items-center p-8">
            <div className="max-w-md text-center">
              <p className="text-sm font-semibold text-ink">{state.message ?? 'Không nhúng được tool vào Studio.'}</p>
              <p className="mt-2 text-xs text-ink-muted">
                Tool vẫn đang chạy ở cửa sổ riêng. Bạn có thể dùng cửa sổ đó, hoặc tắt rồi thử lại.
              </p>
              <button className="btn-primary mt-5" onClick={onClose}>
                <X size={15} /> Đóng
              </button>
            </div>
          </div>
        ) : state.state === 'finding' ? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-3 text-ink-muted">
              <Loader2 size={26} className="animate-spin text-brand" />
              <p className="text-sm">Đang chờ cửa sổ tool xuất hiện…</p>
              <p className="text-xs text-ink-muted/70">Nếu tool không nhúng được, nó sẽ tự mở ở cửa sổ riêng.</p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
