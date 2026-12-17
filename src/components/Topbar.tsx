import { CalendarClock, Crown, Infinity as InfinityIcon, Zap } from 'lucide-react'
import { cx, formatDate } from '../lib/format'
import { useApp } from '../lib/store'

function Bar({ value, danger }: { value: number; danger?: boolean }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-line overflow-hidden">
      <div
        className={cx('h-full rounded-full transition-all duration-700', danger ? 'bg-danger' : 'bg-gradient-to-r from-brand to-brand-hover')}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

export default function Topbar({ title, subtitle }: { title: string; subtitle?: string }) {
  const { session, go } = useApp()
  const unlimitedTime = session.expiresAt === null
  const unlimitedUse = session.dailyLimit === null
  const timePct = unlimitedTime ? 100 : session.totalDays ? ((session.daysLeft ?? 0) / session.totalDays) * 100 : 0
  const usePct = unlimitedUse ? 100 : ((session.remainingToday ?? 0) / (session.dailyLimit || 1)) * 100

  return (
    <header className="h-[76px] shrink-0 border-b border-line flex items-center gap-6 px-8 bg-base/80 backdrop-blur">
      <div className="min-w-0">
        <h1 className="text-xl font-extrabold text-ink truncate">{title}</h1>
        {subtitle && <p className="text-xs text-ink-muted truncate">{subtitle}</p>}
      </div>

      <div className="ml-auto flex items-center gap-3">
        <button
          onClick={() => go('pricing')}
          className="flex items-center gap-2 rounded-xl border border-brand/40 bg-brand/10 px-3 py-2"
          title="Xem gói cước"
        >
          <Crown size={16} className="text-brand" />
          <div className="text-left leading-tight">
            <div className="text-[10px] uppercase tracking-wider text-ink-muted">Gói hiện tại</div>
            <div className="text-sm font-bold text-ink">{session.planName ?? '—'}</div>
          </div>
        </button>

        <div className="w-[200px] rounded-xl border border-line bg-base-card px-3 py-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1 text-ink-muted whitespace-nowrap">
              <CalendarClock size={12} /> Thời hạn
            </span>
            <span className={cx('font-bold', session.expired ? 'text-danger' : 'text-ink')}>
              {unlimitedTime ? 'Vĩnh viễn' : session.expired ? 'Đã hết hạn' : `Còn ${session.daysLeft} ngày`}
            </span>
          </div>
          <div className="mt-1.5">
            <Bar value={timePct} danger={session.expired || (!unlimitedTime && (session.daysLeft ?? 0) <= 3)} />
          </div>
          {!unlimitedTime && <div className="mt-1 text-[10px] text-ink-muted">Hết hạn: {formatDate(session.expiresAt)}</div>}
        </div>

        <div className="w-[200px] rounded-xl border border-line bg-base-card px-3 py-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1 text-ink-muted whitespace-nowrap">
              <Zap size={12} /> Lượt hôm nay
            </span>
            <span className="font-bold text-ink flex items-center gap-1 whitespace-nowrap">
              {unlimitedUse ? (
                <>
                  <InfinityIcon size={14} className="text-brand" /> Vô hạn
                </>
              ) : (
                `${session.remainingToday}/${session.dailyLimit}`
              )}
            </span>
          </div>
          <div className="mt-1.5">
            <Bar value={usePct} danger={!unlimitedUse && (session.remainingToday ?? 0) <= 2} />
          </div>
          <div className="mt-1 text-[10px] text-ink-muted">Đã dùng {session.usedToday} lượt · reset lúc 00:00</div>
        </div>
      </div>
    </header>
  )
}
