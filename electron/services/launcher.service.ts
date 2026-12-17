/**
 * Quản lý & khởi chạy tool .exe bên thứ ba.
 * Ghi lại PID các tool đang chạy xuống đĩa để sau khi mở lại Studio vẫn theo dõi / tắt được.
 */
import { app } from 'electron'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Result, ToolInput, ToolItem } from '../../shared/types'
import { TOOL_CATEGORIES } from '../../shared/types'
import { db } from '../database/db'

/** Tách chuỗi tham số, hỗ trợ "chuỗi có dấu cách" */
export function parseArgs(input: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

/** Dừng cả cây tiến trình trên Windows */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve())
    } else {
      try {
        process.kill(pid)
      } catch {
        /* tiến trình đã thoát */
      }
      resolve()
    }
  })
}

/** Kiểm tra tiến trình còn sống (Windows: đối chiếu thêm tên file .exe để tránh nhầm PID bị tái sử dụng) */
function isProcessAlive(pid: number, exePath: string): boolean {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 5000,
      })
      const line = out
        .split(/\r?\n/)
        .map((x) => x.trim())
        .find((x) => x.startsWith('"'))
      const m = line?.match(/^"([^"]+)","(\d+)"/)
      if (!m || Number(m[2]) !== pid) return false
      const expect = /\.(bat|cmd)$/i.test(exePath) ? 'cmd.exe' : path.basename(exePath).toLowerCase()
      return !expect || m[1].toLowerCase() === expect
    }
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

interface RunEntry {
  pid: number
  child: ChildProcess | null
  exePath: string
  name: string
  startedAt: number
}

interface PersistedEntry {
  id: string
  pid: number
  exePath: string
  name: string
  startedAt: number
}

type StatusListener = (id: string, pid: number | null) => void

class LauncherService {
  private procs = new Map<string, RunEntry>()
  private listener: StatusListener = () => undefined
  private restoreTimer: NodeJS.Timeout | null = null

  onStatus(fn: StatusListener): void {
    this.listener = fn
  }

  private stateFile(): string {
    return path.join(app.getPath('userData'), 'data', 'running-tools.json')
  }

  private save(): void {
    try {
      const file = this.stateFile()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const rows: PersistedEntry[] = [...this.procs.entries()].map(([id, e]) => ({
        id,
        pid: e.pid,
        exePath: e.exePath,
        name: e.name,
        startedAt: e.startedAt,
      }))
      fs.writeFileSync(file, JSON.stringify(rows), 'utf8')
    } catch {
      /* không ghi được cũng không chặn việc chạy tool */
    }
  }

  /** Nạp lại các tool còn chạy từ lần mở Studio trước (PID còn sống & đúng file .exe) */
  restore(): void {
    let rows: unknown
    try {
      rows = JSON.parse(fs.readFileSync(this.stateFile(), 'utf8'))
    } catch {
      return
    }
    if (!Array.isArray(rows)) return
    let changed = false
    let restored = 0
    for (const raw of rows as Partial<PersistedEntry>[]) {
      const id = typeof raw?.id === 'string' ? raw.id : ''
      const pid = Number(raw?.pid)
      const exePath = typeof raw?.exePath === 'string' ? raw.exePath : ''
      const name = typeof raw?.name === 'string' && raw.name ? raw.name : id
      if (!id || !Number.isInteger(pid) || pid <= 0 || this.procs.has(id)) {
        changed = true
        continue
      }
      if (!isProcessAlive(pid, exePath)) {
        changed = true
        continue
      }
      this.procs.set(id, { pid, child: null, exePath, name, startedAt: Number(raw.startedAt) || Date.now() })
      this.listener(id, pid)
      restored += 1
    }
    if (changed) this.save()
    if (restored > 0) this.watchRestored()
  }

  /** Theo dõi định kỳ các tiến trình nạp lại sau khi mở lại Studio (không có sự kiện 'exit') */
  private watchRestored(): void {
    if (this.restoreTimer) return
    this.restoreTimer = setInterval(() => {
      let childless = 0
      for (const [id, e] of [...this.procs.entries()]) {
        if (e.child) continue
        childless += 1
        if (isProcessAlive(e.pid, e.exePath)) continue
        this.procs.delete(id)
        this.save()
        this.listener(id, null)
      }
      if (childless === 0 && this.restoreTimer) {
        clearInterval(this.restoreTimer)
        this.restoreTimer = null
      }
    }, 5000)
    this.restoreTimer.unref?.()
  }

  list(): ToolItem[] {
    return db.get().tools
  }

  running(): Record<string, number> {
    const r: Record<string, number> = {}
    for (const [id, e] of this.procs) r[id] = e.pid
    return r
  }

  /** Thông tin tiến trình đang chạy (dùng để nhúng lại vào Studio) */
  detail(id: string): { name: string; pid: number; exePath: string } | null {
    const e = this.procs.get(id)
    return e ? { name: e.name, pid: e.pid, exePath: e.exePath } : null
  }

  private validate(input: ToolInput): string | null {
    if (!input.name.trim()) return 'Vui lòng nhập tên tool.'
    if (!input.exePath.trim()) return 'Vui lòng chọn file .exe.'
    if (!/\.(exe|bat|cmd)$/i.test(input.exePath)) return 'Chỉ hỗ trợ file .exe, .bat hoặc .cmd.'
    if (!fs.existsSync(input.exePath)) return 'Không tìm thấy file tại đường dẫn đã chọn.'
    if (!TOOL_CATEGORIES.includes(input.category)) return 'Danh mục không hợp lệ.'
    return null
  }

  add(input: ToolInput): Result<ToolItem[]> {
    const err = this.validate(input)
    if (err) return { ok: false, code: 'BAD_INPUT', error: err }
    const tool: ToolItem = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      description: input.description.trim(),
      category: input.category,
      exePath: input.exePath.trim(),
      args: input.args.trim(),
      icon: input.icon,
      createdAt: Date.now(),
      lastRunAt: null,
      runCount: 0,
    }
    db.update((d) => d.tools.push(tool))
    db.log('tool', `Thêm tool "${tool.name}"`)
    return { ok: true, data: this.list() }
  }

  update(id: string, input: ToolInput): Result<ToolItem[]> {
    const err = this.validate(input)
    if (err) return { ok: false, code: 'BAD_INPUT', error: err }
    const t = db.get().tools.find((x) => x.id === id)
    if (!t) return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy tool.' }
    db.update(() => {
      t.name = input.name.trim()
      t.description = input.description.trim()
      t.category = input.category
      t.exePath = input.exePath.trim()
      t.args = input.args.trim()
      t.icon = input.icon
    })
    db.log('tool', `Cập nhật tool "${t.name}"`)
    return { ok: true, data: this.list() }
  }

  async remove(id: string): Promise<Result<ToolItem[]>> {
    await this.stop(id)
    const t = db.get().tools.find((x) => x.id === id)
    db.update((d) => (d.tools = d.tools.filter((x) => x.id !== id)))
    if (t) db.log('tool', `Xóa tool "${t.name}"`)
    return { ok: true, data: this.list() }
  }

  /** Trích xuất icon từ file .exe (PNG data URL) */
  async extractIcon(exePath: string): Promise<string | null> {
    try {
      const img = await app.getFileIcon(exePath, { size: 'large' })
      return img.isEmpty() ? null : img.toDataURL()
    } catch {
      return null
    }
  }

  /** Chạy tool (việc kiểm tra license & trừ lượt thực hiện ở IPC trước khi gọi) */
  launch(id: string): Result<number> {
    const t = db.get().tools.find((x) => x.id === id)
    if (!t) return { ok: false, code: 'NOT_FOUND', error: 'Không tìm thấy tool.' }
    const r = this.launchFile(id, t.name, t.exePath, t.args)
    if (r.ok) {
      db.update(() => {
        t.lastRunAt = Date.now()
        t.runCount += 1
      })
    }
    return r
  }

  /** Chạy 1 file .exe/.bat bất kỳ, theo dõi bằng id (dùng chung cho tool tự thêm và tool từ kho) */
  launchFile(id: string, name: string, exePath: string, args: string): Result<number> {
    if (!fs.existsSync(exePath)) return { ok: false, code: 'NOT_FOUND', error: `File không còn tồn tại: ${exePath}` }
    if (this.procs.has(id)) return { ok: false, code: 'BAD_INPUT', error: `"${name}" đang chạy.` }

    const isScript = /\.(bat|cmd)$/i.test(exePath)
    const opts = { cwd: path.dirname(exePath), windowsHide: false }
    let child: ChildProcess
    try {
      child = isScript ? spawn('cmd.exe', ['/c', exePath, ...parseArgs(args)], opts) : spawn(exePath, parseArgs(args), opts)
    } catch (e) {
      return { ok: false, code: 'SYSTEM', error: `Không khởi chạy được: ${(e as Error).message}` }
    }
    if (!child.pid) {
      return { ok: false, code: 'SYSTEM', error: 'Không khởi chạy được tool (có thể bị chặn bởi Windows/Antivirus).' }
    }
    const entry: RunEntry = { pid: child.pid, child, exePath, name, startedAt: Date.now() }
    child.on('error', () => undefined)
    this.procs.set(id, entry)
    this.save()
    this.listener(id, entry.pid)
    child.on('exit', () => {
      if (this.procs.get(id) !== entry) return
      this.procs.delete(id)
      this.save()
      this.listener(id, null)
    })
    db.log('tool', `Khởi chạy "${name}" (PID ${entry.pid})`)
    return { ok: true, data: entry.pid }
  }

  async stop(id: string): Promise<Result<true>> {
    const e = this.procs.get(id)
    if (e) {
      this.procs.delete(id)
      this.save()
      this.listener(id, null)
      await killTree(e.pid)
    }
    return { ok: true, data: true }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.procs.keys()].map((id) => this.stop(id)))
  }
}

export const launcher = new LauncherService()
