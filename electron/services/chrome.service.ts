/**
 * Quản lý profile Google Flow.
 * Mỗi profile có thư mục --user-data-dir riêng => cookie/session độc lập hoàn toàn.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ChromeProfile, ChromeProfileInput, Result } from '../../shared/types'
import { db } from '../database/db'

class ChromeService {
  get profilesRoot(): string {
    return path.join(db.dataDir, 'chrome_profiles')
  }

  profileDir(id: string): string {
    return path.join(this.profilesRoot, id)
  }

  list(): ChromeProfile[] {
    return db.get().chromeProfiles
  }

  private cleanInput(input: ChromeProfileInput): ChromeProfileInput | string {
    const name = input.name.trim()
    if (!name) return 'Vui lòng nhập tên Profile.'
    let url = input.url.trim() || db.get().settings.defaultFlowUrl
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`
    try {
      new URL(url)
    } catch {
      return 'URL mặc định không hợp lệ.'
    }
    return { name, email: input.email.trim(), url, note: input.note.trim() }
  }

  create(input: ChromeProfileInput): Result<ChromeProfile[]> {
    const c = this.cleanInput(input)
    if (typeof c === 'string') return { ok: false, code: 'BAD_INPUT', error: c }
    const profile: ChromeProfile = { id: crypto.randomUUID(), ...c, createdAt: Date.now(), lastOpenedAt: null }
    fs.mkdirSync(this.profileDir(profile.id), { recursive: true })
    db.update((d) => d.chromeProfiles.push(profile))
    db.log('chrome', `Tạo profile "${profile.name}"`)
    return { ok: true, data: this.list() }
  }

  /** Tạo nhanh nhiều profile: "Flow Account 01..N" */
  createMany(prefix: string, count: number): Result<ChromeProfile[]> {
    const n = Math.min(100, Math.max(1, Math.floor(count)))
    const start = db.get().chromeProfiles.length
    for (let i = 1; i <= n; i++) {
      const r = this.create({ name: `${prefix.trim() || 'Flow Account'} ${String(start + i).padStart(2, '0')}`, email: '', url: '', note: '' })
      if (!r.ok) return r
    }
    return { ok: true, data: this.list() }
  }

  update(id: string, input: ChromeProfileInput): Result<ChromeProfile[]> {
    const c = this.cleanInput(input)
    if (typeof c === 'string') return { ok: false, code: 'BAD_INPUT', error: c }
    const p = db.get().chromeProfiles.find((x) => x.id === id)
    if (!p) return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy profile.' }
    db.update(() => Object.assign(p, c))
    return { ok: true, data: this.list() }
  }

  async remove(id: string): Promise<Result<ChromeProfile[]>> {
    const p = db.get().chromeProfiles.find((x) => x.id === id)
    if (!p) return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy profile.' }
    try {
      fs.rmSync(this.profileDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
    } catch {
      /* Dữ liệu còn giữ file: dọn lần sau */
    }
    db.update((d) => (d.chromeProfiles = d.chromeProfiles.filter((x) => x.id !== id)))
    db.log('chrome', `Xóa profile "${p.name}"`)
    return { ok: true, data: this.list() }
  }
}

export const chrome = new ChromeService()
