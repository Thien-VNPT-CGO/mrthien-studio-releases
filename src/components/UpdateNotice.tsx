import { motion } from 'framer-motion'
import { Download, Loader2, RefreshCw, Rocket, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../shared/types'
import { cx } from '../lib/format'
import { useOverlay } from '../lib/overlay'

/** Theo dõi trạng thái tự cập nhật từ main process */
export function useUpdateStatus(): UpdateStatus | null {
  const [st, setSt] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    void window.api.update.status().then((r) => r.ok && setSt(r.data))
    return window.api.update.onChanged(setSt)
  }, [])
  return st
}

const install = () => void window.api.update.install()

/**
 * Huy hiệu nhỏ trên thanh tiêu đề: luôn nhìn thấy khi có bản mới (kể cả khi đang mở khung Flow
 * hay tool nhúng che nội dung), bấm để cập nhật.
 */
export function UpdatePill() {
  const st = useUpdateStatus()
  if (!st || !st.enabled || st.mandatory) return null
  if (st.state === 'downloaded') {
    return (
      <button
        onClick={install}
        title={`Có phiên bản mới v${st.version ?? ''} — bấm để cài đặt và khởi động lại`}
        className="no-drag ml-2 flex items-center gap-1.5 rounded-full border border-ok/50 bg-ok/15 px-2.5 py-1 text-[11px] font-semibold text-ok hover:bg-ok/25 shrink-0"
      >
        <Rocket size={12} />
        <span className="truncate">Bản mới v{st.version} — Cập nhật ngay</span>
      </button>
    )
  }
  if (st.state === 'downloading' || st.state === 'available') {
    return (
      <span
        title="Đang tải bản cập nhật mới về máy"
        className="no-drag ml-2 flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-2.5 py-1 text-[11px] font-semibold text-brand shrink-0"
      >
        <Loader2 size={12} className="animate-spin" />
        <span className="truncate">
          Đang tải bản mới v{st.version ?? ''}
          {st.state === 'downloading' ? `… ${st.percent}%` : '…'}
        </span>
      </span>
    )
  }
  return null
}

/** Dải thông báo phía trên nội dung khi có bản mới (không bắt buộc) */
export function UpdateBanner({ st }: { st: UpdateStatus | null }) {
  if (!st || st.mandatory) return null
  if (st.state === 'downloading') {
    return (
      <div className="bg-brand/10 border-b border-brand/30 px-8 py-2 text-sm text-ink-body flex items-center gap-3">
        <Download size={16} className="text-brand shrink-0" />
        <span>
          Đang tải bản cập nhật <b className="text-ink">{st.version}</b>… {st.percent}%
        </span>
        <div className="flex-1 max-w-[240px] h-1.5 rounded-full bg-line overflow-hidden">
          <div className="h-full bg-brand transition-all" style={{ width: `${st.percent}%` }} />
        </div>
      </div>
    )
  }
  if (st.state === 'downloaded') {
    return (
      <div className="bg-ok/10 border-b border-ok/30 px-8 py-2 text-sm text-ink-body flex items-center gap-3">
        <Rocket size={16} className="text-ok shrink-0" />
        <span className="flex-1">
          Bản mới <b className="text-ink">{st.version}</b> đã sẵn sàng.{' '}
          <span className="text-ink-muted">Bấm cập nhật để khởi động lại, hoặc bản mới sẽ tự cài khi bạn tắt ứng dụng.</span>
        </span>
        <button className="btn-primary btn-sm" onClick={install}>
          <RefreshCw size={14} /> Cập nhật ngay
        </button>
      </div>
    )
  }
  return null
}

/** Màn hình khóa khi phiên bản hiện tại bị bắt buộc cập nhật */
export function MandatoryUpdateOverlay({ st, zalo }: { st: UpdateStatus | null; zalo: string }) {
  useOverlay(!!st?.mandatory)
  if (!st?.mandatory) return null
  return (
    <div className="fixed inset-x-0 bottom-0 top-9 z-[90] bg-base/95 backdrop-blur-sm grid place-items-center">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="card w-[520px] p-8 text-center"
      >
        <div className="mx-auto w-14 h-14 rounded-2xl bg-brand/15 grid place-items-center mb-4">
          <ShieldAlert size={28} className="text-brand" />
        </div>
        <h2 className="text-xl font-bold text-ink">Bắt buộc cập nhật phiên bản mới</h2>
        <p className="mt-2 text-sm text-ink-body">
          Phiên bản <b className="text-ink">{st.currentVersion}</b> đã ngừng hỗ trợ.
          {st.version && st.version !== st.currentVersion && (
            <>
              {' '}
              Bản mới: <b className="text-brand">{st.version}</b>.
            </>
          )}
        </p>
        {st.notes && (
          <div className="mt-4 text-left text-xs text-ink-body bg-base border border-line rounded-xl px-4 py-3 whitespace-pre-line max-h-40 overflow-auto">
            {st.notes}
          </div>
        )}

        <div className="mt-6">
          {st.state === 'downloaded' ? (
            <button className="btn-primary w-full" onClick={install}>
              <RefreshCw size={16} /> Cài đặt & khởi động lại
            </button>
          ) : st.state === 'error' ? (
            <>
              <p className="text-sm text-danger mb-3">{st.error}</p>
              <button className="btn-primary w-full" onClick={() => void window.api.update.check()}>
                <RefreshCw size={16} /> Thử lại
              </button>
            </>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-center gap-2 text-sm text-ink-body">
                <Loader2 size={16} className="animate-spin text-brand" />
                {st.state === 'downloading' ? `Đang tải bản cập nhật… ${st.percent}%` : 'Đang kiểm tra bản cập nhật…'}
              </div>
              <div className="h-2 rounded-full bg-line overflow-hidden">
                <div className="h-full bg-brand transition-all" style={{ width: `${st.percent}%` }} />
              </div>
            </div>
          )}
        </div>
        <p className="mt-5 text-[11px] text-ink-muted">Cần hỗ trợ? Liên hệ Admin qua Zalo {zalo}</p>
      </motion.div>
    </div>
  )
}

/** Dòng phiên bản + nút kiểm tra cập nhật ở thanh bên (cho mọi người dùng) */
export function SidebarUpdate({ onResult }: { onResult?: (kind: 'success' | 'info' | 'error', msg: string) => void }) {
  const st = useUpdateStatus()
  const [busy, setBusy] = useState(false)
  if (!st) return null

  const ready = st.state === 'downloaded'
  const downloading = st.state === 'downloading'

  const onClick = async () => {
    if (ready) return install()
    if (!st.enabled) return onResult?.('info', 'Bản chạy thử (chưa đóng gói) không tự cập nhật.')
    if (downloading) return
    setBusy(true)
    const r = await window.api.update.check()
    setBusy(false)
    if (!r.ok) return onResult?.('error', r.error)
    const s = r.data
    if (s.state === 'error') onResult?.('error', s.error ?? 'Không kiểm tra được bản cập nhật.')
    else if (s.state === 'available' || s.state === 'downloading') onResult?.('success', `Có bản mới ${s.version ?? ''} — đang tải về...`)
    else if (s.state === 'downloaded') onResult?.('success', `Bản ${s.version ?? ''} đã sẵn sàng, bấm "Cập nhật ngay".`)
    else onResult?.('info', `Bạn đang dùng bản mới nhất (${s.currentVersion}).`)
  }

  return (
    <button
      onClick={onClick}
      disabled={busy || downloading}
      title={st.checkedAt ? `Kiểm tra lần cuối: ${new Date(st.checkedAt).toLocaleString('vi-VN')}` : 'Kiểm tra bản cập nhật'}
      className={cx(
        'w-full flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] transition',
        ready ? 'bg-brand/15 text-brand hover:bg-brand/25 font-semibold' : 'text-ink-muted hover:text-ink hover:bg-base-soft',
      )}
    >
      {ready ? (
        <Rocket size={14} />
      ) : busy || downloading || st.state === 'checking' ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        <RefreshCw size={14} />
      )}
      <span className="flex-1 text-left truncate">
        {ready
          ? `Cập nhật ngay (${st.version})`
          : downloading
            ? `Đang tải ${st.version ?? ''}… ${st.percent}%`
            : busy || st.state === 'checking'
              ? 'Đang kiểm tra...'
              : 'Kiểm tra cập nhật'}
      </span>
      <span className="font-mono text-[10px] opacity-70">v{st.currentVersion}</span>
    </button>
  )
}
