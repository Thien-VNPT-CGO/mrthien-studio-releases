/**
 * Tiện ích dùng chung cho danh sách tài khoản Google (tự động đăng nhập Flow).
 * Không import license.provider để tránh vòng lặp module.
 */
import crypto from 'node:crypto'
import type { GoogleAccount } from '../../shared/types'
import { db } from '../database/db'

export const MAX_GOOGLE_ACCOUNTS = 500

/** Làm sạch dữ liệu tài khoản Google trước khi lưu (offline hoặc gửi lên server) */
export function sanitizeGoogleAccounts(input: unknown): GoogleAccount[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: GoogleAccount[] = []
  for (const raw of input.slice(0, MAX_GOOGLE_ACCOUNTS)) {
    if (!raw || typeof raw !== 'object') continue
    const a = raw as Partial<GoogleAccount>
    const email = String(a.email ?? '').trim().slice(0, 200)
    if (!email) continue
    let id = String(a.id ?? '').trim().slice(0, 80)
    if (!id || seen.has(id)) id = crypto.randomUUID()
    seen.add(id)
    out.push({
      id,
      email,
      password: String(a.password ?? '').slice(0, 256),
      totpSecret: String(a.totpSecret ?? '')
        .toUpperCase()
        .replace(/[^A-Z2-7]/g, '')
        .slice(0, 64),
      toolUsername: String(a.toolUsername ?? '').trim().slice(0, 200),
      toolPassword: String(a.toolPassword ?? '').slice(0, 256),
      note: String(a.note ?? '').slice(0, 200),
      enabled: a.enabled !== false,
      createdAt: typeof a.createdAt === 'number' && Number.isFinite(a.createdAt) ? a.createdAt : Date.now(),
    })
  }
  return out
}

/** Kiểm tra dữ liệu nhập từ Admin; trả về thông báo lỗi hoặc null nếu hợp lệ */
export function validateGoogleAccounts(list: GoogleAccount[]): string | null {
  if (list.length > MAX_GOOGLE_ACCOUNTS) return `Tối đa ${MAX_GOOGLE_ACCOUNTS} tài khoản Google.`
  const emails = new Set<string>()
  for (const a of list) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) return `Email Google không hợp lệ: "${a.email}".`
    const key = a.email.toLowerCase()
    if (emails.has(key)) return `Email Google bị trùng: ${a.email}.`
    emails.add(key)
    if (!a.password) return `Tài khoản ${a.email} chưa có mật khẩu.`
    if (a.totpSecret && !/^[A-Z2-7]{16,64}$/.test(a.totpSecret)) {
      return `Khóa TOTP của ${a.email} không hợp lệ (phải là chuỗi Base32, tối thiểu 16 ký tự).`
    }
  }
  return null
}

/** Gắn thống kê sử dụng cục bộ (máy này) vào danh sách tài khoản để hiển thị */
export function decorateGoogleAccounts(list: GoogleAccount[]): GoogleAccount[] {
  const usage = db.get().googleAccountUsage
  return list.map((a) => {
    const u = usage[a.id]
    return {
      ...a,
      lastUsedAt: u?.lastUsedAt ?? null,
      useCount: u?.useCount ?? 0,
      lastStatus: u?.lastStatus ?? null,
    }
  })
}

/** Ghi nhận một lần tự động đăng nhập (thành công hay thất bại) cho tài khoản */
export function recordGoogleAccountUse(id: string, status: string | null): void {
  db.update((d) => {
    const cur = d.googleAccountUsage[id] ?? { lastUsedAt: null, useCount: 0, lastStatus: null }
    d.googleAccountUsage[id] = {
      lastUsedAt: Date.now(),
      useCount: cur.useCount + 1,
      lastStatus: status ? status.slice(0, 200) : null,
    }
  })
}

/** Chọn ngẫu nhiên (đồng đều) một tài khoản đang bật và đủ thông tin đăng nhập */
export function pickRandomGoogleAccount(list: GoogleAccount[]): GoogleAccount | null {
  const usable = list.filter((a) => a.enabled && a.email && a.password)
  if (!usable.length) return null
  return usable[crypto.randomInt(usable.length)]
}
