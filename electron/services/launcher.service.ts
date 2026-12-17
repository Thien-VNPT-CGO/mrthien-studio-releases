/**
 * Quản lý & khởi chạy tool .exe bên thứ ba.
 */
import { app } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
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

type StatusListener = (id: string, pid: number | null) => void

class LauncherService {
  private procs = new Map<string, ChildProcess>()
  private listener: StatusListener = () => undefined

  onStatus(fn: StatusListener): void {
    this.listener = fn
  }

  list(): ToolItem[] {
    return db.get().tools
  }

  running(): Record<string, number> {
    const r: Record<string, number> = {}
    for (const [id, p] of this.procs) if (p.pid) r[id] = p.pid
    return r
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
    child.on('error', () => undefined)
    this.procs.set(id, child)
    this.listener(id, child.pid)
    child.on('exit', () => {
      this.procs.delete(id)
      this.listener(id, null)
    })
    db.log('tool', `Khởi chạy "${name}"`)
    return { ok: true, data: child.pid }
  }

  async stop(id: string): Promise<Result<true>> {
    const p = this.procs.get(id)
    if (p?.pid) await killTree(p.pid)
    this.procs.delete(id)
    this.listener(id, null)
    return { ok: true, data: true }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.procs.keys()].map((id) => this.stop(id)))
  }
}

export const launcher = new LauncherService()
