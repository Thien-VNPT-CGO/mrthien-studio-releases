import { motion } from 'framer-motion'
import { Lock, MonitorPlay, Pencil, Play, Power, Trash2 } from 'lucide-react'
import type { ToolItem } from '../../shared/types'
import { cx, formatDateTime } from '../lib/format'

interface Props {
  tool: ToolItem
  running: boolean
  locked: boolean
  canManage: boolean
  busy: boolean
  /** Tool đang được nhúng trong Studio */
  embedded?: boolean
  onAttach?: () => void
  onLaunch: () => void
  onStop: () => void
  onEdit: () => void
  onDelete: () => void
}

export const categoryColor: Record<string, string> = {
  'AI Video': 'bg-brand/15 text-brand',
  'AI Ảnh': 'bg-sky-500/15 text-sky-400',
  Automation: 'bg-emerald-500/15 text-emerald-400',
  Khác: 'bg-zinc-500/20 text-zinc-300',
}

export default function ToolCard({ tool, running, locked, canManage, busy, embedded, onAttach, onLaunch, onStop, onEdit, onDelete }: Props) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      whileHover={{ y: -3 }}
      className={cx(
        'card group p-5 flex flex-col transition-colors',
        running ? 'border-brand/60 shadow-glow' : 'hover:border-brand/40',
      )}
    >
      <div className="flex items-start gap-4">
        <div className="w-14 h-14 shrink-0 rounded-2xl bg-base border border-line grid place-items-center overflow-hidden">
          {tool.icon ? (
            <img src={tool.icon} alt="" className="w-10 h-10 object-contain" />
          ) : (
            <span className="text-xl font-black text-brand">{tool.name.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-ink truncate" title={tool.name}>
            {tool.name}
          </h3>
          <div className="mt-1 flex items-center gap-2">
            <span className={cx('chip', categoryColor[tool.category])}>{tool.category}</span>
            <span className={cx('chip', running ? 'bg-ok/15 text-ok' : 'bg-base-soft text-ink-muted')}>
              <span className={cx('w-1.5 h-1.5 rounded-full', running ? 'bg-ok animate-pulse' : 'bg-ink-muted')} />
              {running ? 'Đang chạy' : 'Sẵn sàng'}
            </span>
          </div>
        </div>
        {canManage && (
          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition">
            <button onClick={onEdit} className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-base-soft" title="Sửa">
              <Pencil size={15} />
            </button>
            <button onClick={onDelete} className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10" title="Xóa">
              <Trash2 size={15} />
            </button>
          </div>
        )}
      </div>

      <p className="mt-3 text-sm text-ink-muted line-clamp-2 min-h-[40px]">{tool.description || 'Chưa có mô tả.'}</p>

      <div className="mt-3 text-[11px] text-ink-muted/80 truncate font-mono" title={tool.exePath}>
        {tool.exePath}
      </div>
      <div className="mt-1 text-[11px] text-ink-muted/80">
        Đã chạy {tool.runCount} lần · Lần cuối: {formatDateTime(tool.lastRunAt)}
      </div>

      <div className="mt-4 flex gap-2">
        {running ? (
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
        ) : (
          <button className="btn-primary flex-1" onClick={onLaunch} disabled={busy || locked}>
            {locked ? <Lock size={16} /> : <Play size={16} />} {locked ? 'Đã khóa' : 'Khởi chạy'}
          </button>
        )}
      </div>
    </motion.div>
  )
}
