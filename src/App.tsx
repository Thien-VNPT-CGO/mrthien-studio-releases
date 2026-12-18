import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AppSettings, SessionInfo } from '../shared/types'
import Modal from './components/Modal'
import Sidebar from './components/Sidebar'
import Titlebar from './components/Titlebar'
import { MandatoryUpdateOverlay, UpdateBanner, useUpdateStatus } from './components/UpdateNotice'
import EmbeddedToolView from './components/EmbeddedToolView'
import { useEmbeddedTool } from './lib/embed'
import { AppCtx, type AppState, type PageId } from './lib/store'
import AdminPanel from './pages/AdminPanel'
import ChromeFlow from './pages/ChromeFlow'
import LoginActivation from './pages/LoginActivation'
import Pricing, { PricingContent } from './pages/Pricing'
import ToolHub from './pages/ToolHub'

export default function App() {
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [page, setPage] = useState<PageId>('tools')
  const [renewOpen, setRenewOpen] = useState(false)
  const [flowFocus, setFlowFocus] = useState(false)
  const [embedded, setEmbedded] = useEmbeddedTool()
  const update = useUpdateStatus()

  const reloadSettings = useCallback(async () => {
    const r = await window.api.app.settings()
    if (r.ok) setSettings(r.data)
  }, [])

  useEffect(() => {
    void (async () => {
      const [s] = await Promise.all([window.api.auth.session(), reloadSettings()])
      if (s.ok) setSession(s.data)
    })()
    return window.api.auth.onChanged(setSession)
  }, [reloadSettings])

  // Hết hạn: tự động hiện bảng giá
  useEffect(() => {
    if (session?.loggedIn && session.expired) setRenewOpen(true)
  }, [session?.loggedIn, session?.expired])

  // Admin bị hạ quyền thì rời trang Admin
  useEffect(() => {
    if (page === 'admin' && session?.role !== 'admin') setPage('tools')
  }, [page, session?.role])

  // Rời trang Google Flow hoặc đăng xuất thì tắt chế độ chỉ hiển thị khung Flow
  useEffect(() => {
    if (page !== 'chrome' || !session?.loggedIn) setFlowFocus(false)
  }, [page, session?.loggedIn])

  // Trạng thái tool đang nhúng trong Studio (nhận cập nhật từ main process)
  useEffect(() => {
    const offState = window.api.embed.onState((s) =>
      setEmbedded((cur) => (cur && cur.id === s.id ? s : cur)),
    )
    const offClosed = window.api.embed.onClosed((id) =>
      setEmbedded((cur) => (cur && cur.id === id ? null : cur)),
    )
    void window.api.embed.list().then((r) => {
      if (r.ok && r.data.length) setEmbedded((cur) => cur ?? r.data[0])
    })
    return () => {
      offState()
      offClosed()
    }
  }, [setEmbedded])

  const stopEmbedded = useCallback(async () => {
    const id = embedded?.id
    if (!id) return
    setEmbedded(null)
    await window.api.embed.stop(id)
  }, [embedded?.id, setEmbedded])

  const detachEmbedded = useCallback(async () => {
    const id = embedded?.id
    if (!id) return
    setEmbedded(null)
    await window.api.embed.detach(id)
  }, [embedded?.id, setEmbedded])

  const ctx = useMemo<AppState | null>(
    () =>
      session && settings
        ? {
            session,
            settings,
            setSession,
            reloadSettings,
            go: setPage,
            showRenew: () => setRenewOpen(true),
            flowFocus,
            setFlowFocus,
          }
        : null,
    [session, settings, reloadSettings, flowFocus],
  )

  if (!ctx) {
    return (
      <div className="h-full flex flex-col">
        <Titlebar />
        <div className="flex-1 grid place-items-center">
          <div className="flex flex-col items-center gap-3 text-ink-muted">
            <Loader2 className="animate-spin text-brand" size={32} />
            <span className="text-sm">Đang kiểm tra thiết bị & bản quyền...</span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <AppCtx.Provider value={ctx}>
      <div className="h-full flex flex-col">
        <Titlebar onExitFocus={flowFocus ? () => setFlowFocus(false) : undefined} />
        <UpdateBanner st={update} />
        {!ctx.session.loggedIn ? (
          <LoginActivation session={ctx.session} settings={ctx.settings} onLoggedIn={setSession} />
        ) : (
          <div className="flex-1 flex min-h-0">
            {!flowFocus && <Sidebar page={page} />}
            <main className="flex-1 flex flex-col min-w-0 relative">
              {ctx.session.warning && !flowFocus && (
                <div className="bg-danger/15 border-b border-danger/40 px-8 py-2 text-sm text-danger flex items-center gap-2">
                  <AlertTriangle size={16} /> {ctx.session.warning}
                </div>
              )}
              <AnimatePresence mode="wait">
                <motion.div
                  key={page}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18 }}
                  className="flex-1 flex flex-col min-h-0"
                >
                  {page === 'tools' && <ToolHub />}
                  {page === 'chrome' && <ChromeFlow />}
                  {page === 'pricing' && <Pricing />}
                  {page === 'admin' && ctx.session.role === 'admin' && <AdminPanel />}
                </motion.div>
              </AnimatePresence>
              {embedded && page === 'tools' && (
                <div className="absolute inset-0 z-20 bg-base flex flex-col min-h-0">
                  <EmbeddedToolView
                    state={embedded}
                    onStop={() => void stopEmbedded()}
                    onDetach={() => void detachEmbedded()}
                    onClose={() => setEmbedded(null)}
                  />
                </div>
              )}
            </main>
          </div>
        )}
      </div>

      <MandatoryUpdateOverlay st={update} zalo={ctx.settings.zaloPhone} />

      <Modal
        open={renewOpen && ctx.session.loggedIn && !update?.mandatory}
        onClose={() => setRenewOpen(false)}
        title={ctx.session.expired ? 'Gói cước đã hết hạn — Vui lòng gia hạn' : 'Nâng cấp / Gia hạn gói cước'}
        icon={<AlertTriangle size={20} className={ctx.session.expired ? 'text-danger' : 'text-brand'} />}
        width="max-w-[1180px]"
      >
        <PricingContent onRenewed={() => setRenewOpen(false)} />
      </Modal>
    </AppCtx.Provider>
  )
}
