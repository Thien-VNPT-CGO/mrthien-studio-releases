import { AnimatePresence, motion } from 'framer-motion'
import { Copy, Eye, EyeOff, KeyRound, Loader2, MessageCircle, ShieldCheck, UserCog } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import type { AppSettings, SessionInfo } from '../../shared/types'
import logo from '../assets/logo.png'
import HwidWarningModal from '../components/HwidWarningModal'
import { useToast } from '../components/Toast'
import { cx, formatKeyInput, formatVnd } from '../lib/format'

interface Props {
  session: SessionInfo
  settings: AppSettings
  onLoggedIn: (s: SessionInfo) => void
}

export default function LoginActivation({ session, settings, onLoggedIn }: Props) {
  const toast = useToast()
  const [tab, setTab] = useState<'license' | 'admin'>('license')
  const [key, setKey] = useState('')
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [step, setStep] = useState<'password' | '2fa'>('password')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(session.warning ?? '')
  const [hwidAlert, setHwidAlert] = useState(!!session.warning?.startsWith('CẢNH BÁO BẢO MẬT'))

  const submitKey = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const r = await window.api.auth.activate(key)
    setBusy(false)
    if (r.ok) {
      toast('success', `Kích hoạt thành công: ${r.data.planName}`)
      onLoggedIn(r.data)
    } else if (r.code === 'HWID_MISMATCH') {
      setHwidAlert(true)
    } else setError(r.error)
  }

  const submitAdmin = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const r = await window.api.auth.adminLogin(username, password, step === '2fa' ? code : undefined)
    setBusy(false)
    if (r.ok) {
      toast('success', 'Đăng nhập Admin thành công.')
      onLoggedIn(r.data)
    } else if (r.code === 'TWO_FACTOR_REQUIRED' && step === 'password') {
      setStep('2fa')
      setCode('')
      setError('')
    } else setError(r.error)
  }

  const resetAdminStep = () => {
    setStep('password')
    setCode('')
    setError('')
  }

  const plans = settings.plans.filter((p) => p.id !== 'lifetime')
  const online = session.licenseMode === 'online'

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Cột thương hiệu */}
      <div className="relative w-[46%] hidden lg:flex flex-col justify-between p-12 overflow-hidden border-r border-line bg-base-card">
        <div className="absolute -top-40 -left-40 w-[520px] h-[520px] rounded-full bg-brand/20 blur-[120px]" />
        <div className="absolute bottom-0 right-0 w-[380px] h-[380px] rounded-full bg-brand/10 blur-[100px]" />
        <div className="relative">
          <motion.img
            initial={{ scale: 0.6, opacity: 0, rotate: -20 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 160, damping: 14 }}
            src={logo}
            alt="Mr.Thiên"
            className="w-28 h-28 rounded-full ring-4 ring-brand/40 shadow-glow object-cover"
          />
          <h1 className="mt-8 text-4xl font-black text-ink leading-tight">
            Mr.Thiên
            <br />
            <span className="bg-gradient-to-r from-brand to-brand-hover bg-clip-text text-transparent">Studio Đa Ngành AI</span>
          </h1>
          <p className="mt-4 max-w-md text-ink-muted leading-relaxed">
            Nền tảng quản lý tập trung: khởi chạy tool AI, chạy Google Flow đa tài khoản trên nhiều Chrome độc lập, bảo mật
            khóa thiết bị.
          </p>
        </div>
        <div className="relative grid grid-cols-2 gap-2.5">
          {plans.map((p) => (
            <div key={p.id} className="rounded-xl border border-line bg-base/60 px-4 py-3">
              <div className="text-xs text-ink-muted">{p.name}</div>
              <div className="mt-0.5 font-bold text-ink">
                {formatVnd(p.price)} <span className="text-xs font-normal text-ink-muted">/ {p.durationLabel}</span>
              </div>
              <div className="text-[11px] text-brand">{p.dailyLimit === null ? 'Không giới hạn lượt' : `${p.dailyLimit} lượt / ngày`}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Form */}
      <div className="flex-1 flex items-center justify-center p-10 overflow-y-auto">
        <div className="w-full max-w-md">
          <img src={logo} alt="" className="lg:hidden w-20 h-20 mx-auto rounded-full ring-2 ring-brand/50 mb-6" />
          <h2 className="text-2xl font-extrabold text-ink">Chào mừng trở lại 👋</h2>
          <p className="mt-1 text-sm text-ink-muted">Nhập mã kích hoạt để bắt đầu sử dụng Studio.</p>
          <div
            className={cx(
              'mt-3 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-semibold',
              online ? 'border-ok/40 bg-ok/10 text-ok' : 'border-line bg-base-card text-ink-muted',
            )}
          >
            <span className={cx('w-1.5 h-1.5 rounded-full', online ? 'bg-ok' : 'bg-ink-muted')} />
            {online ? 'Xác thực qua server bản quyền (cần Internet)' : 'Chế độ bản quyền offline'}
          </div>

          <div className="mt-7 grid grid-cols-2 p-1 rounded-xl bg-base-card border border-line">
            {(
              [
                ['license', 'Kích hoạt License', KeyRound],
                ['admin', 'Đăng nhập Admin', UserCog],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => {
                  setTab(id)
                  setError('')
                  setStep('password')
                  setCode('')
                }}
                className={cx(
                  'relative flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-semibold transition',
                  tab === id ? 'text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                {tab === id && <motion.span layoutId="login-tab" className="absolute inset-0 rounded-lg bg-brand" />}
                <Icon size={16} className="relative" />
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait">
            {tab === 'license' ? (
              <motion.form
                key="license"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                onSubmit={submitKey}
                className="mt-6 space-y-4"
              >
                <div>
                  <label className="label">Mã kích hoạt (License Key)</label>
                  <input
                    className="input font-mono tracking-widest text-base py-3"
                    placeholder="MRTHIEN-XXXX-XXXX-XXXX"
                    value={key}
                    onChange={(e) => setKey(formatKeyInput(e.target.value))}
                    autoFocus
                  />
                  <p className="mt-1.5 text-[11px] text-ink-muted">
                    Admin có thể dùng <b className="text-ink-body">Master Key Vĩnh viễn</b> tại đây.
                  </p>
                </div>
                {error && <div className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">{error}</div>}
                <button className="btn-primary w-full py-3" disabled={busy || key.length < 22}>
                  {busy ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />} Kích hoạt ngay
                </button>
              </motion.form>
            ) : (
              <motion.form
                key="admin"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                onSubmit={submitAdmin}
                className="mt-6 space-y-4"
              >
                {step === 'password' ? (
                  <>
                {!online && (
                  <div>
                    <label className="label">Tài khoản Admin</label>
                    <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
                  </div>
                )}
                <div>
                  <label className="label">{online ? 'Mật khẩu Admin server (hoặc Master Key Vĩnh viễn)' : 'Mật khẩu'}</label>
                  <div className="relative">
                    <input
                      className="input pr-10"
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    >
                      {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                {error && <div className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">{error}</div>}
                <button className="btn-primary w-full py-3" disabled={busy || !password}>
                  {busy ? <Loader2 size={18} className="animate-spin" /> : <UserCog size={18} />} Đăng nhập
                </button>
                  </>
                ) : (
                  <>
                    <div className="rounded-xl border border-brand/30 bg-brand/10 px-3.5 py-3 text-sm text-ink-body flex items-start gap-2.5">
                      <ShieldCheck size={18} className="text-brand shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-ink">Xác thực 2 lớp (2FA)</div>
                        <div className="text-xs text-ink-muted mt-0.5">
                          Nhập mã 6 số từ ứng dụng Authenticator (Google Authenticator, Authy...) hoặc mã khôi phục dự phòng.
                        </div>
                      </div>
                    </div>
                    <div>
                      <label className="label">Mã xác thực 2FA</label>
                      <input
                        className="input font-mono tracking-[0.3em] text-center text-lg py-3"
                        placeholder="123456"
                        inputMode="text"
                        autoComplete="one-time-code"
                        maxLength={20}
                        value={code}
                        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, ''))}
                        autoFocus
                      />
                      <p className="mt-1.5 text-[11px] text-ink-muted">Mã khôi phục có dạng XXXX-XXXX (mỗi mã chỉ dùng được 1 lần).</p>
                    </div>
                    {error && <div className="rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">{error}</div>}
                    <button className="btn-primary w-full py-3" disabled={busy || !code.trim()}>
                      {busy ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />} Xác nhận 2FA
                    </button>
                    <button type="button" className="btn-ghost w-full" disabled={busy} onClick={resetAdminStep}>
                      Quay lại nhập mật khẩu
                    </button>
                  </>
                )}
              </motion.form>
            )}
          </AnimatePresence>

          <div className="mt-8 card p-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wider text-ink-muted">Mã máy (HWID)</div>
                <div className="font-mono text-xs text-ink-body truncate select-text">{session.hwid}</div>
              </div>
              <button
                className="btn-ghost btn-sm"
                onClick={async () => {
                  await window.api.app.copy(session.hwid)
                  toast('success', 'Đã copy mã máy.')
                }}
              >
                <Copy size={14} /> Copy
              </button>
            </div>
            <button
              onClick={() => window.api.app.openExternal(`https://zalo.me/${settings.zaloPhone}`)}
              className="mt-3 w-full flex items-center justify-center gap-2 rounded-lg py-2 text-xs text-ink-muted hover:text-brand"
            >
              <MessageCircle size={14} /> Chưa có mã? Liên hệ Admin qua Zalo {settings.zaloPhone}
            </button>
          </div>
        </div>
      </div>

      <HwidWarningModal open={hwidAlert} onClose={() => setHwidAlert(false)} hwid={session.hwid} zalo={settings.zaloPhone} />
    </div>
  )
}
