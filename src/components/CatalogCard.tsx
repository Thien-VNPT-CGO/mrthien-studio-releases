import { motion } from 'framer-motion'
import { CloudDownload, Crown, KeyRound, Loader2, Lock, MonitorPlay, Play, Power, RefreshCw } from 'lucide-react'
import type { CatalogToolState } from '../../shared/types'
import { cx } from '../lib/format'
import { formatSize } from './CatalogAdmin'
import { categoryColor } from './ToolCard'

interface Props {
  tool: CatalogToolState
  expired: boolean
  busy: boolean
  /** Tool đang được nhúng trong Studio */
  embedded?: boolean
  onAttach?: () => void
  onLaunch: () => void
  onStop: () => void
  onUpgrade: () => void
  onShowKey: () => void
}

export default function CatalogCard({ tool, expired, busy, embedded, onAttach, onLaunch, onStop, onUpgrade, onShowKey }: Props) {
  const planLocked = tool.status === 'locked'
  const downloading = tool.status === 'downloading'
  const badge = tool.running
    ? { text: 'Đang chạy', cls: 'bg-ok/15 text-ok', dot: 'bg-ok animate-pulse' }
    : planLocked
      ? { text: `Cần ${tool.minPlanName ?? 'gói cao hơn'}`, cls: 'bg-brand/15 text-brand', dot: 'bg-brand' }
      : tool.status === 'installed'
        ? { text: 'Sẵn sàng', cls: 'bg-base-soft text-ink-muted', dot: 'bg-ink-muted' }
        : tool.status === 'outdated'
          ? { text: 'Có bản mới', cls: 'bg-sky-500/15 text-sky-400', dot: 'bg-sky-400' }
          : downloading
            ? { text: `Đang tải ${tool.progress}%`, cls: 'bg-sky-500/15 text-sky-400', dot: 'bg-sky-400 animate-pulse' }
            : { text: 'Chưa tải', cls: 'bg-base-soft text-ink-muted', dot: 'bg-ink-muted' }

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      whileHover={{ y: -3 }}
      className={cx(
        'card p-5 flex flex-col transition-colors relative overflow-hidden',
        tool.running ? 'border-brand/60' : 'hover:border-brand/40',
        planLocked && 'opacity-80',
      )}
    >
      <div className="flex items-start gap-4">
        <div className="w-14 h-14 shrink-0 rounded-2xl bg-base border border-line grid place-items-center overflow-hidden relative">
          {tool.icon ? (
            <img src={tool.icon} alt="" className={cx('w-10 h-10 object-contain', planLocked && 'grayscale')} />
          ) : (
            <span className="text-xl font-black text-brand">{tool.name.slice(0, 1).toUpperCase()}</span>
          )}
          {planLocked && (
            <div className="absolute inset-0 bg-black/40 grid place-items-center">
              <Lock size={18} className="text-white" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-ink truncate" title={tool.name}>
            {tool.name}
          </h3>
          <div className="mt-1 flex items-center gap-2 flex-wrap">
            <span className={cx('chip', categoryColor[tool.category] ?? categoryColor['Khác'])}>{tool.category}</span>
            <span className={cx('chip', badge.cls)}>
              <span className={cx('w-1.5 h-1.5 rounded-full', badge.dot)} />
              {badge.text}
            </span>
          </div>
        </div>
      </div>

      <p className="mt-3 text-sm text-ink-muted line-clamp-2 min-h-[40px]">{tool.description || 'Chưa có mô tả.'}</p>

      <div className="mt-3 text-[11px] text-ink-muted/80">
        Bản {tool.version} · {formatSize(tool.fileSize)}
        {tool.installedVersion !== null && tool.status === 'outdated' && ` · máy đang có bản ${tool.installedVersion}`}
      </div>

      {downloading && (
        <div className="mt-2 h-1.5 rounded-full bg-base overflow-hidden">
          <div className="h-full bg-brand transition-all" style={{ width: `${tool.progress}%` }} />
        </div>
      )}

      <div className="mt-4 flex gap-2">
        {tool.running ? (
          <>
            {!embedded && onAttach && (
              <button
                className="btn-ghost flex-1 border-brand/40 text-brand"
                onClick={onAttach}
                disabled={busy}
                title="Đưa cửa sổ tool đang chạy vào Studio"
              >
                <MonitorPlay size={16} /> Vào Studio
              </button>
            )}
            <button
              className={cx('btn-danger', embedded || !onAttach ? 'flex-1' : 'shrink-0')}
              onClick={onStop}
              disabled={busy}
            >
              <Power size={16} /> {embedded || !onAttach ? 'Tắt tiến trình' : 'Tắt'}
            </button>
          </>
        ) : planLocked ? (
          <button className="btn-ghost flex-1 border-brand/40 text-brand" onClick={onUpgrade}>
            <Crown size={16} /> Nâng cấp để dùng
          </button>
        ) : (
          <button className="btn-primary flex-1" onClick={onLaunch} disabled={busy || downloading || expired}>
            {expired ? (
              <Lock size={16} />
            ) : busy || downloading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : tool.status === 'not_installed' ? (
              <CloudDownload size={16} />
            ) : tool.status === 'outdated' ? (
              <RefreshCw size={16} />
            ) : (
              <Play size={16} />
            )}
            {expired
              ? 'Đã khóa'
              : downloading
                ? 'Đang tải...'
                : tool.status === 'not_installed'
                  ? 'Tải & chạy'
                  : tool.status === 'outdated'
                    ? 'Cập nhật & chạy'
                    : 'Khởi chạy'}
          </button>
        )}
        {tool.useKeys && !planLocked && !expired && (
          <button className="btn-ghost shrink-0" onClick={onShowKey} disabled={busy} title="Xem key tool của bạn">
            <KeyRound size={16} /> Xem key
          </button>
        )}
      </div>
    </motion.div>
  )
}
