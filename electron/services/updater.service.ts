/**
 * Tự cập nhật (electron-updater, provider "generic").
 *
 * Nguồn cập nhật là 1 thư mục web chứa:
 *   latest.yml                         (electron-builder sinh ra khi build)
 *   MrThien-Studio-AI-Setup-x.y.z.exe  (+ .blockmap để tải phần thay đổi)
 *   policy.json                        { "minVersion": "x.y.z", "notes": "..." }  (tuỳ chọn)
 * Đường dẫn lấy từ "updateUrl" trong license-server.json.
 *
 * Bản nào thấp hơn minVersion => BẮT BUỘC cập nhật: mọi chức năng bị khóa cho tới khi cài bản mới.
 */
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateStatus } from '../../shared/types'
import { db } from '../database/db'
import { getUpdateUrl } from './server-config'

const CHECK_EVERY = 4 * 60 * 60 * 1000

/** So sánh phiên bản dạng x.y.z: <0 nếu a<b */
export function compareVersion(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  }
  return 0
}

interface Policy {
  minVersion?: string
  notes?: string
}

class UpdaterService {
  private url: string | null = null
  private listener: ((s: UpdateStatus) => void) | null = null
  private status: UpdateStatus = {
    enabled: false,
    state: 'idle',
    currentVersion: app.getVersion(),
    version: null,
    percent: 0,
    notes: null,
    mandatory: false,
    error: null,
    checkedAt: null,
  }
  private checking = false

  init(onStatus: (s: UpdateStatus) => void): void {
    this.listener = onStatus
    this.url = getUpdateUrl()
    // Chỉ tự cập nhật ở bản đã đóng gói (bản dev chạy từ mã nguồn)
    if (!this.url || !app.isPackaged) return
    this.set({ enabled: true })

    // Bản mandatory đã biết từ lần chạy trước => khóa ngay cả khi đang mất mạng
    const savedMin = db.get().updateMinVersion ?? null
    if (savedMin && compareVersion(app.getVersion(), savedMin) < 0) this.set({ mandatory: true })

    autoUpdater.setFeedURL({ provider: 'generic', url: this.url })
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false
    autoUpdater.logger = null

    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking', error: null }))
    autoUpdater.on('update-not-available', () => this.set({ state: 'none', version: app.getVersion() }))
    autoUpdater.on('update-available', (info) =>
      this.set({ state: 'downloading', version: info.version, percent: 0 }),
    )
    autoUpdater.on('download-progress', (p) => this.set({ state: 'downloading', percent: Math.round(p.percent) }))
    autoUpdater.on('update-downloaded', (info) => {
      this.set({ state: 'downloaded', version: info.version, percent: 100 })
      db.log('system', `Đã tải xong bản cập nhật ${info.version}`)
    })
    autoUpdater.on('error', (e) => {
      this.checking = false
      if (isNoReleaseError(e)) this.set({ state: 'none', version: app.getVersion(), error: null })
      else this.set({ state: 'error', error: friendlyError(e) })
    })

    setTimeout(() => void this.check(), 4000)
    setInterval(() => void this.check(), CHECK_EVERY)
  }

  get(): UpdateStatus {
    return { ...this.status }
  }

  /** Bản hiện tại bị bắt buộc cập nhật */
  get blocked(): boolean {
    return this.status.mandatory
  }

  async check(): Promise<UpdateStatus> {
    if (!this.status.enabled || this.checking) return this.get()
    if (this.status.state === 'downloading' || this.status.state === 'downloaded') return this.get()
    this.checking = true
    try {
      await this.loadPolicy()
      await autoUpdater.checkForUpdates()
    } catch (e) {
      if (isNoReleaseError(e)) this.set({ state: 'none', version: app.getVersion(), error: null })
      else this.set({ state: 'error', error: friendlyError(e) })
    } finally {
      this.checking = false
      this.set({ checkedAt: Date.now() })
    }
    return this.get()
  }

  /** Thoát app và chạy bộ cài bản mới (cài im lặng rồi tự mở lại) */
  install(): boolean {
    if (this.status.state !== 'downloaded') return false
    db.log('system', `Cài đặt bản cập nhật ${this.status.version}`)
    db.flush()
    setImmediate(() => autoUpdater.quitAndInstall(true, true))
    return true
  }

  private async loadPolicy(): Promise<void> {
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 10000)
      const res = await fetch(`${this.url}/policy.json?t=${Date.now()}`, { signal: ctrl.signal, redirect: 'follow' })
      clearTimeout(t)
      if (!res.ok) return
      const p = (await res.json()) as Policy
      const min = typeof p.minVersion === 'string' ? p.minVersion : null
      const mandatory = !!min && compareVersion(app.getVersion(), min) < 0
      this.set({ mandatory, notes: typeof p.notes === 'string' ? p.notes.slice(0, 2000) : null })
      db.update((d) => (d.updateMinVersion = min))
    } catch {
      /* không có policy.json hoặc mất mạng: giữ trạng thái cũ */
    }
  }

  private set(patch: Partial<UpdateStatus>): void {
    this.status = { ...this.status, ...patch }
    this.listener?.(this.get())
  }
}

/**
 * Máy chủ cập nhật chưa có bản phát hành nào (latest.yml trả 404, repo chưa có release)
 * => coi như đang dùng bản mới nhất, KHÔNG báo lỗi đỏ.
 */
function isNoReleaseError(e: unknown): boolean {
  const m = (e as Error)?.message ?? String(e)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::/i.test(m)) return false
  return /\b404\b/.test(m) || /cannot find.*latest\.yml|latest\.yml.*not\s*found/i.test(m)
}

function friendlyError(e: unknown): string {
  const m = (e as Error)?.message ?? String(e)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::|network/i.test(m)) return 'Không kết nối được máy chủ cập nhật.'
  if (/404/.test(m)) return 'Chưa có bản phát hành nào trên máy chủ cập nhật.'
  return m.split('\n')[0].slice(0, 200)
}

export const updater = new UpdaterService()
