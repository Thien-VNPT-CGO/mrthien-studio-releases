import { AnimatePresence } from 'framer-motion'
import { Boxes, Cloud, MonitorPlay, Plus, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { TOOL_CATEGORIES, type CatalogToolState, type ToolItem, type ToolKeyGrant } from '../../shared/types'
import CatalogCard from '../components/CatalogCard'
import ToolKeyGrantModal from '../components/ToolKeyGrantModal'
import { useConfirm } from '../components/ConfirmDialog'
import ToolCard from '../components/ToolCard'
import ToolFormModal from '../components/ToolFormModal'
import { useToast } from '../components/Toast'
import Topbar from '../components/Topbar'
import { cx } from '../lib/format'
import { useEmbeddedTool } from '../lib/embed'
import { useApp } from '../lib/store'

export default function ToolHub() {
  const { session, settings, setSession, showRenew } = useApp()
  const toast = useToast()
  const confirm = useConfirm()
  const [tools, setTools] = useState<ToolItem[]>([])
  const [running, setRunning] = useState<Record<string, number>>({})
  const [cat, setCat] = useState<string>('Tất cả')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<ToolItem | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<CatalogToolState[]>([])
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [grant, setGrant] = useState<ToolKeyGrant | null>(null)
  const [embedded, setEmbedded] = useEmbeddedTool()
  const [embed, setEmbed] = useState(() => {
    try {
      return localStorage.getItem('mrthien.embedTools') !== '0'
    } catch {
      return true
    }
  })

  const canManage = session.role === 'admin' || settings.allowUserAddTools
  const locked = session.expired

  const load = useCallback(async () => {
    const r = await window.api.tools.list()
    if (r.ok) {
      setTools(r.data.tools)
      setRunning(r.data.running)
    }
  }, [])

  const loadCatalog = useCallback(async () => {
    setSyncing(true)
    const r = await window.api.catalog.list()
    setSyncing(false)
    if (r.ok) {
      setCatalog(r.data)
      setCatalogError(null)
    } else setCatalogError(r.error)
  }, [])

  useEffect(() => {
    void loadCatalog()
    const timer = window.setInterval(() => void loadCatalog(), 5 * 60 * 1000)
    const off = window.api.catalog.onProgress((p) =>
      setCatalog((list) =>
        list.map((t) =>
          t.id !== p.id
            ? t
            : p.phase === 'download'
              ? { ...t, status: 'downloading', progress: p.percent }
              : p.phase === 'done'
                ? { ...t, status: 'installed', installedVersion: t.version, progress: 100 }
                : p.phase === 'error'
                  ? { ...t, status: t.installedVersion !== null ? 'outdated' : 'not_installed', progress: 0 }
                  : t,
        ),
      ),
    )
    const offRun = window.api.tools.onStatus(({ id, pid }) => {
      if (!id.startsWith('cat:')) return
      const cid = id.slice(4)
      setCatalog((list) => list.map((t) => (t.id === cid ? { ...t, running: !!pid } : t)))
    })
    return () => {
      window.clearInterval(timer)
      off()
      offRun()
    }
  }, [loadCatalog])

  useEffect(() => {
    void load()
    return window.api.tools.onStatus(({ id, pid }) =>
      setRunning((m) => {
        const n = { ...m }
        if (pid) n[id] = pid
        else delete n[id]
        return n
      }),
    )
  }, [load])

  const filteredCatalog = useMemo(
    () =>
      catalog.filter(
        (t) =>
          (cat === 'Tất cả' || t.category === cat) &&
          (!q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [catalog, cat, q],
  )

  const syncEmbedded = useCallback(
    async (id: string) => {
      const r = await window.api.embed.list()
      if (!r.ok) return
      const s = r.data.find((x) => x.id === id)
      if (s) setEmbedded((cur) => (cur && cur.id === id ? s : cur))
    },
    [setEmbedded],
  )

  /** Đưa cửa sổ của tool đang chạy (kể cả từ lần mở Studio trước) vào Studio */
  const attach = async (id: string, name: string) => {
    const r = await window.api.embed.attach(id)
    if (!r.ok) {
      toast('error', r.error)
      return
    }
    setEmbedded(r.data)
    void syncEmbedded(id)
    toast('info', `Đang đưa "${name}" vào Studio...`)
  }

  const launchCatalog = async (t: CatalogToolState) => {
    if (embedded) {
      await window.api.embed.detach(embedded.id)
      setEmbedded(null)
    }
    setBusyId(t.id)
    const r = await window.api.catalog.launch(t.id, embed)
    setBusyId(null)
    if (r.ok) {
      if (r.data.embedId) {
        const id = r.data.embedId
        setEmbedded({ id, name: t.name, pid: r.data.pid, state: 'finding' })
        void syncEmbedded(id)
      }
      toast('success', `Đã khởi chạy "${t.name}" (−1 lượt).`)
      if (r.data.key) setGrant(r.data.key)
      const s = await window.api.auth.session()
      if (s.ok) setSession(s.data)
    } else {
      toast('error', r.error)
      if (r.code === 'EXPIRED' || r.code === 'LIMIT_REACHED' || r.code === 'FORBIDDEN') showRenew()
    }
    void loadCatalog()
  }

  const stopCatalog = async (t: CatalogToolState) => {
    setBusyId(t.id)
    await window.api.catalog.stop(t.id)
    setBusyId(null)
    toast('info', `Đã tắt "${t.name}".`)
  }

  const filtered = useMemo(
    () =>
      tools.filter(
        (t) =>
          (cat === 'Tất cả' || t.category === cat) &&
          (!q || `${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [tools, cat, q],
  )

  const launch = async (t: ToolItem) => {
    if (embedded) {
      await window.api.embed.detach(embedded.id)
      setEmbedded(null)
    }
    setBusyId(t.id)
    const r = await window.api.tools.launch(t.id, embed)
    setBusyId(null)
    if (r.ok) {
      if (r.data.embedId) {
        const id = r.data.embedId
        setEmbedded({ id, name: t.name, pid: r.data.pid, state: 'finding' })
        void syncEmbedded(id)
      }
      toast('success', `Đã khởi chạy "${t.name}" (−1 lượt).`)
      const s = await window.api.auth.session()
      if (s.ok) setSession(s.data)
      void load()
    } else {
      toast('error', r.error)
      if (r.code === 'EXPIRED' || r.code === 'LIMIT_REACHED') showRenew()
    }
  }

  const stop = async (t: ToolItem) => {
    setBusyId(t.id)
    await window.api.tools.stop(t.id)
    setBusyId(null)
    toast('info', `Đã tắt "${t.name}".`)
  }

  const remove = async (t: ToolItem) => {
    const okDel = await confirm({
      title: 'Xóa tool',
      message: (
        <>
          Xóa <b className="text-ink">{t.name}</b> khỏi Kho Tool? (File .exe gốc trên máy không bị xóa)
        </>
      ),
      confirmText: 'Xóa tool',
      danger: true,
    })
    if (!okDel) return
    const r = await window.api.tools.remove(t.id)
    if (r.ok) setTools(r.data)
    else toast('error', r.error)
  }

  const counts = useMemo(() => {
    const m: Record<string, number> = { 'Tất cả': tools.length + catalog.length }
    for (const t of [...tools, ...catalog]) m[t.category] = (m[t.category] ?? 0) + 1
    return m
  }, [tools, catalog])
  const runningCount = Object.keys(running).length
  const total = tools.length + catalog.length

  return (
    <>
      <Topbar title="Kho Tool AI" subtitle={`${total} tool · ${runningCount} đang chạy`} />
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex gap-1.5 p-1 rounded-xl bg-base-card border border-line">
            {['Tất cả', ...TOOL_CATEGORIES].map((c) => (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={cx(
                  'px-3.5 py-1.5 rounded-lg text-sm font-medium transition',
                  cat === c ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                {c} <span className="opacity-70 text-xs">{counts[c] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="relative ml-auto w-72">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input className="input pl-9" placeholder="Tìm tool..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {session.licenseMode === 'online' && (
            <button className="btn-ghost" onClick={() => void loadCatalog()} disabled={syncing} title="Đồng bộ kho tool từ server">
              <RefreshCw size={16} className={cx(syncing && 'animate-spin')} /> Đồng bộ
            </button>
          )}
          <button
            className={cx('btn-ghost', embed && 'border-brand/40 text-brand')}
            onClick={() => {
              const next = !embed
              setEmbed(next)
              try {
                localStorage.setItem('mrthien.embedTools', next ? '1' : '0')
              } catch {
                /* bỏ qua */
              }
            }}
            title="Chạy tool ngay trong cửa sổ Studio thay vì mở cửa sổ riêng"
          >
            <MonitorPlay size={16} /> {embed ? 'Chạy trong Studio' : 'Cửa sổ riêng'}
          </button>
          {canManage && (
            <button
              className="btn-primary"
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <Plus size={18} /> Thêm Tool
            </button>
          )}
        </div>

        {locked && (
          <div className="mt-5 rounded-2xl border border-danger/40 bg-danger/10 px-5 py-4 flex items-center gap-4">
            <p className="text-sm text-ink-body flex-1">
              Gói cước đã hết hạn — chức năng khởi chạy tool đang bị khóa. Vui lòng gia hạn để tiếp tục.
            </p>
            <button className="btn-primary" onClick={showRenew}>
              Gia hạn ngay
            </button>
          </div>
        )}

        {catalogError && (
          <div className="mt-5 rounded-xl border border-line bg-base-card px-4 py-3 text-xs text-ink-muted">
            Không tải được kho tool từ server: {catalogError}
          </div>
        )}

        {filteredCatalog.length > 0 && (
          <>
            <div className="mt-6 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
              <Cloud size={14} className="text-brand" /> Tool từ Mr.Thiên ({filteredCatalog.length})
            </div>
            <div className="mt-3 grid gap-5 grid-cols-[repeat(auto-fill,minmax(290px,1fr))]">
              <AnimatePresence>
                {filteredCatalog.map((t) => (
                  <CatalogCard
                    key={t.id}
                    tool={t}
                    expired={locked}
                    busy={busyId === t.id}
                    embedded={embedded?.id === `cat:${t.id}`}
                    onAttach={() => void attach(`cat:${t.id}`, t.name)}
                    onLaunch={() => launchCatalog(t)}
                    onStop={() => stopCatalog(t)}
                    onUpgrade={showRenew}
                    onShowKey={async () => {
                      setBusyId(t.id)
                      const r = await window.api.catalog.key(t.id)
                      setBusyId(null)
                      if (!r.ok) toast('error', r.error)
                      else if (r.data) setGrant(r.data)
                      else toast('info', 'Tool này không cần key.')
                    }}
                  />
                ))}
              </AnimatePresence>
            </div>
            {filtered.length > 0 && (
              <div className="mt-8 text-xs font-semibold uppercase tracking-wider text-ink-muted">Tool trên máy này ({filtered.length})</div>
            )}
          </>
        )}

        {filtered.length === 0 && filteredCatalog.length > 0 ? null : filtered.length === 0 ? (
          <div className="mt-16 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-3xl bg-brand/10 border border-brand/30 grid place-items-center">
              <Boxes size={36} className="text-brand" />
            </div>
            <h3 className="mt-5 text-lg font-bold text-ink">{tools.length ? 'Không có tool phù hợp' : 'Kho tool đang trống'}</h3>
            <p className="mt-1 text-sm text-ink-muted max-w-sm">
              {tools.length
                ? 'Thử đổi danh mục hoặc từ khóa tìm kiếm.'
                : canManage
                  ? 'Bấm "Thêm Tool" và chọn file .exe để tích hợp tool đầu tiên vào Studio.'
                  : 'Admin chưa thêm tool nào cho bạn.'}
            </p>
          </div>
        ) : (
          <div className={cx(filteredCatalog.length ? 'mt-3' : 'mt-6', 'grid gap-5 grid-cols-[repeat(auto-fill,minmax(290px,1fr))]')}>
            <AnimatePresence>
              {filtered.map((t) => (
                <ToolCard
                  key={t.id}
                  tool={t}
                  running={!!running[t.id]}
                  locked={locked}
                  canManage={canManage}
                  busy={busyId === t.id}
                  embedded={embedded?.id === t.id}
                  onAttach={() => void attach(t.id, t.name)}
                  onLaunch={() => launch(t)}
                  onStop={() => stop(t)}
                  onEdit={() => {
                    setEditing(t)
                    setFormOpen(true)
                  }}
                  onDelete={() => remove(t)}
                />
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
      <ToolKeyGrantModal grant={grant} onClose={() => setGrant(null)} />
      <ToolFormModal open={formOpen} tool={editing} onClose={() => setFormOpen(false)} onSaved={setTools} />
    </>
  )
}
