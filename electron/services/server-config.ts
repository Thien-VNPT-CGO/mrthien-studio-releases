/// <reference types="vite/client" />
/**
 * Cấu hình server license.
 * - Bản build: đọc file license-server.json ở thư mục gốc dự án (được nhúng vào app khi build).
 *   Không có file => app chạy chế độ OFFLINE (mã ký số tại máy).
 * - Khi phát triển (chưa đóng gói): có thể ghi đè bằng biến môi trường
 *   MRTHIEN_LICENSE_URL + MRTHIEN_LICENSE_KEY. Bản đã đóng gói bỏ qua biến môi trường
 *   để khách không thể trỏ app sang server giả.
 */
import { app } from 'electron'

export interface ServerConfig {
  url: string
  anonKey: string
}

interface BundledConfig extends ServerConfig {
  /** Thư mục chứa latest.yml + bộ cài, vd https://github.com/USER/REPO/releases/latest/download */
  updateUrl: string
}

const bundled = import.meta.glob('../../license-server.json', { eager: true, import: 'default' }) as Record<
  string,
  Partial<BundledConfig>
>

export function getServerConfig(): ServerConfig | null {
  if (!app.isPackaged && process.env.MRTHIEN_LICENSE_URL && process.env.MRTHIEN_LICENSE_KEY) {
    return { url: process.env.MRTHIEN_LICENSE_URL.replace(/\/+$/, ''), anonKey: process.env.MRTHIEN_LICENSE_KEY }
  }
  const c = Object.values(bundled)[0]
  if (!c?.url || !c.anonKey || /YOUR-PROJECT|DIEN_/i.test(c.url + c.anonKey)) return null
  return { url: c.url.replace(/\/+$/, ''), anonKey: c.anonKey }
}

/** Nguồn tự cập nhật (null = tắt tự cập nhật) */
export function getUpdateUrl(): string | null {
  const u = Object.values(bundled)[0]?.updateUrl
  if (!u || !/^https?:\/\//.test(u) || /USER\/REPO|DIEN_/i.test(u)) return null
  return u.replace(/\/+$/, '')
}
