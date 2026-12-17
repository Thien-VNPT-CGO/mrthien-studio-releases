import { motion } from 'framer-motion'
import { Banknote, Check, Copy, Crown, KeyRound, Loader2, MessageCircle, Sparkles } from 'lucide-react'
import { useState } from 'react'
import HwidWarningModal from '../components/HwidWarningModal'
import { useToast } from '../components/Toast'
import Topbar from '../components/Topbar'
import { cx, formatKeyInput, formatVnd } from '../lib/format'
import { useApp } from '../lib/store'

/** Nội dung bảng giá + thanh toán + nhập mã gia hạn (dùng cho trang và modal) */
export function PricingContent({ onRenewed }: { onRenewed?: () => void }) {
  const { session, settings, setSession } = useApp()
  const toast = useToast()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [hwidAlert, setHwidAlert] = useState(false)
  const plans = settings.plans.filter((p) => p.id !== 'lifetime')
  const pay = settings.payment

  const renew = async () => {
    setBusy(true)
    const r = await window.api.auth.activate(key)
    setBusy(false)
    if (r.ok) {
      setSession(r.data)
      setKey('')
      toast('success', `Gia hạn thành công! Gói hiện tại: ${r.data.planName}.`)
      onRenewed?.()
    } else if (r.code === 'HWID_MISMATCH') setHwidAlert(true)
    else toast('error', r.error)
  }

  const copy = async (text: string, label: string) => {
    await window.api.app.copy(text)
    toast('success', `Đã copy ${label}.`)
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 grid-cols-5">
        {plans.map((p, i) => {
          const current = session.planId === p.id
          const featured = p.id === 'standard'
          return (
            <motion.div
              key={p.id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className={cx(
                'relative card p-5 flex flex-col',
                featured && 'border-brand shadow-glow',
                current && 'ring-2 ring-ok/60',
              )}
            >
              {featured && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 chip bg-brand text-white shadow">
                  <Sparkles size={11} /> Phổ biến
                </span>
              )}
              <div className="text-sm font-semibold text-ink-muted">{p.name}</div>
              <div className="mt-2 text-2xl font-black text-ink">{formatVnd(p.price)}</div>
              <div className="text-xs text-ink-muted">/ {p.durationLabel}</div>
              <ul className="mt-4 space-y-2 text-sm flex-1">
                <li className="flex gap-2">
                  <Check size={16} className="text-brand shrink-0" />
                  <span>{p.dailyLimit === null ? <b className="text-ink">Không giới hạn</b> : <b className="text-ink">{p.dailyLimit} lượt</b>} / ngày</span>
                </li>
                <li className="flex gap-2">
                  <Check size={16} className="text-brand shrink-0" /> Thời hạn {p.durationLabel}
                </li>
                <li className="flex gap-2">
                  <Check size={16} className="text-brand shrink-0" /> Multi-Chrome Google Flow
                </li>
                <li className="flex gap-2 text-ink-muted">
                  <Crown size={16} className="text-brand shrink-0" /> {p.audience}
                </li>
              </ul>
              {current ? (
                <div className="mt-4 chip justify-center py-1.5 bg-ok/15 text-ok">Đang sử dụng</div>
              ) : (
                <button
                  className={cx('mt-4', featured ? 'btn-primary' : 'btn-ghost', 'btn-sm py-2')}
                  onClick={() => copy(pay.transferNote.replace('<Tên gói>', p.name), 'nội dung chuyển khoản')}
                >
                  Chọn gói này
                </button>
              )}
            </motion.div>
          )
        })}
      </div>

      <div className="grid grid-cols-2 gap-5">
        <div className="card p-5">
          <div className="flex items-center gap-2 font-bold text-ink">
            <Banknote size={18} className="text-brand" /> Hướng dẫn thanh toán
          </div>
          <ol className="mt-3 space-y-1.5 text-sm text-ink-body list-decimal list-inside">
            <li>Chọn gói phù hợp và chuyển khoản theo thông tin bên dưới.</li>
            <li>Gửi ảnh chuyển khoản + Mã máy (HWID) cho Admin qua Zalo.</li>
            <li>Nhận mã gia hạn và nhập vào ô bên cạnh — hạn dùng được cộng dồn ngay.</li>
          </ol>
          <div className="mt-4 space-y-2 text-sm">
            {(
              [
                ['Ngân hàng', pay.bankName],
                ['Số tài khoản', pay.accountNumber],
                ['Chủ tài khoản', pay.accountName],
                ['Nội dung CK', pay.transferNote],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between rounded-lg bg-base border border-line px-3 py-2">
                <span className="text-ink-muted">{k}</span>
                <span className="flex items-center gap-2 font-semibold text-ink select-text">
                  {v}
                  <button onClick={() => copy(v, k.toLowerCase())} className="text-ink-muted hover:text-brand">
                    <Copy size={13} />
                  </button>
                </span>
              </div>
            ))}
          </div>
          <button className="btn-ghost w-full mt-4" onClick={() => window.api.app.openExternal(`https://zalo.me/${settings.zaloPhone}`)}>
            <MessageCircle size={16} className="text-brand" /> Liên hệ Admin qua Zalo {settings.zaloPhone}
          </button>
        </div>

        <div className="card p-5 flex flex-col">
          <div className="flex items-center gap-2 font-bold text-ink">
            <KeyRound size={18} className="text-brand" /> Nhập mã gia hạn
          </div>
          <p className="mt-1 text-sm text-ink-muted">Thời gian còn lại sẽ được cộng dồn với gói mới.</p>
          <input
            className="input mt-4 font-mono tracking-widest text-base py-3"
            placeholder="MRTHIEN-XXXX-XXXX-XXXX"
            value={key}
            onChange={(e) => setKey(formatKeyInput(e.target.value))}
          />
          <button className="btn-primary mt-3 py-3" disabled={busy || key.length < 22} onClick={renew}>
            {busy ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />} Kích hoạt / Gia hạn
          </button>
          <div className="mt-auto pt-5">
            <div className="rounded-xl bg-base border border-line px-4 py-3">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-ink-muted">
                Mã máy (HWID) của bạn
                <button onClick={() => copy(session.hwid, 'mã máy')} className="hover:text-brand">
                  <Copy size={13} />
                </button>
              </div>
              <div className="mt-1 font-mono text-sm text-ink break-all select-text">{session.hwid}</div>
            </div>
          </div>
        </div>
      </div>
      <HwidWarningModal open={hwidAlert} onClose={() => setHwidAlert(false)} hwid={session.hwid} zalo={settings.zaloPhone} />
    </div>
  )
}

export default function Pricing() {
  return (
    <>
      <Topbar title="Gói cước & Gia hạn" subtitle="Chọn gói phù hợp — lượt dùng tự động làm mới lúc 00:00 mỗi ngày" />
      <div className="flex-1 overflow-y-auto px-8 py-8">
        <PricingContent />
      </div>
    </>
  )
}
