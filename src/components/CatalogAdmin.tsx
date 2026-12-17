import {
  CloudUpload,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Github,
  ImagePlus,
  Info,
  KeyRound,
  Loader2,
  Package,
  Pencil,
  Plus,
  Save,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { TOOL_CATEGORIES, type CatalogProgress, type CatalogToolState, type PlanConfig, type PlanId } from '../../shared/types'
import { cx, formatDateTime } from '../lib/format'
import { useApp } from '../lib/store'
import { useConfirm } from './ConfirmDialog'
import Modal from './Modal'
import ToolKeysModal from './ToolKeysModal'
import { useToast } from './Toast'

const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new'

export const formatSize = (b: number) =>
  b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`

function Card({ title, icon: Icon, right, children }: { title: string; icon: typeof Info; right?: React.ReactNode; children: React.ReactNode }) {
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

export default function CatalogAdmin({ plans }: { plans: PlanConfig[] }) {
  const { session } = useApp()
  const toast = useToast()
  const confirm = useConfirm()
  const [tools, setTools] = useState<CatalogToolState[] | null>(null)
  const [gh, setGh] = useState<{ hasToken: boolean; repo: string | null } | null>(null)
  const [token, setToken] = useState('')
  const [editing, setEditing] = useState<CatalogToolState | 'new' | null>(null)
  const [keysOf, setKeysOf] = useState<CatalogToolState | null>(null)
  const online = session.licenseMode === 'online'

  const load = useCallback(async () => {
    const [t, g] = await Promise.all([window.api.admin.catalogList(), window.api.admin.githubStatus()])
    if (t.ok) setTools(t.data)
    else toast('error', t.error)
    if (g.ok) setGh(g.data)
  }, [toast])

  useEffect(() => {
    if (online) void load()
  }, [online, load])

  if (!online) {
    return (
      <div className="rounded-2xl border border-brand/30 bg-brand/[0.06] px-5 py-4 flex gap-3 text-sm text-ink-body">
        <Info size={18} className="text-brand shrink-0 mt-0.5" />
        Kho tool tập trung cần chế độ bản quyền <b className="text-ink">Online</b> (license-server.json). Ở chế độ offline, khách tự thêm
        tool trên máy của họ.
      </div>
    )
  }

  const planName = (id: PlanId | null) => (id ? plans.find((p) => p.id === id)?.name ?? id : 'Mọi gói')

  return (
    <div className="space-y-5">
      <Card
        title="Đăng tool lên GitHub"
        icon={Github}
        right={
          <button className="btn-ghost btn-sm" onClick={() => window.api.app.openExternal(TOKEN_URL)}>
            <ExternalLink size={14} /> Tạo token
          </button>
        }
      >
        <div className="grid grid-cols-[1fr_auto] gap-4 items-end">
          <div className="text-sm space-y-1">
            <div>
              Repo lưu file:{' '}
              {gh?.repo ? <b className="text-ink font-mono">{gh.repo}</b> : <span className="text-danger">chưa cấu hình (updateUrl)</span>}
            </div>
            <div className="text-xs text-ink-muted">
              File tool được đẩy vào release <span className="font-mono">tools</span> (dạng prerelease, không ảnh hưởng tự cập nhật). Token
              cần quyền <b>Contents: Read and write</b> trên repo này, chỉ lưu trên máy Admin (đã mã hóa).
            </div>
            <div className="text-xs">
              Trạng thái token:{' '}
              {gh?.hasToken ? <b className="text-ok">Đã lưu</b> : <b className="text-brand">Chưa có — cần để đăng tool</b>}
            </div>
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              className="input w-72 font-mono text-xs"
              placeholder="github_pat_..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <button
              className="btn-primary btn-sm"
              disabled={!token.trim()}
              onClick={async () => {
                const r = await window.api.admin.githubSetToken(token.trim())
                if (r.ok) {
                  setGh(r.data)
                  setToken('')
                  toast('success', 'Đã lưu token GitHub.')
                }
              }}
            >
              <KeyRound size={14} /> Lưu
            </button>
            {gh?.hasToken && (
              <button
                className="btn-ghost btn-sm"
                onClick={async () => {
                  const r = await window.api.admin.githubSetToken(null)
                  if (r.ok) setGh(r.data)
                }}
              >
                Xóa
              </button>
            )}
          </div>
        </div>
      </Card>

      <Card
        title={`Kho tool (${tools?.length ?? 0})`}
        icon={Package}
        right={
          <button className="btn-primary btn-sm" onClick={() => setEditing('new')}>
            <Plus size={14} /> Đăng tool mới
          </button>
        }
      >
        {!tools ? (
          <div className="py-10 grid place-items-center text-ink-muted">
            <Loader2 className="animate-spin text-brand" />
          </div>
        ) : tools.length === 0 ? (
          <div className="py-10 text-center text-sm text-ink-muted">
            Chưa có tool nào. Bấm <b className="text-ink">Đăng tool mới</b> để đưa tool tới mọi máy khách.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="bg-base text-[11px] uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="text-left px-4 py-3">Tool</th>
                  <th className="text-left px-3 py-3">Danh mục</th>
                  <th className="text-left px-3 py-3">Gói tối thiểu</th>
                  <th className="text-left px-3 py-3">File</th>
                  <th className="text-left px-3 py-3">Key</th>
                  <th className="text-left px-3 py-3">Trạng thái</th>
                  <th className="text-right px-4 py-3">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((t) => (
                  <tr key={t.id} className="border-t border-line hover:bg-base-soft/50">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-base border border-line grid place-items-center overflow-hidden shrink-0">
                          {t.icon ? <img src={t.icon} className="w-7 h-7" /> : <Package size={16} className="text-ink-muted" />}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-ink truncate">{t.name}</div>
                          <div className="text-[11px] text-ink-muted truncate max-w-[260px]">{t.description || '—'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-ink-body">{t.category}</td>
                    <td className="px-3 py-2.5 text-ink-body">{planName(t.minPlan)}</td>
                    <td className="px-3 py-2.5 text-[11px] text-ink-muted">
                      <div className="font-mono truncate max-w-[180px]" title={t.fileName}>
                        {t.fileName}
                      </div>
                      <div>
                        {formatSize(t.fileSize)} · bản {t.version} · {formatDateTime(t.updatedAt)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {t.useKeys ? (
                        <button
                          onClick={() => setKeysOf(t)}
                          className={cx(
                            'chip hover:opacity-80',
                            (t.keysFree ?? 0) === 0 ? 'bg-danger/15 text-danger' : (t.keysFree ?? 0) < 3 ? 'bg-brand/15 text-brand' : 'bg-ok/15 text-ok',
                          )}
                          title="Quản lý kho key"
                        >
                          <KeyRound size={11} /> {t.keysFree ?? 0}/{t.keysTotal ?? 0} trống
                        </button>
                      ) : (
                        <span className="text-[11px] text-ink-muted">Không cần</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={cx('chip', t.enabled ? 'bg-ok/15 text-ok' : 'bg-base-soft text-ink-muted')}>
                        {t.enabled ? 'Đang hiển thị' : 'Đang ẩn'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex justify-end gap-1">
                        {t.useKeys && (
                          <button
                            title="Kho key"
                            className="p-1.5 rounded-lg text-ink-muted hover:text-brand hover:bg-brand/10"
                            onClick={() => setKeysOf(t)}
                          >
                            <KeyRound size={15} />
                          </button>
                        )}
                        <button
                          title="Sửa / đăng bản mới"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-brand hover:bg-brand/10"
                          onClick={() => setEditing(t)}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          title="Gỡ khỏi kho"
                          className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-danger/10"
                          onClick={async () => {
                            if (
                              !(await confirm({
                                title: 'Gỡ tool khỏi kho',
                                message: `Gỡ "${t.name}"? Tool sẽ biến mất và bị xóa khỏi mọi máy khách ở lần đồng bộ tiếp theo. File trên GitHub vẫn giữ nguyên.`,
                                confirmText: 'Gỡ tool',
                                danger: true,
                              }))
                            )
                              return
                            const r = await window.api.admin.catalogDelete(t.id)
                            if (r.ok) {
                              setTools(r.data)
                              toast('success', 'Đã gỡ tool.')
                            } else toast('error', r.error)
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
        )}
      </Card>

      <ToolKeysModal tool={keysOf} onClose={() => setKeysOf(null)} onChanged={() => void load()} />

      <CatalogToolModal
        key={editing === 'new' ? 'new' : editing?.id ?? 'none'}
        open={editing !== null}
        tool={editing === 'new' ? null : editing}
        plans={plans}
        canUpload={!!gh?.hasToken && !!gh?.repo}
        onClose={() => setEditing(null)}
        onSaved={(list) => {
          setTools(list)
          setEditing(null)
        }}
      />
    </div>
  )
}

function CatalogToolModal({
  open,
  tool,
  plans,
  canUpload,
  onClose,
  onSaved,
}: {
  open: boolean
  tool: CatalogToolState | null
  plans: PlanConfig[]
  canUpload: boolean
  onClose: () => void
  onSaved: (list: CatalogToolState[]) => void
}) {
  const toast = useToast()
  const [name, setName] = useState(tool?.name ?? '')
  const [description, setDescription] = useState(tool?.description ?? '')
  const [category, setCategory] = useState(tool?.category ?? 'Khác')
  const [minPlan, setMinPlan] = useState<PlanId | ''>(tool?.minPlan ?? '')
  const [args, setArgs] = useState(tool?.args ?? '')
  const [enabled, setEnabled] = useState(tool?.enabled ?? true)
  const [sort, setSort] = useState(tool?.sort ?? 0)
  const [useKeys, setUseKeys] = useState(tool?.useKeys ?? false)
  const [keyHint, setKeyHint] = useState(tool?.keyHint ?? '')
  const [icon, setIcon] = useState<string | null>(null)
  const [filePath, setFilePath] = useState<string | null>(null)
  const [entries, setEntries] = useState<string[]>([])
  const [entry, setEntry] = useState('')
  const [busy, setBusy] = useState<CatalogProgress | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => window.api.catalog.onProgress((p) => setBusy(p)), [])

  const pick = async () => {
    const r = await window.api.app.pickFile('Chọn file tool', [{ name: 'Tool (.exe, .zip)', extensions: ['exe', 'zip', 'bat', 'cmd'] }])
    if (!r.ok || !r.data) return
    const f = r.data
    setFilePath(f)
    if (!name.trim()) setName(f.split(/[\\/]/).pop()!.replace(/\.(exe|zip|bat|cmd)$/i, ''))
    setEntries([])
    setEntry('')
    if (/\.zip$/i.test(f)) {
      const e = await window.api.admin.catalogZipEntries(f)
      if (!e.ok) return toast('error', e.error)
      if (!e.data.length) return toast('error', 'File .zip không có file .exe nào.')
      setEntries(e.data)
      setEntry(e.data.find((x) => /\.exe$/i.test(x)) ?? e.data[0])
    }
  }

  const save = async () => {
    if (filePath && !canUpload) return toast('error', 'Hãy lưu Token GitHub trước khi đăng file.')
    setSaving(true)
    setBusy(null)
    const r = await window.api.admin.catalogSave({
      id: tool?.id,
      name,
      description,
      category,
      icon,
      minPlan: minPlan || null,
      args,
      enabled,
      sort,
      filePath: filePath ?? undefined,
      entry: entry || undefined,
      useKeys,
      keyHint,
    })
    setSaving(false)
    if (!r.ok) return toast('error', r.error)
    toast('success', tool ? 'Đã cập nhật tool. Máy khách sẽ nhận ở lần mở kho tiếp theo.' : 'Đã đăng tool lên kho.')
    onSaved(r.data)
  }

  const phase =
    busy?.phase === 'hash' ? 'Đang tính mã kiểm tra' : busy?.phase === 'upload' ? 'Đang đẩy lên GitHub' : busy?.phase === 'done' ? 'Đang lưu thông tin' : ''

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={tool ? `Sửa tool: ${tool.name}` : 'Đăng tool mới lên kho'}
      icon={<CloudUpload size={20} className="text-brand" />}
      width="max-w-2xl"
      footer={
        <>
          {saving && phase && (
            <div className="mr-auto flex items-center gap-2 text-xs text-ink-body">
              <Loader2 size={14} className="animate-spin text-brand" /> {phase}… {busy?.phase !== 'done' ? `${busy?.percent ?? 0}%` : ''}
            </div>
          )}
          <button className="btn-ghost" onClick={onClose} disabled={saving}>
            Hủy
          </button>
          <button className="btn-primary" onClick={save} disabled={saving || !name.trim() || (!tool && !filePath) || (entries.length > 0 && !entry)}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {tool ? 'Lưu' : 'Đăng tool'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label">{tool ? 'File tool (chọn file mới để đăng bản cập nhật)' : 'File tool (.exe hoặc .zip chứa cả thư mục tool)'}</label>
          <div className="flex gap-2">
            <div className="input flex-1 font-mono text-xs truncate flex items-center gap-2">
              {filePath ? (
                <>
                  {/\.zip$/i.test(filePath) ? <FileArchive size={14} className="text-brand shrink-0" /> : <Package size={14} className="text-brand shrink-0" />}
                  {filePath}
                </>
              ) : tool ? (
                <span className="text-ink-muted">Giữ file hiện tại: {tool.fileName}</span>
              ) : (
                <span className="text-ink-muted">Chưa chọn file</span>
              )}
            </div>
            <button className="btn-ghost shrink-0" onClick={pick} disabled={saving}>
              <FolderOpen size={16} /> Chọn file
            </button>
          </div>
          {entries.length > 0 && (
            <div className="mt-2">
              <label className="label">File cần chạy trong .zip</label>
              <select className="input font-mono text-xs" value={entry} onChange={(e) => setEntry(e.target.value)}>
                {entries.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="mt-1 text-[11px] text-ink-muted">
            Tool cần nhiều file (dll, thư mục dữ liệu…) thì nén cả thư mục thành .zip. Tối đa 2 GB.
          </p>
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-4">
          <div className="space-y-4">
            <div>
              <label className="label">Tên tool</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </div>
            <div>
              <label className="label">Mô tả ngắn</label>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
            </div>
          </div>
          <div>
            <label className="label">Icon</label>
            <button
              className="w-24 h-24 rounded-2xl bg-base border border-line grid place-items-center hover:border-brand/50 overflow-hidden"
              title="Đổi icon (png/jpg)"
              onClick={async () => {
                const r = await window.api.app.pickFile('Chọn ảnh icon', [{ name: 'Ảnh', extensions: ['png', 'jpg', 'jpeg', 'webp', 'ico'] }])
                if (!r.ok || !r.data) return
                const img = await window.api.app.readImage(r.data)
                if (img.ok) setIcon(img.data)
                else toast('error', img.error)
              }}
            >
              {icon || tool?.icon ? (
                <img src={icon ?? tool!.icon!} className="w-16 h-16 object-contain" />
              ) : (
                <div className="flex flex-col items-center gap-1 text-[10px] text-ink-muted">
                  <ImagePlus size={20} /> Tự lấy từ .exe
                </div>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="label">Danh mục</label>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {TOOL_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Gói tối thiểu được dùng</label>
            <select className="input" value={minPlan} onChange={(e) => setMinPlan(e.target.value as PlanId | '')}>
              <option value="">Mọi gói</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} trở lên
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Thứ tự hiển thị</label>
            <input type="number" className="input" value={sort} onChange={(e) => setSort(Number(e.target.value) || 0)} />
          </div>
        </div>

        <div>
          <label className="label">Tham số dòng lệnh (tuỳ chọn)</label>
          <input className="input font-mono text-xs" value={args} onChange={(e) => setArgs(e.target.value)} placeholder='VD: --lang vi "--config=default"' />
        </div>

        <div className="rounded-xl border border-line bg-base p-4 space-y-3">
          <label className="flex items-center gap-2 text-sm text-ink-body cursor-pointer w-fit">
            <input type="checkbox" checked={useKeys} onChange={(e) => setUseKeys(e.target.checked)} className="accent-[#FF6B00]" />
            Tool cần key riêng cho từng khách (cấp từ Kho key)
          </label>
          {useKeys && (
            <div>
              <label className="label">Hướng dẫn nhập key cho khách</label>
              <input
                className="input text-xs"
                value={keyHint}
                maxLength={300}
                onChange={(e) => setKeyHint(e.target.value)}
                placeholder='VD: Mở tool → bấm "Kích hoạt" → dán key vào ô License'
              />
              <p className="mt-1 text-[11px] text-ink-muted">Lưu tool xong, bấm biểu tượng chìa khóa ở danh sách để nhập key đã mua.</p>
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 text-sm text-ink-body cursor-pointer w-fit">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-[#FF6B00]" />
          Hiển thị cho khách
        </label>

        {!canUpload && (filePath || !tool) && (
          <p className="text-xs text-danger">Chưa có Token GitHub — hãy lưu token ở mục "Đăng tool lên GitHub" trước.</p>
        )}
      </div>
    </Modal>
  )
}
