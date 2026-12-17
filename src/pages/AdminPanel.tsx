import {
  Ban,
  CalendarPlus,
  ClipboardCopy,
  Cpu,
  Download,
  FileClock,
  FolderOpen,
  Info,
  KeyRound,
  ListChecks,
  RotateCcw,
  Save,
  ScanSearch,
  Search,
  Settings2,
  ShieldCheck,
  Tags,
  Trash2,
  Unlock,
  UserCog,
  Wand2,
  Zap,
  Cloud,
  PackageCheck,
  Boxes,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PLAN_ORDER, type AppSettings, type InspectKeyResult, type KeyRecord, type KeyStatus, type LogEntry, type PlanConfig, type PlanId } from '../../shared/types'
import CatalogAdmin from '../components/CatalogAdmin'
import GoogleAccountsAdmin from '../components/GoogleAccountsAdmin'
import { useConfirm } from '../components/ConfirmDialog'
import TwoFactorSection from '../components/TwoFactorSection'
import Modal from '../components/Modal'
import { useToast } from '../components/Toast'
import Topbar from '../components/Topbar'
import { useUpdateStatus } from '../components/UpdateNotice'
import { cx, formatDate, formatDateTime, formatKeyInput, formatVnd } from '../lib/format'
import { useApp } from '../lib/store'

type Tab = 'generate' | 'keys' | 'catalog' | 'plans' | 'google' | 'settings' | 'account' | 'logs'

const STATUS: Record<KeyStatus, { label: string; cls: string }> = {
  unused: { label: 'Chưa kích hoạt', cls: 'bg-zinc-500/20 text-zinc-300' },
  active: { label: 'Đang hoạt động', cls: 'bg-ok/15 text-ok' },
  expired: { label: 'Hết hạn', cls: 'bg-brand/15 text-brand' },
  banned: { label: 'Bị khóa', cls: 'bg-danger/15 text-danger' },
  replaced: { label: 'Đã gộp (gia hạn)', cls: 'bg-sky-500/15 text-sky-400' },
}

function Section({ title, icon: Icon, children, right }: { title: string; icon: typeof Info; children: React.ReactNode; right?: React.ReactNode }) {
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

/* ---------------- Tạo mã ---------------- */
function GenerateTab({ plans, onCreated }: { plans: PlanConfig[]; onCreated: () => void }) {
  const toast = useToast()
  const [planId, setPlanId] = useState<PlanId>('basic')
  const [count, setCount] = useState(5)
  const [hwid, setHwid] = useState('')
  const [note, setNote] = useState('')
  const [result, setResult] = useState<KeyRecord[]>([])

  const generate = async () => {
    const r = await window.api.admin.generateKeys(planId, count, hwid, note)
    if (!r.ok) return toast('error', r.error)
    setResult(r.data)
    onCreated()
    toast('success', `Đã tạo ${r.data.length} mã kích hoạt.`)
  }
  const planName = (id: PlanId) => plans.find((p) => p.id === id)?.name ?? id

  return (
    <div className="grid grid-cols-[380px_1fr] gap-5">
      <Section title="Trình tạo Mã Kích Hoạt" icon={Wand2}>
        <div className="space-y-4">
          <div>
            <label className="label">Gói cước</label>
            <div className="grid grid-cols-2 gap-2">
              {PLAN_ORDER.map((id) => {
                const p = plans.find((x) => x.id === id)!
                return (
                  <button
                    key={id}
                    onClick={() => setPlanId(id)}
                    className={cx(
                      'rounded-xl border px-3 py-2 text-left transition',
                      planId === id ? 'border-brand bg-brand/10' : 'border-line hover:border-brand/40',
                    )}
                  >
                    <div className="text-sm font-semibold text-ink">{p.durationLabel}</div>
                    <div className="text-[11px] text-ink-muted">{p.name}</div>
                  </button>
                )
              })}
            </div>
            {planId === 'lifetime' && (
              <p className="mt-2 text-[11px] text-brand">Mã Vĩnh viễn = Master Key, đăng nhập với quyền Admin.</p>
            )}
          </div>
          <div>
            <label className="label">Số lượng mã (1 – 500)</label>
            <input type="number" min={1} max={500} className="input" value={count} onChange={(e) => setCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
          </div>
          <div>
            <label className="label">Gắn sẵn HWID khách (tuỳ chọn — khuyên dùng)</label>
            <input className="input font-mono text-xs" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={hwid} onChange={(e) => setHwid(e.target.value.toUpperCase())} />
            <p className="mt-1 text-[11px] text-ink-muted">Mã gắn HWID chỉ kích hoạt được trên đúng máy của khách.</p>
          </div>
          <div>
            <label className="label">Ghi chú (tên khách, SĐT...)</label>
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button className="btn-primary w-full py-3" onClick={generate}>
            <KeyRound size={18} /> Tạo {count} mã {planName(planId)}
          </button>
        </div>
      </Section>

      <Section
        title={`Mã vừa tạo (${result.length})`}
        icon={ListChecks}
        right={
          result.length > 0 && (
            <div className="flex gap-2">
              <button
                className="btn-ghost btn-sm"
                onClick={async () => {
                  await window.api.app.copy(result.map((k) => k.key).join('\n'))
                  toast('success', 'Đã copy toàn bộ mã.')
                }}
              >
                <ClipboardCopy size={14} /> Copy tất cả
              </button>
              <button className="btn-ghost btn-sm" onClick={() => window.api.admin.exportKeys(result.map((k) => k.key))}>
                <Download size={14} /> Xuất CSV
              </button>
            </div>
          )
        }
      >
        {result.length === 0 ? (
          <p className="text-sm text-ink-muted">Chưa có mã nào. Chọn gói, số lượng rồi bấm tạo.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 max-h-[520px] overflow-y-auto pr-1">
            {result.map((k) => (
              <button
                key={k.key}
                onClick={async () => {
                  await window.api.app.copy(k.key)
                  toast('success', `Đã copy ${k.key}`)
                }}
                className="group flex items-center justify-between rounded-xl border border-line bg-base px-3 py-2.5 hover:border-brand/50"
              >
                <span className="font-mono text-sm text-ink tracking-wider">{k.key}</span>
                <ClipboardCopy size={14} className="text-ink-muted group-hover:text-brand" />
              </button>
            ))}
          </div>
        )}
      </Section>
    </div>
  )
}

/* ---------------- Quản lý mã ---------------- */
function KeysTab({ keys, setKeys, plans }: { keys: KeyRecord[]; setKeys: (k: KeyRecord[]) => void; plans: PlanConfig[] }) {
  const { session } = useApp()
  const online = session.licenseMode === 'online'
  const toast = useToast()
  const confirm = useConfirm()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<KeyStatus | 'all'>('all')
  const [extendKey, setExtendKey] = useState<KeyRecord | null>(null)
  const [days, setDays] = useState(30)
  const [inspect, setInspect] = useState('')
  const [inspectResult, setInspectResult] = useState<InspectKeyResult | null>(null)

  const filtered = useMemo(
    () =>
      keys.filter(
        (k) =>
          (status === 'all' || k.status === status) &&
          (!q || `${k.key} ${k.note} ${k.hwid ?? ''} ${k.boundHwid ?? ''}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [keys, q, status],
  )
  const planName = (id: PlanId) => plans.find((p) => p.id === id)?.name ?? id
  const apply = (r: { ok: true; data: KeyRecord[] } | { ok: false; error: string }, msg: string) => {
    if (r.ok) {
      setKeys(r.data)
      toast('success', msg)
    } else toast('error', r.error)
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-brand/30 bg-brand/[0.06] px-5 py-3.5 flex gap-3 text-sm text-ink-body">
        <Info size={18} className="text-brand shrink-0 mt-0.5" />
        {online ? (
          <p>
            <b className="text-ok">Chế độ Online:</b> mọi mã được quản lý tập trung trên server bản quyền. Gia hạn / Khóa / Reset HWID /
            Reset lượt có hiệu lực ngay trên máy khách (tối đa 5 phút để đồng bộ). Mỗi mã chỉ đăng nhập được trên 1 máy và 1 phiên tại
            một thời điểm.
          </p>
        ) : (
          <p>
            <b className="text-ink">Chế độ Offline:</b> mã được ký số nên máy khách tự xác thực không cần server. Thao tác Gia hạn / Khóa
            / Reset HWID dưới đây áp dụng cho dữ liệu trên máy này. Để hỗ trợ khách ở máy khác (đổi máy, gia hạn), hãy tạo{' '}
            <b className="text-ink">mã mới gắn HWID</b> của khách. Muốn quản lý tập trung, hãy bật server license (xem README).
          </p>
        )}
      </div>

      <Section title="Kiểm tra nhanh một mã" icon={ScanSearch}>
        <div className="flex gap-2">
          <input className="input font-mono" placeholder="MRTHIEN-XXXX-XXXX-XXXX" value={inspect} onChange={(e) => setInspect(formatKeyInput(e.target.value))} />
          <button
            className="btn-ghost shrink-0"
            onClick={async () => {
              const r = await window.api.admin.inspectKey(inspect)
              if (r.ok) setInspectResult(r.data)
              else {
                setInspectResult(null)
                toast('error', r.error)
              }
            }}
          >
            <ScanSearch size={16} /> Kiểm tra
          </button>
        </div>
        {inspectResult && (
          <div className={cx('mt-3 grid gap-2 text-sm', inspectResult.status ? 'grid-cols-5' : 'grid-cols-4')}>
            {inspectResult.status && (
              <div className="rounded-lg bg-base border border-line px-3 py-2">
                <div className="text-[11px] text-ink-muted">Trạng thái</div>
                <span className={cx('chip mt-0.5', STATUS[inspectResult.status].cls)}>{STATUS[inspectResult.status].label}</span>
              </div>
            )}
            <div className="rounded-lg bg-base border border-line px-3 py-2">
              <div className="text-[11px] text-ink-muted">Gói</div>
              <div className="font-semibold text-ink">{inspectResult.planName}</div>
            </div>
            <div className="rounded-lg bg-base border border-line px-3 py-2">
              <div className="text-[11px] text-ink-muted">{online ? 'Trên server' : 'Chữ ký'}</div>
              <div className={cx('font-semibold', inspectResult.signature === 'valid' ? 'text-ok' : inspectResult.signature === 'invalid' ? 'text-danger' : 'text-ink-muted')}>
                {inspectResult.signature === 'valid' ? (online ? 'Tồn tại' : 'Hợp lệ') : inspectResult.signature === 'invalid' ? 'Mã giả' : 'Không xác định (gắn HWID lạ)'}
              </div>
            </div>
            <div className="rounded-lg bg-base border border-line px-3 py-2">
              <div className="text-[11px] text-ink-muted">Gắn HWID</div>
              <div className="font-semibold text-ink">{inspectResult.bound ? 'Có' : 'Không'}</div>
            </div>
            <div className="rounded-lg bg-base border border-line px-3 py-2">
              <div className="text-[11px] text-ink-muted">Dùng được trên máy này</div>
              <div className={cx('font-semibold', inspectResult.validHere ? 'text-ok' : 'text-danger')}>{inspectResult.validHere ? 'Có' : 'Không'}</div>
            </div>
          </div>
        )}
      </Section>

      <Section
        title={`Quản lý Người dùng & Key (${filtered.length}/${keys.length})`}
        icon={KeyRound}
        right={
          <button className="btn-ghost btn-sm" onClick={() => window.api.admin.exportKeys(filtered.map((k) => k.key))} disabled={!filtered.length}>
            <Download size={14} /> Xuất CSV
          </button>
        }
      >
        <div className="flex gap-3 mb-4">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input className="input pl-9" placeholder="Tìm theo mã, ghi chú, HWID..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="input w-52" value={status} onChange={(e) => setStatus(e.target.value as KeyStatus | 'all')}>
            <option value="all">Tất cả trạng thái</option>
            {(Object.keys(STATUS) as KeyStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS[s].label}
              </option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="bg-base text-[11px] uppercase tracking-wider text-ink-muted">
              <tr>
                <th className="text-left px-4 py-3">Mã kích hoạt</th>
                <th className="text-left px-3 py-3">Gói</th>
                <th className="text-left px-3 py-3">Trạng thái</th>
                <th className="text-left px-3 py-3">HWID</th>
                <th className="text-left px-3 py-3">Hết hạn</th>
                <th className="text-left px-3 py-3">Ghi chú</th>
                <th className="text-right px-4 py-3">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-muted">
                    Chưa có mã nào.
                  </td>
                </tr>
              )}
              {filtered.map((k) => (
                <tr key={k.key} className="border-t border-line hover:bg-base-soft/50">
                  <td className="px-4 py-2.5">
                    <button
                      className="font-mono text-ink hover:text-brand tracking-wide"
                      title="Copy"
                      onClick={async () => {
                        await window.api.app.copy(k.key)
                        toast('success', 'Đã copy mã.')
                      }}
                    >
                      {k.key}
                    </button>
                    <div className="text-[10px] text-ink-muted">Tạo {formatDate(k.createdAt)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-ink-body">{planName(k.planId)}</td>
                  <td className="px-3 py-2.5">
                    <span className={cx('chip', STATUS[k.status].cls)}>{STATUS[k.status].label}</span>
                    {online && k.status === 'active' && (
                      <div className="mt-1 flex items-center gap-1 text-[10px] text-ink-muted whitespace-nowrap">
                        <span className={cx('w-1.5 h-1.5 rounded-full', k.online ? 'bg-ok' : 'bg-ink-muted/50')} />
                        {k.online ? 'Đang online' : `Lần cuối ${formatDateTime(k.lastSeenAt ?? null)}`}
                      </div>
                    )}
                    {online && k.replacedBy && <div className="mt-1 text-[10px] text-sky-400 font-mono whitespace-nowrap">→ {k.replacedBy}</div>}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-ink-muted max-w-[180px]">
                    <div className="truncate" title={k.hwid ?? ''}>
                      {k.hwid ?? '—'}
                    </div>
                    {k.boundHwid && (
                      <div className="truncate text-brand/80" title={`Gắn sẵn: ${k.boundHwid}`}>
                        🔒 {k.boundHwid}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-ink-body">
                    {k.planId === 'lifetime' ? 'Vĩnh viễn' : formatDate(k.expiresAt)}
                    {k.extraDays !== 0 && <div className="text-[10px] text-brand">+{k.extraDays} ngày</div>}
                    {online && k.status === 'active' && <div className="text-[10px] text-ink-muted">Hôm nay: {k.usedToday ?? 0} lượt</div>}
                  </td>
                  <td className="px-3 py-2.5 text-ink-muted max-w-[160px] truncate">{k.note || '—'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button title="Gia hạn thêm ngày" className="p-1.5 rounded-lg text-ink-muted hover:text-brand hover:bg-brand/10" onClick={() => setExtendKey(k)}>
                        <CalendarPlus size={15} />
                      </button>
                      {online && k.status === 'active' && (
                        <button
                          title="Reset lượt dùng hôm nay"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-emerald-400 hover:bg-emerald-500/10"
                          onClick={async () => {
                            const r = await window.api.admin.resetUsage(k.key)
                            if (!r.ok) return toast('error', r.error)
                            apply(await window.api.admin.listKeys(), 'Đã reset lượt dùng hôm nay.')
                          }}
                        >
                          <Zap size={15} />
                        </button>
                      )}
                      <button
                        title="Reset HWID"
                        className="p-1.5 rounded-lg text-ink-muted hover:text-sky-400 hover:bg-sky-500/10"
                        onClick={async () => {
                          if (!(await confirm({ title: 'Reset HWID', message: `Gỡ liên kết thiết bị của mã ${k.key}? Lần đăng nhập tiếp theo sẽ gắn với máy mới.`, confirmText: 'Reset HWID' }))) return
                          apply(await window.api.admin.resetHwid(k.key), 'Đã reset HWID.')
                        }}
                      >
                        <RotateCcw size={15} />
                      </button>
                      {k.status === 'banned' ? (
                        <button title="Mở khóa" className="p-1.5 rounded-lg text-ink-muted hover:text-ok hover:bg-ok/10" onClick={async () => apply(await window.api.admin.setBanned(k.key, false), 'Đã mở khóa mã.')}>
                          <Unlock size={15} />
                        </button>
                      ) : (
                        <button
                          title="Khóa mã (Ban)"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10"
                          onClick={async () => {
                            if (!(await confirm({ title: 'Khóa mã', message: `Khóa mã ${k.key}? Người dùng sẽ bị đăng xuất và không thể dùng mã này.`, confirmText: 'Khóa mã', danger: true }))) return
                            apply(await window.api.admin.setBanned(k.key, true), 'Đã khóa mã.')
                          }}
                        >
                          <Ban size={15} />
                        </button>
                      )}
                      <button
                        title="Xóa khỏi danh sách"
                        className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10"
                        onClick={async () => {
                          if (!(await confirm({ title: 'Xóa mã', message: `Xóa ${k.key} khỏi danh sách quản lý? (Mã vẫn hợp lệ nếu đã gửi cho khách — hãy Khóa nếu muốn vô hiệu hóa.)`, confirmText: 'Xóa', danger: true }))) return
                          apply(await window.api.admin.deleteKey(k.key), 'Đã xóa mã khỏi danh sách.')
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Modal
        open={!!extendKey}
        onClose={() => setExtendKey(null)}
        title="Gia hạn thêm ngày"
        width="max-w-sm"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setExtendKey(null)}>
              Hủy
            </button>
            <button
              className="btn-primary"
              onClick={async () => {
                apply(await window.api.admin.extendKey(extendKey!.key, days), `Đã gia hạn ${days} ngày.`)
                setExtendKey(null)
              }}
            >
              <CalendarPlus size={16} /> Gia hạn
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-muted mb-3 font-mono">{extendKey?.key}</p>
        <div className="flex gap-2 mb-3">
          {[7, 30, 90, 180, 365].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={cx('btn-sm btn', days === d ? 'bg-brand text-white' : 'btn-ghost')}>
              {d}d
            </button>
          ))}
        </div>
        <input type="number" className="input" value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} />
      </Modal>
    </div>
  )
}

/* ---------------- Bảng giá ---------------- */
function PlansTab({ plans }: { plans: PlanConfig[] }) {
  const { reloadSettings } = useApp()
  const toast = useToast()
  const [rows, setRows] = useState<PlanConfig[]>(plans)
  useEffect(() => setRows(plans), [plans])
  const set = (id: PlanId, patch: Partial<PlanConfig>) => setRows((r) => r.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  return (
    <Section
      title="Tùy chỉnh gói cước & lượt dùng / ngày"
      icon={Tags}
      right={
        <button
          className="btn-primary btn-sm"
          onClick={async () => {
            const r = await window.api.admin.updatePlans(rows)
            if (!r.ok) return toast('error', r.error)
            await reloadSettings()
            toast('success', 'Đã lưu bảng giá.')
          }}
        >
          <Save size={14} /> Lưu thay đổi
        </button>
      }
    >
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-base text-[11px] uppercase tracking-wider text-ink-muted">
            <tr>
              <th className="text-left px-4 py-3">Tên gói</th>
              <th className="text-left px-3 py-3">Thời hạn</th>
              <th className="text-left px-3 py-3">Giá (VNĐ)</th>
              <th className="text-left px-3 py-3">Lượt / ngày</th>
              <th className="text-left px-3 py-3">Đối tượng</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-4 py-2.5">
                  <input className="input py-1.5" value={p.name} onChange={(e) => set(p.id, { name: e.target.value })} />
                </td>
                <td className="px-3 py-2.5 text-ink-body whitespace-nowrap">{p.durationLabel}</td>
                <td className="px-3 py-2.5">
                  <input type="number" className="input py-1.5 w-36" value={p.price} onChange={(e) => set(p.id, { price: Number(e.target.value) })} />
                  <div className="text-[10px] text-ink-muted mt-0.5">{formatVnd(p.price)}</div>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      className="input py-1.5 w-24"
                      disabled={p.dailyLimit === null}
                      value={p.dailyLimit ?? ''}
                      onChange={(e) => set(p.id, { dailyLimit: Number(e.target.value) })}
                    />
                    <label className="flex items-center gap-1.5 text-xs text-ink-muted whitespace-nowrap">
                      <input
                        type="checkbox"
                        className="accent-[#FF6B00]"
                        checked={p.dailyLimit === null}
                        onChange={(e) => set(p.id, { dailyLimit: e.target.checked ? null : 50 })}
                      />
                      Không giới hạn
                    </label>
                  </div>
                </td>
                <td className="px-3 py-2.5">
                  <input className="input py-1.5" value={p.audience} onChange={(e) => set(p.id, { audience: e.target.value })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

/* ---------------- Cài đặt ---------------- */
function Toggle({ checked, onChange, label, desc }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc: string }) {
  return (
    <button onClick={() => onChange(!checked)} className="w-full flex items-center gap-4 rounded-xl border border-line bg-base px-4 py-3 text-left hover:border-brand/40">
      <div className="flex-1">
        <div className="text-sm font-semibold text-ink">{label}</div>
        <div className="text-xs text-ink-muted">{desc}</div>
      </div>
      <span className={cx('w-11 h-6 rounded-full p-0.5 transition', checked ? 'bg-brand' : 'bg-line')}>
        <span className={cx('block w-5 h-5 rounded-full bg-white transition', checked && 'translate-x-5')} />
      </span>
    </button>
  )
}

function SettingsTab({ settings }: { settings: AppSettings }) {
  const { reloadSettings, session } = useApp()
  const online = session.licenseMode === 'online'
  const [serverUrl, setServerUrl] = useState<string | null>(null)
  useEffect(() => {
    void window.api.app.info().then((r) => r.ok && setServerUrl(r.data.serverUrl))
  }, [])
  const toast = useToast()
  const confirm = useConfirm()
  const [s, setS] = useState(settings)
  useEffect(() => setS(settings), [settings])

  const save = async () => {
    const r = await window.api.admin.updateSettings({
      zaloPhone: s.zaloPhone,
      payment: s.payment,
      allowUserAddTools: s.allowUserAddTools,
      chromeConsumesUse: s.chromeConsumesUse,
      defaultFlowUrl: s.defaultFlowUrl,
    })
    if (!r.ok) return toast('error', r.error)
    await reloadSettings()
    toast('success', 'Đã lưu cài đặt.')
  }

  return (
    <div className="grid grid-cols-2 gap-5">
      <Section title="Thông tin liên hệ & thanh toán" icon={Settings2}>
        <div className="space-y-3">
          <div>
            <label className="label">Số Zalo Admin</label>
            <input className="input" value={s.zaloPhone} onChange={(e) => setS({ ...s, zaloPhone: e.target.value })} />
          </div>
          {(
            [
              ['bankName', 'Ngân hàng'],
              ['accountNumber', 'Số tài khoản'],
              ['accountName', 'Chủ tài khoản'],
              ['transferNote', 'Mẫu nội dung chuyển khoản (dùng <Tên gói>)'],
            ] as const
          ).map(([k, label]) => (
            <div key={k}>
              <label className="label">{label}</label>
              <input className="input" value={s.payment[k]} onChange={(e) => setS({ ...s, payment: { ...s.payment, [k]: e.target.value } })} />
            </div>
          ))}
        </div>
      </Section>
      <div className="space-y-5">
        <Section title="Phân quyền & hành vi" icon={ShieldCheck}>
          <div className="space-y-3">
            <Toggle
              checked={s.allowUserAddTools}
              onChange={(v) => setS({ ...s, allowUserAddTools: v })}
              label="Cho phép User thêm / sửa tool"
              desc="Tắt để chỉ Admin được quản lý Kho Tool."
            />
            <Toggle
              checked={s.chromeConsumesUse}
              onChange={(v) => setS({ ...s, chromeConsumesUse: v })}
              label="Mở Chrome Flow tính 1 lượt"
              desc="Mỗi lần mở 1 profile sẽ trừ 1 lượt dùng trong ngày."
            />
            <div>
              <label className="label">URL Google Flow mặc định</label>
              <input className="input font-mono text-xs" value={s.defaultFlowUrl} onChange={(e) => setS({ ...s, defaultFlowUrl: e.target.value })} />
            </div>
            <button className="btn-primary w-full" onClick={save}>
              <Save size={16} /> Lưu cài đặt
            </button>
          </div>
        </Section>
        <VersionSection />
        <Section title="Server bản quyền" icon={Cloud}>
          {online ? (
            <div className="text-sm space-y-1">
              <div className="flex items-center gap-2 text-ok font-semibold">
                <span className="w-2 h-2 rounded-full bg-ok" /> ONLINE — quản lý tập trung
              </div>
              <div className="font-mono text-xs text-ink-muted break-all">{serverUrl}</div>
              <p className="text-xs text-ink-muted">Bảng giá, Zalo, thanh toán và phân quyền ở trang này được lưu trên server và áp dụng cho mọi máy khách.</p>
            </div>
          ) : (
            <div className="text-sm space-y-1">
              <div className="flex items-center gap-2 text-ink font-semibold">
                <span className="w-2 h-2 rounded-full bg-ink-muted" /> OFFLINE — mã ký số tại máy
              </div>
              <p className="text-xs text-ink-muted">Tạo file license-server.json (xem README) rồi build lại để bật quản lý tập trung.</p>
            </div>
          )}
        </Section>
        <Section title="Dữ liệu" icon={Cpu}>
          <div className="flex gap-2">
            <button className="btn-ghost flex-1" onClick={() => window.api.app.openDataDir()}>
              <FolderOpen size={16} /> Mở thư mục dữ liệu
            </button>
            {!online && <button
              className="btn-ghost flex-1"
              onClick={async () => {
                if (!(await confirm({ title: 'Reset lượt dùng', message: 'Đặt lại số lượt đã dùng hôm nay trên máy này về 0?' }))) return
                const r = await window.api.admin.resetUsage()
                if (r.ok) toast('success', 'Đã reset lượt dùng hôm nay.')
              }}
            >
              <RotateCcw size={16} /> Reset lượt hôm nay
            </button>}
          </div>
        </Section>
      </div>
    </div>
  )
}

/* ---------------- Tài khoản ---------------- */
const UPDATE_STATE: Record<string, string> = {
  idle: 'Chưa kiểm tra',
  checking: 'Đang kiểm tra…',
  none: 'Đang dùng bản mới nhất',
  available: 'Có bản mới',
  downloading: 'Đang tải bản mới',
  downloaded: 'Bản mới đã tải xong — sẵn sàng cài',
  error: 'Lỗi',
}

function VersionSection() {
  const st = useUpdateStatus()
  const toast = useToast()
  if (!st) return null
  return (
    <Section title="Phiên bản & tự cập nhật" icon={PackageCheck}>
      <div className="flex items-start gap-4">
        <div className="flex-1 text-sm space-y-1">
          <div>
            Đang dùng: <b className="text-ink">v{st.currentVersion}</b>
            {st.version && st.version !== st.currentVersion && (
              <>
                {' '}
                · Mới nhất: <b className="text-brand">v{st.version}</b>
              </>
            )}
          </div>
          {st.enabled ? (
            <div className={cx('text-xs', st.state === 'error' ? 'text-danger' : 'text-ink-muted')}>
              {UPDATE_STATE[st.state]}
              {st.state === 'downloading' && ` ${st.percent}%`}
              {st.state === 'error' && st.error ? `: ${st.error}` : ''}
              {st.checkedAt && ` · kiểm tra lúc ${formatDateTime(st.checkedAt)}`}
            </div>
          ) : (
            <div className="text-xs text-ink-muted">
              Tự cập nhật đang tắt (chưa cấu hình "updateUrl" trong license-server.json, hoặc đang chạy bản dev).
            </div>
          )}
        </div>
        {st.enabled &&
          (st.state === 'downloaded' ? (
            <button className="btn-primary btn-sm" onClick={() => void window.api.update.install()}>
              <RotateCcw size={14} /> Cài & khởi động lại
            </button>
          ) : (
            <button
              className="btn-ghost btn-sm"
              disabled={st.state === 'checking' || st.state === 'downloading'}
              onClick={async () => {
                const r = await window.api.update.check()
                if (r.ok && r.data.state === 'none') toast('success', 'Bạn đang dùng bản mới nhất.')
              }}
            >
              <RotateCcw size={14} /> Kiểm tra cập nhật
            </button>
          ))}
      </div>
    </Section>
  )
}

function AccountTab() {
  const { session } = useApp()
  const toast = useToast()
  const online = session.licenseMode === 'online'
  const [u, setU] = useState(session.username ?? 'admin')
  const [oldP, setOldP] = useState('')
  const [newP, setNewP] = useState('')
  const [confirmP, setConfirmP] = useState('')
  return (
    <div className="max-w-lg space-y-5">
      <Section title={online ? 'Mật khẩu Admin server' : 'Tài khoản Admin'} icon={UserCog}>
        <div className="space-y-3">
          {!online && (
            <div>
              <label className="label">Tên đăng nhập</label>
              <input className="input" value={u} onChange={(e) => setU(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label">Mật khẩu hiện tại</label>
            <input type="password" className="input" value={oldP} onChange={(e) => setOldP(e.target.value)} />
          </div>
          <div>
            <label className="label">Mật khẩu mới (tối thiểu {online ? 10 : 6} ký tự)</label>
            <input type="password" className="input" value={newP} onChange={(e) => setNewP(e.target.value)} />
          </div>
          <div>
            <label className="label">Nhập lại mật khẩu mới</label>
            <input type="password" className="input" value={confirmP} onChange={(e) => setConfirmP(e.target.value)} />
          </div>
          <button
            className="btn-primary w-full"
            disabled={!oldP || !newP}
            onClick={async () => {
              if (newP !== confirmP) return toast('error', 'Mật khẩu nhập lại không khớp.')
              const r = await window.api.admin.changePassword(u, oldP, newP)
              if (!r.ok) return toast('error', r.error)
              setOldP('')
              setNewP('')
              setConfirmP('')
              toast('success', 'Đã cập nhật tài khoản Admin.')
            }}
          >
            <Save size={16} /> Cập nhật
          </button>
          <p className="text-[11px] text-ink-muted">
            {online
              ? 'Mật khẩu này dùng chung cho mọi máy Admin đăng nhập server. Đổi xong, các máy Admin khác phải đăng nhập lại.'
              : 'Tài khoản mặc định khi cài mới: admin / Admin@123 — hãy đổi ngay sau khi cài.'}
          </p>
        </div>
      </Section>
      <Section title="Xác thực 2 lớp (2FA)" icon={ShieldCheck}>
        <TwoFactorSection />
      </Section>
    </div>
  )
}

/* ---------------- Nhật ký ---------------- */
function LogsTab() {
  const [logs, setLogs] = useState<LogEntry[]>([])
  useEffect(() => {
    void window.api.admin.logs().then((r) => r.ok && setLogs(r.data))
  }, [])
  const color: Record<LogEntry['type'], string> = {
    auth: 'text-sky-400',
    tool: 'text-brand',
    chrome: 'text-emerald-400',
    admin: 'text-fuchsia-400',
    system: 'text-ink-muted',
  }
  return (
    <Section title="Nhật ký hoạt động (300 dòng gần nhất)" icon={FileClock}>
      <div className="rounded-xl border border-line bg-base max-h-[560px] overflow-y-auto font-mono text-xs">
        {logs.map((l, i) => (
          <div key={i} className="flex gap-3 px-4 py-1.5 border-b border-line/50">
            <span className="text-ink-muted/70 shrink-0">{formatDateTime(l.ts)}</span>
            <span className={cx('uppercase w-14 shrink-0', color[l.type])}>{l.type}</span>
            <span className="text-ink-body">{l.message}</span>
          </div>
        ))}
        {!logs.length && <div className="p-6 text-center text-ink-muted">Chưa có nhật ký.</div>}
      </div>
    </Section>
  )
}

export default function AdminPanel() {
  const { settings } = useApp()
  const [tab, setTab] = useState<Tab>('generate')
  const [keys, setKeys] = useState<KeyRecord[]>([])

  const loadKeys = useCallback(async () => {
    const r = await window.api.admin.listKeys()
    if (r.ok) setKeys(r.data)
  }, [])
  useEffect(() => void loadKeys(), [loadKeys])

  const stats = useMemo(() => {
    const s = { total: keys.length, unused: 0, active: 0, expired: 0, banned: 0, replaced: 0 }
    for (const k of keys) s[k.status]++
    return s
  }, [keys])

  const tabs: { id: Tab; label: string; icon: typeof Info }[] = [
    { id: 'generate', label: 'Tạo mã', icon: Wand2 },
    { id: 'keys', label: 'Quản lý Key', icon: KeyRound },
    { id: 'catalog', label: 'Kho tool', icon: Boxes },
    { id: 'plans', label: 'Gói cước', icon: Tags },
    { id: 'google', label: 'Tài khoản Google', icon: Users },
    { id: 'settings', label: 'Cài đặt', icon: Settings2 },
    { id: 'account', label: 'Tài khoản', icon: UserCog },
    { id: 'logs', label: 'Nhật ký', icon: FileClock },
  ]

  return (
    <>
      <Topbar title="Admin Dashboard" subtitle="Quản trị mã kích hoạt, người dùng, gói cước và hệ thống" />
      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-5">
        <div className="grid grid-cols-5 gap-4">
          {(
            [
              ['Tổng số mã', stats.total, 'text-ink'],
              ['Chưa kích hoạt', stats.unused, 'text-zinc-300'],
              ['Đang hoạt động', stats.active, 'text-ok'],
              ['Hết hạn', stats.expired, 'text-brand'],
              ['Bị khóa', stats.banned, 'text-danger'],
            ] as const
          ).map(([label, v, cls]) => (
            <div key={label} className="card px-5 py-4">
              <div className="text-xs text-ink-muted">{label}</div>
              <div className={cx('mt-1 text-2xl font-black', cls)}>{v}</div>
            </div>
          ))}
        </div>

        <div className="flex gap-1.5 p-1 rounded-xl bg-base-card border border-line w-fit">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id)
                if (t.id === 'keys') void loadKeys()
              }}
              className={cx(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition',
                tab === t.id ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              <t.icon size={15} /> {t.label}
            </button>
          ))}
        </div>

        {tab === 'generate' && <GenerateTab plans={settings.plans} onCreated={loadKeys} />}
        {tab === 'keys' && <KeysTab keys={keys} setKeys={setKeys} plans={settings.plans} />}
        {tab === 'catalog' && <CatalogAdmin plans={settings.plans} />}
        {tab === 'plans' && <PlansTab plans={settings.plans} />}
        {tab === 'google' && <GoogleAccountsAdmin />}
        {tab === 'settings' && <SettingsTab settings={settings} />}
        {tab === 'account' && <AccountTab />}
        {tab === 'logs' && <LogsTab />}
      </div>
    </>
  )
}
