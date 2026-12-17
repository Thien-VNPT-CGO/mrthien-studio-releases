import { Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ChromeProfile, ChromeProfileInput } from '../../shared/types'
import Modal from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  profile: ChromeProfile | null
  defaultUrl: string
  nextIndex: number
  /** Admin mới được xem/sửa URL Flow (tránh khách copy link công cụ) */
  showUrl?: boolean
  onClose: () => void
  onSaved: (list: ChromeProfile[]) => void
}

export default function ProfileFormModal({ open, profile, defaultUrl, nextIndex, showUrl = true, onClose, onSaved }: Props) {
  const toast = useToast()
  const [form, setForm] = useState<ChromeProfileInput>({ name: '', email: '', url: '', note: '' })

  useEffect(() => {
    if (!open) return
    setForm(
      profile
        ? { name: profile.name, email: profile.email, url: profile.url, note: profile.note }
        : { name: `Flow Account ${String(nextIndex).padStart(2, '0')}`, email: '', url: defaultUrl, note: '' },
    )
  }, [open, profile, defaultUrl, nextIndex])

  const set = (k: keyof ChromeProfileInput, v: string) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    const r = profile ? await window.api.chrome.update(profile.id, form) : await window.api.chrome.create(form)
    if (!r.ok) return toast('error', r.error)
    toast('success', profile ? 'Đã cập nhật profile.' : 'Đã tạo profile Chrome độc lập.')
    onSaved(r.data)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={profile ? 'Sửa / Đổi tên Profile' : 'Tạo Profile Chrome mới'}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Hủy
          </button>
          <button className="btn-primary" onClick={save}>
            <Save size={16} /> Lưu profile
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label">Tên Profile *</label>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label">Email Google (ghi chú)</label>
          <input className="input" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="tenban@gmail.com" />
        </div>
        {showUrl && (
          <div>
            <label className="label">URL mặc định khi mở</label>
            <input className="input font-mono text-xs" value={form.url} onChange={(e) => set('url', e.target.value)} />
            <p className="mt-1 text-[11px] text-ink-muted">Mặc định mở trang Google Flow.</p>
          </div>
        )}
        <div>
          <label className="label">Ghi chú</label>
          <textarea className="input min-h-[64px] resize-none" value={form.note} onChange={(e) => set('note', e.target.value)} />
        </div>
      </div>
    </Modal>
  )
}
