import { Copy, KeyRound, Loader2, Plus, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CatalogToolState, ToolKeyRecord } from '../../shared/types'
import { cx, formatDateTime } from '../lib/format'
import { useConfirm } from './ConfirmDialog'
import Modal from './Modal'
import { useToast } from './Toast'

/** Admin: quản lý kho key đã mua của 1 tool */
export default function ToolKeysModal({ tool, onClose, onChanged }: { tool: CatalogToolState | null; onClose: () => void; onChanged: () => void }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [keys, setKeys] = useState<ToolKeyRecord[] | null>(null)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<'all' | 'free' | 'used' | 'reclaim'>('all')

  const apply = useCallback(
    (r: Awaited<ReturnType<typeof window.api.admin.toolKeys>>) => {
      if (r.ok) {
        setKeys(r.data)
        onChanged()
      } else toast('error', r.error)
      return r.ok
    },
    [toast, onChanged],
  )

  useEffect(() => {
    if (!tool) return
    setKeys(null)
    void window.api.admin.toolKeys(tool.id).then((r) => (r.ok ? setKeys(r.data) : toast('error', r.error)))
  }, [tool, toast])

  const stats = useMemo(() => {
    const k = keys ?? []
    return {
      total: k.length,
      free: k.filter((x) => !x.assignedKey).length,
      used: k.filter((x) => x.assignedKey).length,
      reclaim: k.filter((x) => x.reclaimable).length,
    }
  }, [keys])

  const shown = (keys ?? []).filter((x) =>
    filter === 'free' ? !x.assignedKey : filter === 'used' ? !!x.assignedKey : filter === 'reclaim' ? x.reclaimable : true,
  )
  const lines = text.split(/\r?\n/).filter((x) => x.trim()).length

  return (
    <Modal open={!!tool} onClose={busy ? undefined : onClose} title={`Kho key: ${tool?.name ?? ''}`} icon={<KeyRound size={20} className="text-brand" />} width="max-w-4xl">
      <div className="space-y-5">
        <div className="grid grid-cols-4 gap-3">
          {(
            [
              ['all', 'Tổng key', stats.total, 'text-ink'],
              ['free', 'Còn trống', stats.free, stats.free ? 'text-ok' : 'text-danger'],
              ['used', 'Đã cấp', stats.used, 'text-brand'],
              ['reclaim', 'Khách hết hạn/khóa', stats.reclaim, stats.reclaim ? 'text-danger' : 'text-ink-muted'],
            ] as const
          ).map(([id, label, v, cls]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={cx('rounded-xl border px-4 py-3 text-left transition', filter === id ? 'border-brand bg-brand/10' : 'border-line bg-base hover:border-brand/40')}
            >
              <div className="text-[11px] text-ink-muted">{label}</div>
              <div className={cx('text-xl font-black', cls)}>{v}</div>
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-line bg-base p-4 space-y-3">
          <div className="text-sm font-semibold text-ink">Nhập key đã mua</div>
          <textarea
            className="input font-mono text-xs h-24 resize-y"
            placeholder={'Mỗi dòng 1 key, ví dụ:\nABCD-1234-EFGH\nIJKL-5678-MNOP'}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex gap-2">
            <input className="input flex-1 text-xs" placeholder="Ghi chú lô key (tuỳ chọn), VD: mua 17/12" value={note} onChange={(e) => setNote(e.target.value)} />
            <button
              className="btn-primary btn-sm"
              disabled={!lines || busy || !tool}
              onClick={async () => {
                setBusy(true)
                const before = keys?.length ?? 0
                const r = await window.api.admin.toolKeysAdd(tool!.id, text, note)
                setBusy(false)
                if (apply(r) && r.ok) {
                  toast('success', `Đã thêm ${r.data.length - before} key (bỏ qua key trùng).`)
                  setText('')
                }
              }}
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Thêm {lines || ''} key
            </button>
          </div>
          <p className="text-[11px] text-ink-muted">
            Mỗi mã kích hoạt Studio được tự cấp 1 key riêng ở lần chạy tool đầu tiên. Key đã cấp chỉ khách đó thấy. Khi thu hồi để cấp lại cho người
            khác, nhớ reset key đó bên nhà cung cấp tool nếu key bị khóa theo máy.
          </p>
        </div>

        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-ink">Danh sách key</div>
          {stats.reclaim > 0 && (
            <button
              className="btn-ghost btn-sm text-danger"
              onClick={async () => {
                if (!(await confirm({ title: 'Thu hồi key', message: `Thu hồi ${stats.reclaim} key của khách đã hết hạn / bị khóa về kho?`, confirmText: 'Thu hồi' })))
                  return
                const r = await window.api.admin.toolKeysReclaim(tool!.id)
                if (apply(r)) toast('success', 'Đã thu hồi key về kho.')
              }}
            >
              <RotateCcw size={14} /> Thu hồi key khách hết hạn ({stats.reclaim})
            </button>
          )}
        </div>

        {!keys ? (
          <div className="py-8 grid place-items-center">
            <Loader2 className="animate-spin text-brand" />
          </div>
        ) : shown.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-muted">Chưa có key nào.</div>
        ) : (
          <div className="max-h-80 overflow-y-auto rounded-xl border border-line">
            <table className="w-full text-xs">
              <thead className="bg-base text-[10px] uppercase tracking-wider text-ink-muted sticky top-0">
                <tr>
                  <th className="text-left px-3 py-2">Key tool</th>
                  <th className="text-left px-3 py-2">Cấp cho mã</th>
                  <th className="text-left px-3 py-2">Ngày cấp</th>
                  <th className="text-right px-3 py-2">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((k) => (
                  <tr key={k.id} className="border-t border-line">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-ink truncate max-w-[260px]" title={k.value}>
                          {k.value}
                        </span>
                        <button
                          className="p-1 rounded text-ink-muted hover:text-brand"
                          title="Copy"
                          onClick={() => {
                            void navigator.clipboard.writeText(k.value)
                            toast('success', 'Đã copy key.')
                          }}
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                      {k.note && <div className="text-[10px] text-ink-muted">{k.note}</div>}
                    </td>
                    <td className="px-3 py-2">
                      {k.assignedKey ? (
                        <>
                          <div className={cx('font-mono', k.reclaimable ? 'text-danger' : 'text-ink-body')}>{k.assignedKey}</div>
                          <div className="text-[10px] text-ink-muted">
                            {k.reclaimable ? 'Khách hết hạn / bị khóa' : k.customerNote || ''}
                          </div>
                        </>
                      ) : (
                        <span className="chip bg-ok/15 text-ok">Còn trống</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-ink-muted">{k.assignedAt ? formatDateTime(k.assignedAt) : '—'}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        {k.assignedKey && (
                          <button
                            title="Thu hồi về kho"
                            className="p-1.5 rounded-lg text-ink-muted hover:text-brand hover:bg-brand/10"
                            onClick={async () => {
                              if (!(await confirm({ title: 'Thu hồi key', message: `Thu hồi key khỏi mã ${k.assignedKey}? Khách đó sẽ được cấp key khác ở lần chạy sau.`, confirmText: 'Thu hồi' })))
                                return
                              apply(await window.api.admin.toolKeyAction(k.id, 'release'))
                            }}
                          >
                            <Undo2 size={14} />
                          </button>
                        )}
                        <button
                          title="Xóa key"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10"
                          onClick={async () => {
                            if (!(await confirm({ title: 'Xóa key', message: `Xóa hẳn key ${k.value} khỏi kho?`, confirmText: 'Xóa', danger: true }))) return
                            apply(await window.api.admin.toolKeyAction(k.id, 'delete'))
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  )
}
