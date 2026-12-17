import { CheckCircle2, ClipboardCopy, KeyRound, Loader2, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import type { TotpSetup, TotpStatus } from '../../shared/types'
import { useConfirm } from './ConfirmDialog'
import { useToast } from './Toast'

export default function TwoFactorSection() {
  const toast = useToast()
  const confirm = useConfirm()
  const [status, setStatus] = useState<TotpStatus | null>(null)
  const [setup, setSetup] = useState<TotpSetup | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [disableCode, setDisableCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.admin.totpStatus().then((r) => {
      if (r.ok) setStatus(r.data)
      else toast('error', r.error)
    })
  }, [toast])

  useEffect(() => {
    if (!setup) {
      setQr(null)
      return
    }
    let cancelled = false
    void QRCode.toDataURL(setup.otpauthUrl, {
      width: 220,
      margin: 1,
      color: { dark: '#0D0D10', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQr(url)
      })
      .catch(() => {
        if (!cancelled) setQr(null)
      })
    return () => {
      cancelled = true
    }
  }, [setup])

  const copy = async (text: string, label: string) => {
    await window.api.app.copy(text)
    toast('success', `Đã copy ${label}.`)
  }

  const startSetup = async () => {
    setBusy(true)
    const r = await window.api.admin.totpSetup()
    setBusy(false)
    if (!r.ok) return toast('error', r.error)
    setRecoveryCodes(null)
    setSetup(r.data)
    setCode('')
  }

  const confirmEnable = async () => {
    if (!/^\d{6}$/.test(code)) return toast('error', 'Nhập đủ 6 chữ số trong ứng dụng Authenticator.')
    setBusy(true)
    const r = await window.api.admin.totpEnable(code)
    setBusy(false)
    if (!r.ok) return toast('error', r.error)
    setRecoveryCodes(r.data)
    setSetup(null)
    setCode('')
    setStatus({ enabled: true, recoveryLeft: r.data.length })
    toast('success', 'Đã bật xác thực 2 lớp (2FA). Hãy lưu mã khôi phục.')
  }

  const disable = async () => {
    if (!disableCode.trim()) return toast('error', 'Nhập mã xác thực 2FA để tắt.')
    const ok = await confirm({
      title: 'Tắt xác thực 2 lớp (2FA)',
      message: 'Khi tắt 2FA, đăng nhập Admin chỉ cần mật khẩu. Bạn chắc chắn muốn tắt?',
      confirmText: 'Tắt 2FA',
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    const r = await window.api.admin.totpDisable(disableCode)
    setBusy(false)
    if (!r.ok) return toast('error', r.error)
    setDisableCode('')
    setStatus({ enabled: false, recoveryLeft: 0 })
    setSetup(null)
    setRecoveryCodes(null)
    toast('success', 'Đã tắt xác thực 2 lớp (2FA).')
  }

  if (!status) {
    return <div className="text-sm text-ink-muted">Đang tải trạng thái 2FA…</div>
  }

  return (
    <div className="space-y-4">
      {recoveryCodes && (
        <div className="rounded-xl border border-brand/40 bg-brand/10 p-4 space-y-3">
          <div className="text-sm font-semibold text-ink">Lưu ngay 8 mã khôi phục bên dưới</div>
          <p className="text-xs text-ink-muted">
            Mỗi mã dùng được 1 lần khi bạn mất thiết bị xác thực. Mã chỉ hiển thị duy nhất lần này — hãy lưu vào nơi an toàn.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {recoveryCodes.map((c) => (
              <div key={c} className="rounded-lg border border-line bg-base px-3 py-1.5 font-mono text-sm text-ink text-center select-text">
                {c}
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <button className="btn-ghost btn-sm" onClick={() => copy(recoveryCodes.join('\n'), 'mã khôi phục')}>
              <ClipboardCopy size={14} /> Copy tất cả
            </button>
            <button className="btn-primary btn-sm ml-auto" onClick={() => setRecoveryCodes(null)}>
              <CheckCircle2 size={14} /> Tôi đã lưu mã
            </button>
          </div>
        </div>
      )}

      {status.enabled ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/40 bg-ok/10 px-2.5 py-1 text-xs font-semibold text-ok">
              <ShieldCheck size={14} /> Đang bật 2FA
            </span>
            <span className="text-xs text-ink-muted">Mã khôi phục còn lại: {status.recoveryLeft}</span>
          </div>
          <p className="text-xs text-ink-muted leading-relaxed">
            Khi đăng nhập Admin, sau khi nhập đúng mật khẩu bạn sẽ được yêu cầu nhập mã 6 số từ ứng dụng Authenticator.
            {status.recoveryLeft === 0 && ' Bạn đã hết mã khôi phục — hãy tắt rồi bật lại 2FA để tạo bộ mã mới.'}
          </p>
          <div className="rounded-xl border border-line bg-base p-4 space-y-3">
            <div className="text-sm font-semibold text-ink">Tắt xác thực 2 lớp</div>
            <div className="flex gap-2">
              <input
                className="input font-mono"
                placeholder="Mã 6 số hoặc mã khôi phục"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, ''))}
              />
              <button className="btn-danger shrink-0" disabled={busy || !disableCode.trim()} onClick={disable}>
                {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldOff size={16} />} Tắt 2FA
              </button>
            </div>
          </div>
        </div>
      ) : setup ? (
        <div className="space-y-4">
          <div className="grid grid-cols-[220px_1fr] gap-5 items-start">
            <div className="rounded-xl border border-line bg-white p-3 w-[220px] h-[220px] flex items-center justify-center">
              {qr ? (
                <img src={qr} alt="Mã QR xác thực 2 lớp" className="w-full h-full" />
              ) : (
                <Loader2 size={26} className="animate-spin text-zinc-500" />
              )}
            </div>
            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-2">
                <Smartphone size={16} className="text-brand mt-0.5 shrink-0" />
                <p className="text-xs text-ink-muted leading-relaxed">
                  Mở ứng dụng Authenticator (Google Authenticator, Authy, Microsoft Authenticator...) trên điện thoại và quét mã QR bên cạnh.
                  Nếu không quét được, hãy nhập khóa bên dưới theo cách thủ công.
                </p>
              </div>
              <div>
                <div className="label">Khóa bí mật (nhập tay)</div>
                <div className="flex gap-2">
                  <div className="flex-1 rounded-lg border border-line bg-base px-3 py-2 font-mono text-xs text-ink break-all select-text">
                    {setup.secret}
                  </div>
                  <button className="btn-ghost btn-sm shrink-0" onClick={() => copy(setup.secret, 'khóa bí mật')}>
                    <ClipboardCopy size={14} />
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-ink-muted">
                Loại: TOTP · 6 chữ số · làm mới mỗi 30 giây
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-base p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <KeyRound size={16} className="text-brand" /> Xác nhận mã từ ứng dụng Authenticator
            </div>
            <div className="flex gap-2">
              <input
                className="input font-mono tracking-[0.3em] text-center text-lg"
                placeholder="123456"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
              />
              <button className="btn-primary shrink-0" disabled={busy || code.length !== 6} onClick={confirmEnable}>
                {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />} Bật 2FA
              </button>
              <button className="btn-ghost shrink-0" disabled={busy} onClick={() => setSetup(null)}>
                Hủy
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-ink-muted leading-relaxed">
            Tăng cường bảo mật cho tài khoản Admin: ngoài mật khẩu, mỗi lần đăng nhập sẽ phải nhập thêm mã 6 số từ ứng dụng
            Authenticator trên điện thoại. Khóa bí mật được lưu an toàn trên server bản quyền (chế độ online) hoặc trong dữ liệu mã hóa trên máy (chế độ offline).
          </p>
          <button className="btn-primary" disabled={busy} onClick={startSetup}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />} Bật xác thực 2 lớp (2FA)
          </button>
        </div>
      )}
    </div>
  )
}
