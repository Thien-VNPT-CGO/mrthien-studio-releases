import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Power,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GoogleAccount } from '../../shared/types'
import { cx, formatDateTime } from '../lib/format'
import { useConfirm } from './ConfirmDialog'
import Modal from './Modal'
import { useToast } from './Toast'

interface FormState {
  email: string
  password: string
  totpSecret: string
  toolUsername: string
  toolPassword: string
  note: string
  enabled: boolean
}

const EMPTY_FORM: FormState = {
  email: '',
  password: '',
  totpSecret: '',
  toolUsername: '',
  toolPassword: '',
  note: '',
  enabled: true,
}

const genId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ga-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

function Section({
  title,
  icon: Icon,
  children,
  right,
}: {
  title: string
  icon: typeof Users
  children: React.ReactNode
  right?: React.ReactNode
}) {
  return (
    <div className="card p-6">
      <div className="flex items-center gap-2 mb-5">
        <Icon size={18} className="text-brand" />
        <h3 className="font-bold text-ink">{title}</h3>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </div>
  )
}

export default function GoogleAccountsAdmin() {
  const toast = useToast()
  const confirm = useConfirm()
  const [accounts, setAccounts] = useState<GoogleAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [revealed, setRevealed] = useState<Set<string>>(new Set())

  // Hộp thoại thêm / sửa
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [showFormPw, setShowFormPw] = useState(false)
  const [showToolPw, setShowToolPw] = useState(false)
  const [formErr, setFormErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const r = await window.api.admin.googleAccounts()
    setLoading(false)
    if (r.ok) setAccounts(r.data)
    else toast('error', r.error)
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  /** Lưu toàn bộ danh sách lên server (online) hoặc dữ liệu cục bộ (offline) */
  const persist = useCallback(
    async (next: GoogleAccount[], okMsg: string): Promise<boolean> => {
      setBusy(true)
      const r = await window.api.admin.googleAccountsSave(next)
      setBusy(false)
      if (!r.ok) {
        toast('error', r.error)
        return false
      }
      setAccounts(r.data)
      toast('success', okMsg)
      return true
    },
    [toast],
  )

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return accounts
    return accounts.filter((a) => `${a.email} ${a.toolUsername ?? ''} ${a.note}`.toLowerCase().includes(s))
  }, [accounts, q])

  const stats = useMemo(() => {
    let enabled = 0
    let withTotp = 0
    let used = 0
    for (const a of accounts) {
      if (a.enabled) enabled++
      if (a.totpSecret) withTotp++
      if ((a.useCount ?? 0) > 0) used++
    }
    return { total: accounts.length, enabled, withTotp, used }
  }, [accounts])

  const openAdd = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setShowFormPw(false)
    setShowToolPw(false)
    setFormErr(null)
    setFormOpen(true)
  }

  const openEdit = (a: GoogleAccount) => {
    setEditingId(a.id)
    setForm({
      email: a.email,
      password: a.password,
      totpSecret: a.totpSecret,
      toolUsername: a.toolUsername ?? '',
      toolPassword: a.toolPassword ?? '',
      note: a.note,
      enabled: a.enabled,
    })
    setShowFormPw(false)
    setShowToolPw(false)
    setFormErr(null)
    setFormOpen(true)
  }

  const submitForm = async () => {
    const email = form.email.trim()
    const password = form.password
    const totpSecret = form.totpSecret.toUpperCase().replace(/[^A-Z2-7]/g, '').slice(0, 64)
    const toolUsername = form.toolUsername.trim().slice(0, 200)
    const toolPassword = form.toolPassword.slice(0, 256)
    const note = form.note.trim().slice(0, 200)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setFormErr('Email Google không hợp lệ.')
    if (!password) return setFormErr('Vui lòng nhập mật khẩu Google.')
    if (totpSecret && !/^[A-Z2-7]{16,64}$/.test(totpSecret)) {
      return setFormErr('Khóa TOTP không hợp lệ: phải là chuỗi Base32 (A–Z, 2–7), tối thiểu 16 ký tự.')
    }
    if (accounts.some((a) => a.id !== editingId && a.email.toLowerCase() === email.toLowerCase())) {
      return setFormErr(`Email ${email} đã có trong danh sách.`)
    }

    const next: GoogleAccount[] = editingId
      ? accounts.map((a) =>
          a.id === editingId
            ? { ...a, email, password, totpSecret, toolUsername, toolPassword, note, enabled: form.enabled }
            : a,
        )
      : [
          ...accounts,
          {
            id: genId(),
            email,
            password,
            totpSecret,
            toolUsername,
            toolPassword,
            note,
            enabled: form.enabled,
            createdAt: Date.now(),
            lastUsedAt: null,
            useCount: 0,
            lastStatus: null,
          },
        ]
    const ok = await persist(next, editingId ? `Đã cập nhật tài khoản ${email}.` : `Đã thêm tài khoản ${email}.`)
    if (ok) setFormOpen(false)
  }

  const toggleEnabled = async (a: GoogleAccount) => {
    const next = accounts.map((x) => (x.id === a.id ? { ...x, enabled: !a.enabled } : x))
    await persist(next, `${a.enabled ? 'Đã tắt' : 'Đã bật'} tự động đăng nhập cho ${a.email}.`)
  }

  const remove = async (a: GoogleAccount) => {
    const okDel = await confirm({
      title: 'Xóa tài khoản Google',
      message: (
        <>
          Xóa vĩnh viễn tài khoản <b className="text-ink">{a.email}</b> khỏi danh sách tự động đăng nhập?
        </>
      ),
      confirmText: 'Xóa',
      danger: true,
    })
    if (!okDel) return
    await persist(
      accounts.filter((x) => x.id !== a.id),
      `Đã xóa tài khoản ${a.email}.`,
    )
  }

  const toggleReveal = (id: string) =>
    setRevealed((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-4 gap-4">
        {(
          [
            ['Tổng tài khoản', stats.total, 'text-ink'],
            ['Đang bật', stats.enabled, 'text-ok'],
            ['Có khóa TOTP (2FA)', stats.withTotp, 'text-brand'],
            ['Đã dùng tự động', stats.used, 'text-sky-400'],
          ] as const
        ).map(([label, v, cls]) => (
          <div key={label} className="card px-5 py-4">
            <div className="text-xs text-ink-muted">{label}</div>
            <div className={cx('mt-1 text-2xl font-black', cls)}>{v}</div>
          </div>
        ))}
      </div>

      <Section
        title="Tài khoản Google tự động đăng nhập Google Flow"
        icon={UserRound}
        right={
          <div className="flex items-center gap-2">
            <button className="btn-ghost btn-sm" onClick={() => void load()} disabled={loading || busy}>
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Tải lại
            </button>
            <button className="btn-primary btn-sm" onClick={openAdd} disabled={busy}>
              <Plus size={14} /> Thêm tài khoản
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={17} className="text-amber-400 mt-0.5 shrink-0" />
              <div className="text-xs text-ink-body leading-relaxed space-y-1.5">
                <p>
                  <b className="text-ink">Cách hoạt động:</b> khi mở một profile Google Flow <b>chưa đăng nhập Google</b>, app chọn{' '}
                  <b>ngẫu nhiên</b> một tài khoản đang bật dưới đây rồi tự điền email → mật khẩu → mã 2FA (TOTP nếu có) trên
                  trang đăng nhập Google. Profile đã có phiên Google thì giữ nguyên, không đăng nhập lại.
                </p>
                <p>
                  <b className="text-ink">Tự đăng nhập công cụ trong Flow:</b> nếu công cụ hiện màn hình “XÁC THỰC TRUY CẬP”
                  (ô TÊN ĐĂNG NHẬP / MẬT KHẨU), app tự điền <b>tài khoản công cụ</b> đã khai báo (nếu để trống sẽ dùng
                  email/mật khẩu Google của tài khoản đó) rồi bấm ĐĂNG NHẬP. Sai tài khoản sẽ báo lỗi trong khung Flow.
                </p>
                <p>
                  <b className="text-ink">Lưu ý bảo mật &amp; rủi ro:</b> mật khẩu Google được lưu trong dữ liệu bản quyền và (ở
                  chế độ online) gửi xuống máy khách đã kích hoạt hợp lệ để điền tự động — hãy dùng{' '}
                  <b>tài khoản Google chuyên dụng</b>, bật 2FA/TOTP và không dùng tài khoản chính. Google có thể chặn đăng nhập
                  tự động bằng captcha / xác minh thiết bị hoặc đổi giao diện bất kỳ lúc nào; khi đó khung Flow sẽ báo lỗi để
                  người dùng đăng nhập thủ công.
                </p>
                {stats.total === 0 && !loading && (
                  <p className="text-amber-300">Chưa có tài khoản nào — tự động đăng nhập đang tắt. Bấm “Thêm tài khoản” để bắt đầu.</p>
                )}
              </div>
            </div>
          </div>

          <div className="relative max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              className="input pl-9"
              placeholder="Tìm theo email hoặc ghi chú…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-ink-muted py-6 justify-center">
              <Loader2 size={16} className="animate-spin text-brand" /> Đang tải danh sách tài khoản Google…
            </div>
          ) : !filtered.length ? (
            <div className="rounded-xl border border-line bg-base p-8 text-center text-sm text-ink-muted">
              {accounts.length ? 'Không có tài khoản nào khớp từ khóa tìm kiếm.' : 'Chưa có tài khoản Google nào được lưu.'}
            </div>
          ) : (
            <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
              {filtered.map((a) => {
                const shown = revealed.has(a.id)
                return (
                  <div
                    key={a.id}
                    className={cx(
                      'rounded-xl border p-4 transition',
                      a.enabled ? 'border-line bg-base' : 'border-line/60 bg-base/50 opacity-80',
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={cx(
                          'w-9 h-9 rounded-xl grid place-items-center shrink-0 border',
                          a.enabled
                            ? 'border-brand/40 bg-brand/10 text-brand'
                            : 'border-line bg-base-soft text-ink-muted',
                        )}
                      >
                        <UserRound size={17} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-ink break-all">{a.email}</span>
                          <span
                            className={cx(
                              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border',
                              a.enabled
                                ? 'border-ok/40 bg-ok/10 text-ok'
                                : 'border-line bg-base-soft text-ink-muted',
                            )}
                          >
                            {a.enabled ? 'Đang bật' : 'Đang tắt'}
                          </span>
                          {a.totpSecret && (
                            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border border-brand/40 bg-brand/10 text-brand">
                              <ShieldCheck size={11} /> 2FA / TOTP
                            </span>
                          )}
                          {(a.toolUsername || a.toolPassword) && (
                            <span
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border border-sky-400/40 bg-sky-400/10 text-sky-400"
                              title="Tài khoản tự động đăng nhập công cụ bên trong Google Flow"
                            >
                              <KeyRound size={11} /> TK công cụ
                            </span>
                          )}
                          {a.note && <span className="text-[11px] text-ink-muted truncate max-w-[240px]">· {a.note}</span>}
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 text-xs">
                          <span className="text-ink-muted">Mật khẩu:</span>
                          <span className="font-mono text-ink-body break-all select-text">
                            {shown ? a.password : '•'.repeat(Math.min(12, Math.max(6, a.password.length)))}
                          </span>
                          <button
                            className="p-1 rounded text-ink-muted hover:text-ink hover:bg-base-soft"
                            title={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                            onClick={() => toggleReveal(a.id)}
                          >
                            {shown ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                        </div>
                        {(a.toolUsername || a.toolPassword) && (
                          <div className="mt-1 flex items-center gap-2 text-xs">
                            <span className="text-ink-muted">Công cụ:</span>
                            <span className="font-mono text-ink-body break-all select-text">
                              {a.toolUsername || a.email} /{' '}
                              {shown
                                ? a.toolPassword || a.password
                                : '•'.repeat(
                                    Math.min(12, Math.max(6, (a.toolPassword || a.password).length)),
                                  )}
                            </span>
                          </div>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-muted">
                          <span>
                            Dùng tự động: <b className="text-ink-body">{a.useCount ?? 0}</b> lần
                          </span>
                          <span>
                            Gần nhất:{' '}
                            <b className="text-ink-body">
                              {a.lastUsedAt ? formatDateTime(a.lastUsedAt) : 'chưa dùng'}
                            </b>
                          </span>
                          {a.lastStatus && (
                            <span
                              className={cx(
                                'inline-flex items-center gap-1',
                                a.lastStatus === 'Thành công' ? 'text-ok' : 'text-danger',
                              )}
                            >
                              {a.lastStatus === 'Thành công' ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                              {a.lastStatus}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          className={cx('btn-ghost btn-sm', a.enabled && 'text-ok')}
                          title={a.enabled ? 'Tắt tài khoản (không dùng để tự động đăng nhập)' : 'Bật tài khoản'}
                          disabled={busy}
                          onClick={() => void toggleEnabled(a)}
                        >
                          <Power size={14} /> {a.enabled ? 'Tắt' : 'Bật'}
                        </button>
                        <button
                          className="btn-ghost btn-sm"
                          title="Sửa tài khoản"
                          disabled={busy}
                          onClick={() => openEdit(a)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          className="btn-ghost btn-sm text-danger hover:bg-danger/10"
                          title="Xóa tài khoản"
                          disabled={busy}
                          onClick={() => void remove(a)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          <p className="text-[11px] text-ink-muted leading-relaxed">
            {accounts.length > 0
              ? 'Mỗi lần mở profile Flow mới, app chọn ngẫu nhiên một tài khoản đang bật (và có mật khẩu) để điền đăng nhập — tài khoản có mã TOTP sẽ tự sinh mã 6 số. Phần "Tài khoản công cụ" (tuỳ chọn) dùng để tự đăng nhập màn hình XÁC THỰC TRUY CẬP của công cụ bên trong Flow. Mã 2FA/TOTP là khóa bí mật Base32 (16–64 ký tự) lấy khi thiết lập ứng dụng Authenticator cho tài khoản Google đó.'
              : 'Khi thêm tài khoản, các thay đổi được lưu ngay vào dữ liệu bản quyền (online: đồng bộ cho mọi máy khách; offline: lưu trên máy này).'}
          </p>
        </div>
      </Section>

      <Modal
        open={formOpen}
        onClose={() => !busy && setFormOpen(false)}
        title={editingId ? 'Sửa tài khoản Google' : 'Thêm tài khoản Google'}
        icon={
          <div className="w-9 h-9 rounded-xl bg-brand/15 grid place-items-center text-brand">
            <KeyRound size={18} />
          </div>
        }
        footer={
          <>
            <button className="btn-ghost" disabled={busy} onClick={() => setFormOpen(false)}>
              Hủy
            </button>
            <button className="btn-primary" disabled={busy} onClick={() => void submitForm()}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Lưu tài khoản
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {formErr && (
            <div className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{formErr}</div>
          )}
          <div>
            <label className="label">Email Google *</label>
            <input
              className="input"
              type="email"
              autoComplete="off"
              placeholder="vidu@gmail.com"
              value={form.email}
              onChange={(e) => {
                setForm({ ...form, email: e.target.value })
                setFormErr(null)
              }}
            />
          </div>
          <div>
            <label className="label">Mật khẩu Google *</label>
            <div className="relative">
              <input
                className="input pr-10"
                type={showFormPw ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Nhập mật khẩu tài khoản Google"
                value={form.password}
                onChange={(e) => {
                  setForm({ ...form, password: e.target.value })
                  setFormErr(null)
                }}
              />
              <button
                type="button"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                title={showFormPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                onClick={() => setShowFormPw((v) => !v)}
              >
                {showFormPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
          <div>
            <label className="label">Khóa bí mật TOTP — nếu tài khoản bật xác thực 2 lớp (tuỳ chọn)</label>
            <input
              className="input font-mono text-xs tracking-wider"
              autoComplete="off"
              placeholder="VD: JBSW Y3DP EHPK 3PXP (Base32)"
              value={form.totpSecret}
              onChange={(e) => {
                setForm({ ...form, totpSecret: e.target.value.toUpperCase().replace(/[^A-Z2-7\s]/g, '') })
                setFormErr(null)
              }}
            />
            <p className="mt-1 text-[11px] text-ink-muted">
              Lấy từ ứng dụng Authenticator khi thiết lập 2FA cho tài khoản Google. App dùng khóa này để tự sinh mã 6 số khi Google hỏi.
            </p>
          </div>
          <div>
            <label className="label">Ghi chú (tuỳ chọn)</label>
            <input
              className="input"
              placeholder="VD: tài khoản dùng cho khách A…"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </div>
          <div className="rounded-xl border border-line bg-base p-3.5 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <KeyRound size={13} className="text-brand" /> Tài khoản công cụ bên trong Google Flow (tuỳ chọn)
            </div>
            <p className="text-[11px] text-ink-muted leading-relaxed">
              Dùng để tự động điền màn hình “XÁC THỰC TRUY CẬP” (TÊN ĐĂNG NHẬP / MẬT KHẨU) của công cụ trong iframe Flow. Để trống
              cả hai ô nếu công cụ dùng chung email/mật khẩu Google ở trên.
            </p>
            <div>
              <label className="label">Tên đăng nhập công cụ</label>
              <input
                className="input"
                autoComplete="off"
                placeholder="Để trống = dùng Email Google"
                value={form.toolUsername}
                onChange={(e) => {
                  setForm({ ...form, toolUsername: e.target.value })
                  setFormErr(null)
                }}
              />
            </div>
            <div>
              <label className="label">Mật khẩu công cụ</label>
              <div className="relative">
                <input
                  className="input pr-10"
                  type={showToolPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Để trống = dùng mật khẩu Google"
                  value={form.toolPassword}
                  onChange={(e) => {
                    setForm({ ...form, toolPassword: e.target.value })
                    setFormErr(null)
                  }}
                />
                <button
                  type="button"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                  title={showToolPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  onClick={() => setShowToolPw((v) => !v)}
                >
                  {showToolPw ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setForm({ ...form, enabled: !form.enabled })}
            className="w-full flex items-center gap-4 rounded-xl border border-line bg-base px-4 py-3 text-left hover:border-brand/40"
          >
            <div className="flex-1">
              <div className="text-sm font-semibold text-ink">Bật dùng để tự động đăng nhập</div>
              <div className="text-xs text-ink-muted">Tắt để tạm thời không dùng tài khoản này khi chọn ngẫu nhiên.</div>
            </div>
            <span className={cx('w-11 h-6 rounded-full p-0.5 transition', form.enabled ? 'bg-brand' : 'bg-line')}>
              <span
                className={cx('block w-5 h-5 rounded-full bg-white transition', form.enabled && 'translate-x-5')}
              />
            </span>
          </button>
        </div>
      </Modal>
    </div>
  )
}
