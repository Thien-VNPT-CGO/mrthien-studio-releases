import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Chrome,
  Eye,
  MonitorPlay,
  FolderOpen,
  Loader2,
  Lock,
  Mail,
  Pencil,
  Play,
  Plus,
  Power,
  Rocket,
  ScanSearch,
  Square,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChromeProfile, FlowLoginState, FlowViewState } from '../../shared/types'
import FlowWorkspace, { type FlowLayoutMode } from '../components/FlowWorkspace'
import { useConfirm } from '../components/ConfirmDialog'
import Modal from '../components/Modal'
import ProfileFormModal from '../components/ProfileFormModal'
import { useToast } from '../components/Toast'
import Topbar from '../components/Topbar'
import { cx, formatDateTime } from '../lib/format'
import { useApp } from '../lib/store'

export default function ChromeFlow() {
  const { session, settings, showRenew, flowFocus } = useApp()
  const toast = useToast()
  const confirm = useConfirm()
  const [profiles, setProfiles] = useState<ChromeProfile[]>([])
  const [running, setRunning] = useState<Record<string, number>>({})
  const [chromePath, setChromePath] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [delaySec, setDelaySec] = useState(3)
  const [tab, setTab] = useState<'workspace' | 'profiles'>('profiles')
  const [flows, setFlows] = useState<Record<string, FlowViewState>>({})
  const [logins, setLogins] = useState<Record<string, FlowLoginState>>({})
  const loginTimers = useRef<Record<string, number>>({})
  const [order, setOrder] = useState<string[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [mode, setMode] = useState<FlowLayoutMode>('tabs')
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ChromeProfile | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkPrefix, setBulkPrefix] = useState('Flow Account')
  const [bulkCount, setBulkCount] = useState(5)
  const locked = session.expired

  const load = useCallback(async () => {
    const r = await window.api.chrome.list()
    if (r.ok) {
      setProfiles(r.data.profiles)
      setRunning(r.data.running)
      setChromePath(r.data.chromePath)
    }
  }, [])

  useEffect(() => {
    void load()
    const off1 = window.api.chrome.onStatus(({ id, pid }) =>
      setRunning((m) => {
        const n = { ...m }
        if (pid) n[id] = pid
        else delete n[id]
        return n
      }),
    )
    const off2 = window.api.chrome.onBatchProgress(setProgress)
    // Khung Flow nhúng
    void window.api.flow.list().then((r) => {
      if (!r.ok) return
      setFlows(Object.fromEntries(r.data.map((f) => [f.id, f])))
      setOrder(r.data.map((f) => f.id))
      if (r.data.length) {
        setTab('workspace')
        setActive(r.data[0].id)
      }
    })
    const off3 = window.api.flow.onState((st) => {
      setFlows((m) => ({ ...m, [st.id]: st }))
      setOrder((o) => (o.includes(st.id) ? o : [...o, st.id]))
      if (st.download) setNotice({ tone: 'ok', text: `Đã tải về thư mục Downloads: ${st.download.split(/[\\/]/).pop()}` })
    })
    const clearLoginTimer = (id: string) => {
      const t = loginTimers.current[id]
      if (t) {
        window.clearTimeout(t)
        delete loginTimers.current[id]
      }
    }
    const off4 = window.api.flow.onClosed((id) => {
      clearLoginTimer(id)
      setLogins((m) => {
        if (!(id in m)) return m
        const n = { ...m }
        delete n[id]
        return n
      })
      setFlows((m) => {
        const n = { ...m }
        delete n[id]
        return n
      })
      setOrder((o) => o.filter((x) => x !== id))
    })
    const off5 = window.api.flow.onLogin((s) => {
      clearLoginTimer(s.id)
      setLogins((m) => ({ ...m, [s.id]: s }))
      // Thành công: hiện thông báo xanh vài giây rồi tự ẩn
      if (s.state === 'success') {
        loginTimers.current[s.id] = window.setTimeout(() => {
          delete loginTimers.current[s.id]
          setLogins((m) => {
            if (m[s.id]?.state !== 'success') return m
            const n = { ...m }
            delete n[s.id]
            return n
          })
        }, 5000)
      }
    })
    const timers = loginTimers.current
    return () => {
      off1()
      off2()
      off3()
      off4()
      off5()
      for (const t of Object.values(timers)) window.clearTimeout(t)
    }
  }, [load])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(t)
  }, [notice])

  const handleErr = (code: string, error: string) => {
    toast('error', error)
    setNotice({ tone: 'err', text: error })
    if (code === 'EXPIRED' || code === 'LIMIT_REACHED') showRenew()
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const allSelected = profiles.length > 0 && selected.size === profiles.length

  /** Mở Flow ngay trong tool */
  const openEmbedded = async (p: ChromeProfile, focus = true): Promise<boolean> => {
    setLogins((m) => {
      if (!(p.id in m)) return m
      const n = { ...m }
      delete n[p.id]
      return n
    })
    const r = await window.api.flow.open(p.id)
    if (!r.ok) {
      handleErr(r.code, r.error)
      return false
    }
    setFlows((m) => ({ ...m, [p.id]: r.data }))
    setOrder((o) => (o.includes(p.id) ? o : [...o, p.id]))
    if (focus) {
      setActive(p.id)
      setTab('workspace')
    }
    return true
  }

  /** Mở bằng cửa sổ Chrome riêng bên ngoài (tuỳ chọn) */
  const openOne = async (p: ChromeProfile) => {
    const r = await window.api.chrome.open(p.id)
    void load()
    if (r.ok) toast('success', running[p.id] ? `Mở tab mới trong "${p.name}".` : `Đã mở "${p.name}".`)
    else handleErr(r.code, r.error)
  }

  const openBatch = async () => {
    const list = profiles.filter((p) => selected.has(p.id))
    if (!list.length) return toast('info', 'Hãy chọn ít nhất 1 profile.')
    let cancelled = false
    const offCancel = () => (cancelled = true)
    ;(window as unknown as { __cancelFlowBatch?: () => void }).__cancelFlowBatch = offCancel
    let opened = 0
    for (let i = 0; i < list.length && !cancelled; i++) {
      setProgress({ done: i, total: list.length, name: list[i].name })
      if (await openEmbedded(list[i], false)) opened++
      else break
      if (i < list.length - 1 && delaySec > 0) await new Promise((r) => setTimeout(r, delaySec * 1000))
    }
    setProgress(null)
    if (opened) {
      setMode(opened > 1 ? 'grid' : 'tabs')
      setActive(list[0].id)
      setTab('workspace')
      toast('success', `Đã mở ${opened}/${list.length} profile trong tool.`)
    }
  }

  const closeFlow = (id: string) => void window.api.flow.close(id)
  const closeAllFlows = () => void window.api.flow.closeAll()

  const remove = async (p: ChromeProfile) => {
    const okDel = await confirm({
      title: 'Xóa Profile',
      message: (
        <>
          Xóa profile <b className="text-ink">{p.name}</b>? Toàn bộ dữ liệu đăng nhập Google, cookie, lịch sử của profile này sẽ bị
          xóa vĩnh viễn.
        </>
      ),
      confirmText: 'Xóa vĩnh viễn',
      danger: true,
    })
    if (!okDel) return
    const r = await window.api.chrome.remove(p.id)
    if (r.ok) {
      setProfiles(r.data)
      setSelected((s) => {
        const n = new Set(s)
        n.delete(p.id)
        return n
      })
    } else toast('error', r.error)
  }

  const pickChrome = async () => {
    const r = await window.api.app.pickFile('Chọn chrome.exe', [{ name: 'Chrome', extensions: ['exe'] }])
    if (!r.ok || !r.data) return
    const s = await window.api.chrome.setPath(r.data)
    if (s.ok) {
      setChromePath(s.data)
      toast('success', 'Đã lưu đường dẫn Chrome.')
    } else toast('error', s.error)
  }

  const detect = async () => {
    const r = await window.api.chrome.detect()
    if (r.ok) {
      setChromePath(r.data)
      toast('success', 'Đã tìm thấy Google Chrome.')
    } else toast('error', r.error)
  }

  const runningCount = Object.keys(running).length
  const flowCount = order.filter((id) => flows[id]).length
  /** Chỉ Admin thấy URL Flow / mở Chrome ngoài (tránh khách copy link công cụ) */
  const isAdmin = session.role === 'admin'

  const cancelBatch = () => (window as unknown as { __cancelFlowBatch?: () => void }).__cancelFlowBatch?.()

  return (
    <>
      {!flowFocus && (
        <>
          <Topbar title="Google Flow" subtitle={`${profiles.length} profile · ${flowCount} khung đang mở trong tool`} />

          {/* Chuyển giữa không gian làm việc và quản lý profile */}
          <div className="flex items-center gap-3 px-8 pt-4 pb-3">
        <div className="flex p-1 rounded-xl bg-base-card border border-line">
          {(
            [
              ['workspace', `Không gian Flow${flowCount ? ` (${flowCount})` : ''}`, MonitorPlay],
              ['profiles', `Quản lý Profile (${profiles.length})`, Users],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cx(
                'flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap',
                tab === id ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
        {notice && (
          <div
            className={cx(
              'flex items-center gap-2 text-xs rounded-lg px-3 py-1.5 border min-w-0',
              notice.tone === 'ok' ? 'border-ok/40 bg-ok/10 text-ok' : 'border-danger/40 bg-danger/10 text-danger',
            )}
          >
            {notice.tone === 'ok' ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertTriangle size={14} className="shrink-0" />}
            <span className="truncate">{notice.text}</span>
            <button className="shrink-0 opacity-70 hover:opacity-100" onClick={() => setNotice(null)}>
              <XCircle size={13} />
            </button>
          </div>
        )}
        {progress && (
          <div className="ml-auto flex items-center gap-2 text-xs text-ink-body">
            <Loader2 size={14} className="animate-spin text-brand" />
            Đang mở {progress.done + 1}/{progress.total} · {progress.name}
            <button className="btn-ghost btn-sm" onClick={cancelBatch}>
              <XCircle size={13} /> Dừng
            </button>
          </div>
        )}
          </div>
        </>
      )}

      {tab === 'workspace' ? (
        <FlowWorkspace
          profiles={profiles}
          flows={flows}
          logins={logins}
          order={order}
          active={active}
          setActive={setActive}
          mode={mode}
          setMode={setMode}
          onClose={closeFlow}
          onCloseAll={closeAllFlows}
          empty={
            <div className="flex-1 overflow-y-auto px-8 pb-8">
              <div className="mt-8 flex flex-col items-center text-center">
                <div className="w-20 h-20 rounded-3xl bg-brand/10 border border-brand/30 grid place-items-center">
                  <MonitorPlay size={36} className="text-brand" />
                </div>
                <h3 className="mt-5 text-lg font-bold text-ink">Chưa mở khung Flow nào</h3>
                <p className="mt-1 text-sm text-ink-muted max-w-lg">
                  Google Flow hiển thị ngay trong tool, mỗi profile một phiên đăng nhập Google riêng. Chọn profile bên dưới để mở.
                </p>
                {locked && (
                  <button className="btn-primary mt-4" onClick={showRenew}>
                    Gói cước đã hết hạn — Gia hạn ngay
                  </button>
                )}
                <div className="mt-6 flex flex-wrap justify-center gap-2 max-w-3xl">
                  {profiles.map((p) => (
                    <button key={p.id} className="btn-ghost btn-sm" disabled={locked} onClick={() => openEmbedded(p)}>
                      <Play size={13} className="text-brand" /> {p.name}
                    </button>
                  ))}
                  <button
                    className="btn-primary btn-sm"
                    disabled={locked}
                    onClick={() => {
                      setEditing(null)
                      setFormOpen(true)
                    }}
                  >
                    <Plus size={13} /> Tạo Profile
                  </button>
                </div>
              </div>
            </div>
          }
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-8 pb-6 space-y-5">
          {/* Thanh công cụ hàng loạt */}
          <div className="card p-4 flex items-center gap-3 flex-wrap">
            <button
              className="btn-ghost btn-sm"
              onClick={() => setSelected(allSelected ? new Set() : new Set(profiles.map((p) => p.id)))}
              disabled={!profiles.length}
            >
              {allSelected ? <CheckSquare size={14} className="text-brand" /> : <Square size={14} />}
              {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
            </button>
            <span className="text-xs text-ink-muted">Đã chọn {selected.size}</span>
            <div className="h-6 w-px bg-line mx-1" />
            <label className="text-xs text-ink-muted flex items-center gap-2">
              Delay
              <input
                type="number"
                min={0}
                max={60}
                className="input w-16 py-1.5 text-center"
                value={delaySec}
                onChange={(e) => setDelaySec(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
              />
              giây
            </label>
            <button className="btn-primary btn-sm" onClick={openBatch} disabled={locked || !selected.size || !!progress}>
              {locked ? <Lock size={14} /> : <Rocket size={14} />} Mở hàng loạt trong tool
            </button>
            {(flowCount > 0 || runningCount > 0) && (
              <button
                className="btn-danger btn-sm"
                onClick={() => {
                  closeAllFlows()
                  if (runningCount) void window.api.chrome.closeAll()
                }}
              >
                <Power size={14} /> Đóng tất cả
              </button>
            )}
            <div className="ml-auto flex gap-2">
              <button className="btn-ghost btn-sm" onClick={() => setBulkOpen(true)} disabled={locked}>
                <Users size={14} /> Tạo nhanh nhiều
              </button>
              <button
                className="btn-primary btn-sm"
                disabled={locked}
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                <Plus size={14} /> Tạo Profile
              </button>
            </div>
          </div>

          {locked && (
            <div className="rounded-2xl border border-danger/40 bg-danger/10 px-5 py-4 flex items-center gap-4">
              <p className="text-sm text-ink-body flex-1">Gói cước đã hết hạn — Google Flow đang bị khóa.</p>
              <button className="btn-primary" onClick={showRenew}>
                Gia hạn ngay
              </button>
            </div>
          )}

          {profiles.length === 0 ? (
            <div className="mt-10 flex flex-col items-center text-center">
              <div className="w-20 h-20 rounded-3xl bg-brand/10 border border-brand/30 grid place-items-center">
                <Chrome size={36} className="text-brand" />
              </div>
              <h3 className="mt-5 text-lg font-bold text-ink">Chưa có profile nào</h3>
              <p className="mt-1 text-sm text-ink-muted max-w-md">
                Mỗi profile có phiên đăng nhập Google riêng để chạy nhiều tài khoản Google Flow song song ngay trong tool.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
              <AnimatePresence>
                {profiles.map((p) => {
                  const inTool = !!flows[p.id]
                  const extOpen = !!running[p.id]
                  const isSel = selected.has(p.id)
                  return (
                    <motion.div
                      key={p.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className={cx('card p-4 transition-colors', isSel ? 'border-brand/70 bg-brand/[0.04]' : 'hover:border-brand/30')}
                    >
                      <div className="flex items-start gap-3">
                        <button onClick={() => toggle(p.id)} className="mt-0.5 text-ink-muted hover:text-brand">
                          {isSel ? <CheckSquare size={18} className="text-brand" /> : <Square size={18} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h3 className="font-bold text-ink truncate">{p.name}</h3>
                            <span className={cx('chip shrink-0', inTool ? 'bg-ok/15 text-ok' : extOpen ? 'bg-sky-500/15 text-sky-400' : 'bg-base-soft text-ink-muted')}>
                              <span
                                className={cx(
                                  'w-1.5 h-1.5 rounded-full',
                                  inTool ? 'bg-ok animate-pulse' : extOpen ? 'bg-sky-400 animate-pulse' : 'bg-ink-muted',
                                )}
                              />
                              {inTool ? 'Đang mở trong tool' : extOpen ? 'Đang mở Chrome ngoài' : 'Đã đóng'}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted truncate">
                            <Mail size={12} /> {p.email || 'Chưa ghi chú email'}
                          </div>
                          {isAdmin && (
                            <div className="mt-0.5 text-[11px] text-ink-muted/70 font-mono truncate" title={p.url}>
                              {p.url}
                            </div>
                          )}
                          <div className="mt-0.5 text-[11px] text-ink-muted/70">Mở lần cuối: {formatDateTime(p.lastOpenedAt)}</div>
                        </div>
                      </div>
                      <div className="mt-4 flex gap-2">
                        <button className="btn-primary btn-sm flex-1" onClick={() => openEmbedded(p)} disabled={locked}>
                          {locked ? <Lock size={14} /> : inTool ? <Eye size={14} /> : <Play size={14} />}
                          {inTool ? 'Xem trong tool' : 'Mở trong tool'}
                        </button>
                        {inTool && (
                          <button className="btn-danger btn-sm" onClick={() => closeFlow(p.id)} title="Đóng khung Flow">
                            <Power size={14} />
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            className="btn-ghost btn-sm"
                            title={chromePath ? 'Mở bằng cửa sổ Chrome riêng (tuỳ chọn)' : 'Chưa tìm thấy Chrome trên máy'}
                            onClick={() => openOne(p)}
                            disabled={locked || !chromePath}
                          >
                            <Chrome size={14} />
                          </button>
                        )}
                        <button
                          className="btn-ghost btn-sm"
                          title="Sửa / Đổi tên"
                          onClick={() => {
                            setEditing(p)
                            setFormOpen(true)
                          }}
                        >
                          <Pencil size={14} />
                        </button>
                        <button className="btn-ghost btn-sm hover:!text-danger hover:!border-danger/50" title="Xóa" onClick={() => remove(p)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          )}

          {/* Chrome ngoài: tuỳ chọn phụ (chỉ Admin) */}
          {isAdmin && (
            <div className="card p-4 flex items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-base border border-line grid place-items-center">
                <Chrome size={18} className="text-ink-muted" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-ink-muted">
                  Tuỳ chọn: mở profile bằng cửa sổ Chrome riêng (nút <Chrome size={11} className="inline -mt-0.5" /> trên mỗi profile).
                  Phiên đăng nhập của Chrome ngoài tách biệt với phiên trong tool.
                </div>
                <div className={cx('font-mono text-[11px] truncate', chromePath ? 'text-ink-body' : 'text-ink-muted')}>
                  {chromePath ?? 'Chưa tìm thấy chrome.exe'}
                </div>
              </div>
              <button className="btn-ghost btn-sm" onClick={detect}>
                <ScanSearch size={14} /> Tự dò
              </button>
              <button className="btn-ghost btn-sm" onClick={pickChrome}>
                <FolderOpen size={14} /> Chọn thủ công
              </button>
            </div>
          )}
        </div>
      )}

      <ProfileFormModal
        open={formOpen}
        profile={editing}
        defaultUrl={settings.defaultFlowUrl}
        nextIndex={profiles.length + 1}
        showUrl={isAdmin}
        onClose={() => setFormOpen(false)}
        onSaved={setProfiles}
      />

      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Tạo nhanh nhiều Profile"
        width="max-w-md"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setBulkOpen(false)}>
              Hủy
            </button>
            <button
              className="btn-primary"
              onClick={async () => {
                const r = await window.api.chrome.createMany(bulkPrefix, bulkCount)
                if (!r.ok) return toast('error', r.error)
                setProfiles(r.data)
                setBulkOpen(false)
                toast('success', `Đã tạo ${bulkCount} profile.`)
              }}
            >
              <Plus size={16} /> Tạo {bulkCount} profile
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label">Tiền tố tên</label>
            <input className="input" value={bulkPrefix} onChange={(e) => setBulkPrefix(e.target.value)} />
          </div>
          <div>
            <label className="label">Số lượng (1 – 100)</label>
            <input
              type="number"
              className="input"
              min={1}
              max={100}
              value={bulkCount}
              onChange={(e) => setBulkCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
            />
          </div>
          <p className="text-xs text-ink-muted">
            Tên sẽ được đánh số tự động, VD: {bulkPrefix} {String(profiles.length + 1).padStart(2, '0')}. URL mặc định là Google Flow.
          </p>
        </div>
      </Modal>
    </>
  )
}
