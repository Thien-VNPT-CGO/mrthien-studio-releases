import { motion } from 'framer-motion'
import { Boxes, Chrome, Copy, Crown, LogOut, ShieldCheck, Tags } from 'lucide-react'
import logo from '../assets/logo.png'
import { cx } from '../lib/format'
import { useApp, type PageId } from '../lib/store'
import { useConfirm } from './ConfirmDialog'
import { useToast } from './Toast'
import { SidebarUpdate } from './UpdateNotice'

interface Props {
  page: PageId
}

export default function Sidebar({ page }: Props) {
  const { session, go, setSession } = useApp()
  const toast = useToast()
  const confirm = useConfirm()
  const items: { id: PageId; label: string; icon: typeof Boxes; admin?: boolean }[] = [
    { id: 'tools', label: 'Kho Tool AI', icon: Boxes },
    { id: 'chrome', label: 'Google Flow', icon: Chrome },
    { id: 'pricing', label: 'Gói cước & Gia hạn', icon: Tags },
    { id: 'admin', label: 'Admin Dashboard', icon: ShieldCheck, admin: true },
  ]
  return (
    <aside className="w-[248px] shrink-0 bg-base-card border-r border-line flex flex-col">
      <div className="px-5 pt-6 pb-5 flex items-center gap-3">
        <img src={logo} alt="Mr.Thiên" className="w-12 h-12 rounded-full ring-2 ring-brand/50 shadow-glow object-cover" />
        <div className="leading-tight">
          <div className="text-[15px] font-extrabold text-ink">Mr.Thiên</div>
          <div className="text-[11px] font-semibold text-brand tracking-wide">STUDIO ĐA NGÀNH AI</div>
        </div>
      </div>

      <nav className="px-3 flex-1 space-y-1">
        <div className="px-3 pb-2 pt-1 text-[10px] font-bold uppercase tracking-[0.18em] text-ink-muted/70">Menu</div>
        {items
          .filter((i) => !i.admin || session.role === 'admin')
          .map((i) => {
            const active = page === i.id
            return (
              <button
                key={i.id}
                onClick={() => go(i.id)}
                className={cx(
                  'relative w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  active ? 'text-ink' : 'text-ink-muted hover:text-ink hover:bg-base-soft',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active"
                    className="absolute inset-0 rounded-xl bg-brand/12 border border-brand/40"
                    style={{ backgroundColor: '#FF6B001f' }}
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                )}
                <i.icon size={18} className={cx('relative', active && 'text-brand')} />
                <span className="relative">{i.label}</span>
                {i.admin && <Crown size={13} className="relative ml-auto text-brand" />}
              </button>
            )
          })}
      </nav>

      <div className="p-3 border-t border-line space-y-2">
        <button
          onClick={async () => {
            await window.api.app.copy(session.hwid)
            toast('success', 'Đã copy mã máy (HWID).')
          }}
          className="w-full text-left rounded-xl px-3 py-2 hover:bg-base-soft group"
          title="Bấm để copy"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-ink-muted">
            Mã máy (HWID) <Copy size={11} className="opacity-0 group-hover:opacity-100" />
          </div>
          <div className="font-mono text-[11px] text-ink-body truncate">{session.hwid}</div>
        </button>
        <div className="px-3 flex items-center gap-2 text-[11px] text-ink-muted" title={session.lastSyncAt ? `Đồng bộ lần cuối: ${new Date(session.lastSyncAt).toLocaleString('vi-VN')}` : ''}>
          <span className={cx('w-1.5 h-1.5 rounded-full', session.licenseMode === 'online' ? (session.warning ? 'bg-brand' : 'bg-ok') : 'bg-ink-muted')} />
          Bản quyền: {session.licenseMode === 'online' ? (session.warning ? 'Online (mất kết nối)' : 'Online') : 'Offline'}
        </div>
        <SidebarUpdate onResult={(kind, msg) => toast(kind, msg)} />
        <button
          onClick={async () => {
            if (!(await confirm({ title: 'Đăng xuất', message: 'Bạn có chắc muốn đăng xuất khỏi ứng dụng?', confirmText: 'Đăng xuất' }))) return
            const r = await window.api.auth.logout()
            if (r.ok) setSession(r.data)
          }}
          className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-ink-muted hover:text-danger hover:bg-danger/10"
        >
          <LogOut size={16} /> Đăng xuất
        </button>
      </div>
    </aside>
  )
}
