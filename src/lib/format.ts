import type { Result } from '../../shared/types'

export const formatVnd = (n: number) => (n <= 0 ? 'Miễn phí' : `${n.toLocaleString('vi-VN')} đ`)

export const formatDate = (ts: number | null) =>
  ts ? new Date(ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'

export const formatDateTime = (ts: number | null) =>
  ts
    ? new Date(ts).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })
    : '—'

/** Tự chèn gạch nối khi gõ mã MRTHIEN-XXXX-XXXX-XXXX */
export function formatKeyInput(v: string): string {
  let s = v.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (s.startsWith('MRTHIEN')) s = s.slice(7)
  s = s.slice(0, 12)
  const groups = s.match(/.{1,4}/g) ?? []
  return groups.length ? `MRTHIEN-${groups.join('-')}` : ''
}

export function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code })
  return r.data
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
