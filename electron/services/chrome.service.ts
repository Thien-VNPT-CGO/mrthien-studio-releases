/**
 * Trình quản lý đa luồng Chrome cho Google Flow.
 * Mỗi profile có thư mục --user-data-dir riêng => cookie/session độc lập hoàn toàn.
 */
import { screen } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { BatchOpenOptions, ChromeProfile, ChromeProfileInput, Result } from '../../shared/types'
import { db } from '../database/db'
import { killTree } from './launcher.service'

type StatusListener = (id: string, pid: number | null) => void
type ProgressListener = (done: number, total: number, name: string) => void

interface WindowRect {
  x: number
  y: number
  width: number
  height: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class ChromeService {
  private procs = new Map<string, ChildProcess>()
  private listener: StatusListener = () => undefined
  private batchCancelled = false

  onStatus(fn: StatusListener): void {
    this.listener = fn
  }

  get profilesRoot(): string {
    return path.join(db.dataDir, 'chrome_profiles')
  }

  profileDir(id: string): string {
    return path.join(this.profilesRoot, id)
  }

  /** Tìm chrome.exe ở các vị trí cài đặt mặc định trên Windows */
  detect(): string | null {
    const env = process.env
    const candidates = [
      env['PROGRAMFILES'] && path.join(env['PROGRAMFILES'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      env['LOCALAPPDATA'] && path.join(env['LOCALAPPDATA'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ].filter(Boolean) as string[]
    return candidates.find((p) => fs.existsSync(p)) ?? null
  }

  /** Đường dẫn Chrome đang dùng: cấu hình thủ công, nếu không có thì tự dò */
  resolvePath(): string | null {
    const configured = db.get().settings.chromePath
    if (configured && fs.existsSync(configured)) return configured
    const found = this.detect()
    if (found && found !== configured) db.update((d) => (d.settings.chromePath = found))
    return found
  }

  setPath(p: string): Result<string> {
    if (!p.toLowerCase().endsWith('.exe') || !fs.existsSync(p)) {
      return { ok: false, code: 'BAD_INPUT', error: 'Đường dẫn chrome.exe không hợp lệ.' }
    }
    db.update((d) => (d.settings.chromePath = p))
    return { ok: true, data: p }
  }

  list(): ChromeProfile[] {
    return db.get().chromeProfiles
  }

  running(): Record<string, number> {
    const r: Record<string, number> = {}
    for (const [id, p] of this.procs) if (p.pid) r[id] = p.pid
    return r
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
    await this.close(id)
    await sleep(600)
    try {
      fs.rmSync(this.profileDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
    } catch {
      /* Chrome có thể còn giữ file; thư mục sẽ được dọn lần sau */
    }
    db.update((d) => (d.chromeProfiles = d.chromeProfiles.filter((x) => x.id !== id)))
    db.log('chrome', `Xóa profile "${p.name}"`)
    return { ok: true, data: this.list() }
  }

  /** Tính vị trí cửa sổ dạng lưới trên màn hình chính */
  gridRects(count: number): WindowRect[] {
    const area = screen.getPrimaryDisplay().workArea
    const cols = Math.ceil(Math.sqrt(count))
    const rows = Math.ceil(count / cols)
    const w = Math.floor(area.width / cols)
    const h = Math.floor(area.height / rows)
    return Array.from({ length: count }, (_, i) => ({
      x: area.x + (i % cols) * w,
      y: area.y + Math.floor(i / cols) * h,
      width: w,
      height: h,
    }))
  }

  open(id: string, rect?: WindowRect): Result<number> {
    const chrome = this.resolvePath()
    if (!chrome) {
      return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy Google Chrome. Vui lòng chọn đường dẫn chrome.exe thủ công.' }
    }
    const p = db.get().chromeProfiles.find((x) => x.id === id)
    if (!p) return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy profile.' }
    const dir = this.profileDir(id)
    fs.mkdirSync(dir, { recursive: true })

    const args = [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check']
    if (rect) {
      args.push(`--window-position=${rect.x},${rect.y}`, `--window-size=${rect.width},${rect.height}`)
    }
    const alreadyOpen = this.procs.has(id)
    if (alreadyOpen) args.push('--new-tab')
    args.push(p.url)

    let child: ChildProcess
    try {
      child = spawn(chrome, args, { detached: false, windowsHide: false })
    } catch (e) {
      return { ok: false, code: 'SYSTEM', error: `Không mở được Chrome: ${(e as Error).message}` }
    }
    child.on('error', () => undefined)
    if (!child.pid) return { ok: false, code: 'SYSTEM', error: 'Không mở được Chrome.' }

    // Profile đã mở: Chrome chỉ mở thêm tab vào cửa sổ hiện có rồi thoát tiến trình phụ
    if (!alreadyOpen) {
      this.procs.set(id, child)
      this.listener(id, child.pid)
      child.on('exit', () => {
        if (this.procs.get(id) === child) {
          this.procs.delete(id)
          this.listener(id, null)
        }
      })
    }
    db.update(() => (p.lastOpenedAt = Date.now()))
    db.log('chrome', `Mở profile "${p.name}"${alreadyOpen ? ' (tab mới)' : ''}`)
    return { ok: true, data: child.pid }
  }

  /**
   * Mở hàng loạt có delay. `beforeEach` dùng để kiểm tra license / trừ lượt cho từng profile.
   */
  async openBatch(
    opts: BatchOpenOptions,
    beforeEach: () => Promise<Result<unknown>>,
    onProgress: ProgressListener,
  ): Promise<Result<{ opened: number; errors: string[] }>> {
    const profiles = opts.ids
      .map((id) => db.get().chromeProfiles.find((p) => p.id === id))
      .filter(Boolean) as ChromeProfile[]
    if (!profiles.length) return { ok: false, code: 'BAD_INPUT', error: 'Chưa chọn profile nào.' }
    const rects = opts.layout === 'grid' ? this.gridRects(profiles.length) : []
    const errors: string[] = []
    let opened = 0
    this.batchCancelled = false
    for (let i = 0; i < profiles.length; i++) {
      if (this.batchCancelled) {
        errors.push('Đã hủy mở hàng loạt.')
        break
      }
      const check = await beforeEach()
      if (!check.ok) {
        errors.push(check.error)
        break
      }
      const r = this.open(profiles[i].id, rects[i])
      if (r.ok) opened++
      else errors.push(`${profiles[i].name}: ${r.error}`)
      onProgress(i + 1, profiles.length, profiles[i].name)
      if (i < profiles.length - 1) await sleep(Math.max(0, Math.min(60000, opts.delayMs)))
    }
    return { ok: true, data: { opened, errors } }
  }

  cancelBatch(): void {
    this.batchCancelled = true
  }

  async close(id: string): Promise<Result<true>> {
    const p = this.procs.get(id)
    if (p?.pid) await killTree(p.pid)
    this.procs.delete(id)
    this.listener(id, null)
    return { ok: true, data: true }
  }

  async closeAll(): Promise<Result<true>> {
    await Promise.all([...this.procs.keys()].map((id) => this.close(id)))
    return { ok: true, data: true }
  }
}

export const chrome = new ChromeService()
