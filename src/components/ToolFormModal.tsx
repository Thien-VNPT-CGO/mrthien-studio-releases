import { FolderOpen, ImagePlus, RefreshCw, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { TOOL_CATEGORIES, type ToolInput, type ToolItem } from '../../shared/types'
import Modal from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  tool: ToolItem | null
  onClose: () => void
  onSaved: (tools: ToolItem[]) => void
}

const empty: ToolInput = { name: '', description: '', category: 'AI Video', exePath: '', args: '', icon: null }

export default function ToolFormModal({ open, tool, onClose, onSaved }: Props) {
  const toast = useToast()
  const [form, setForm] = useState<ToolInput>(empty)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setForm(tool ? { ...tool } : empty)
  }, [open, tool])

  const set = <K extends keyof ToolInput>(k: K, v: ToolInput[K]) => setForm((f) => ({ ...f, [k]: v }))

  const pickExe = async () => {
    const r = await window.api.app.pickFile('Chọn file tool', [{ name: 'Ứng dụng', extensions: ['exe', 'bat', 'cmd'] }])
    if (!r.ok || !r.data) return
    const p = r.data
    const fileName = p.split(/[\\/]/).pop()!.replace(/\.(exe|bat|cmd)$/i, '')
    const icon = await window.api.tools.extractIcon(p)
    setForm((f) => ({ ...f, exePath: p, name: f.name || fileName, icon: f.icon ?? (icon.ok ? icon.data : null) }))
  }

  const pickIcon = async () => {
    const r = await window.api.app.pickFile('Chọn ảnh icon', [{ name: 'Ảnh', extensions: ['png', 'jpg', 'jpeg', 'webp', 'ico', 'svg'] }])
    if (!r.ok || !r.data) return
    const img = await window.api.app.readImage(r.data)
    if (img.ok) set('icon', img.data)
    else toast('error', img.error)
  }

  const reExtract = async () => {
    if (!form.exePath) return
    const icon = await window.api.tools.extractIcon(form.exePath)
    if (icon.ok && icon.data) set('icon', icon.data)
    else toast('error', 'Không trích xuất được icon từ file này.')
  }

  const save = async () => {
    setSaving(true)
    const r = tool ? await window.api.tools.update(tool.id, form) : await window.api.tools.add(form)
    setSaving(false)
    if (!r.ok) return toast('error', r.error)
    toast('success', tool ? 'Đã cập nhật tool.' : 'Đã thêm tool mới.')
    onSaved(r.data)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tool ? 'Chỉnh sửa Tool' : 'Thêm Tool mới'}
      width="max-w-2xl"
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Hủy
          </button>
          <button className="btn-primary" onClick={save} disabled={saving}>
            <Save size={16} /> Lưu tool
          </button>
        </>
      }
    >
      <div className="grid grid-cols-[120px_1fr] gap-6">
        <div className="flex flex-col items-center gap-2">
          <div className="w-28 h-28 rounded-2xl bg-base border border-line grid place-items-center overflow-hidden">
            {form.icon ? (
              <img src={form.icon} className="w-20 h-20 object-contain" alt="" />
            ) : (
              <span className="text-4xl font-black text-brand">{(form.name || '?').slice(0, 1).toUpperCase()}</span>
            )}
          </div>
          <button className="btn-ghost btn-sm w-full" onClick={pickIcon}>
            <ImagePlus size={14} /> Tải ảnh
          </button>
          <button className="btn-ghost btn-sm w-full" onClick={reExtract} disabled={!form.exePath}>
            <RefreshCw size={14} /> Lấy từ .exe
          </button>
          {form.icon && (
            <button className="text-[11px] text-ink-muted hover:text-danger" onClick={() => set('icon', null)}>
              Xóa icon
            </button>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label className="label">File thực thi (.exe) *</label>
            <div className="flex gap-2">
              <input className="input font-mono text-xs" value={form.exePath} readOnly placeholder="Chưa chọn file..." />
              <button className="btn-ghost shrink-0" onClick={pickExe}>
                <FolderOpen size={16} /> Chọn file
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Tên tool *</label>
              <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="VD: Veo Auto Render" />
            </div>
            <div>
              <label className="label">Danh mục</label>
              <select className="input" value={form.category} onChange={(e) => set('category', e.target.value as ToolInput['category'])}>
                {TOOL_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label">Mô tả ngắn</label>
            <textarea
              className="input min-h-[72px] resize-none"
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Tool dùng để làm gì..."
            />
          </div>
          <div>
            <label className="label">Tham số chạy kèm (tuỳ chọn)</label>
            <input
              className="input font-mono text-xs"
              value={form.args}
              onChange={(e) => set('args', e.target.value)}
              placeholder='VD: --profile "Mặc định" --fast'
            />
          </div>
        </div>
      </div>
    </Modal>
  )
}
