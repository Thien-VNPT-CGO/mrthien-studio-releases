/**
 * Kho tool tập trung.
 *
 * Admin: chọn file .exe/.zip -> tính SHA-256 -> đẩy lên GitHub Releases (release "tools", dạng prerelease
 *        để không ảnh hưởng kênh tự cập nhật) -> lưu thông tin tool lên server (adm_tool_upsert).
 * Khách: lấy danh sách theo gói (lic_tools_list) -> lần đầu chạy thì tải file, kiểm tra SHA-256,
 *        giải nén (nếu .zip) vào thư mục dữ liệu -> chạy. Admin đăng bản mới => tự tải lại.
 */
import { app } from 'electron'
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import type { CatalogProgress, CatalogTool, CatalogToolState, Result } from '../../shared/types'
import { db, type ManagedInstall } from '../database/db'
import { launcher } from './launcher.service'
import { getUpdateUrl } from './server-config'

const fail = <T>(code: 'NOT_FOUND' | 'BAD_INPUT' | 'SYSTEM' | 'NETWORK' | 'FORBIDDEN', error: string): Result<T> => ({
  ok: false,
  code,
  error,
})

/** Id dùng cho launcher để không trùng tool tự thêm */
export const catalogRunId = (id: string) => `cat:${id}`

const RUNNABLE = /\.(exe|bat|cmd)$/i
const TOOLS_TAG = 'tools'

// Khi phát triển (chưa đóng gói) cho phép trỏ GitHub API sang server giả để chạy thử
const DEV = !app.isPackaged
const GH_API = (DEV && process.env.MRTHIEN_GITHUB_API) || 'https://api.github.com'
const GH_UPLOAD = (DEV && process.env.MRTHIEN_GITHUB_UPLOAD) || 'https://uploads.github.com'
const INSECURE_TLS = DEV && process.env.MRTHIEN_DEV_INSECURE_TLS === '1'

type ProgressFn = (p: CatalogProgress) => void

// ------------------------------------------------------------------ tiện ích

function sha256File(file: string, onProgress?: (pct: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const size = fs.statSync(file).size || 1
    let read = 0
    const h = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', (c) => {
        h.update(c)
        read += c.length
        onProgress?.(Math.round((read / size) * 100))
      })
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`

function powershell(script: string, timeoutMs = 10 * 60 * 1000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim().split('\n')[0])) : resolve(stdout)),
    )
  })
}

/** Liệt kê file chạy được (.exe/.bat/.cmd) bên trong file .zip */
export async function listZipEntries(zipPath: string): Promise<string[]> {
  const out = await powershell(
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead(${psQuote(zipPath)}); ` +
      `try { $z.Entries | ForEach-Object { $_.FullName } } finally { $z.Dispose() }`,
    60_000,
  )
  return out
    .split(/\r?\n/)
    .map((x) => x.trim().replace(/\\/g, '/'))
    .filter((x) => x && RUNNABLE.test(x))
}

function extractZip(zipPath: string, dest: string): Promise<string> {
  return powershell(`Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(dest)} -Force`)
}

/** Đường dẫn file bên trong zip, không cho thoát ra ngoài thư mục đích */
function safeJoin(root: string, rel: string): string | null {
  const p = path.resolve(root, rel.replace(/^[\\/]+/, ''))
  return p.startsWith(path.resolve(root) + path.sep) ? p : null
}

/** Tải file https (theo chuyển hướng), vừa tải vừa tính SHA-256 */
function download(url: string, dest: string, onProgress: (pct: number) => void, redirects = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('Chuyển hướng quá nhiều lần.'))
    const u = new URL(url)
    if (u.protocol !== 'https:' && !(DEV && u.protocol === 'http:')) return reject(new Error('Link tải phải là https.'))
    const mod = u.protocol === 'https:' ? https : http
    const req = mod.get(
      u,
      { headers: { 'User-Agent': 'MrThien-Studio', Accept: 'application/octet-stream' }, rejectUnauthorized: !INSECURE_TLS },
      (res) => {
        const code = res.statusCode ?? 0
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume()
          return resolve(download(new URL(res.headers.location, u).toString(), dest, onProgress, redirects + 1))
        }
        if (code !== 200) {
          res.resume()
          return reject(new Error(`Máy chủ trả về lỗi ${code} khi tải file.`))
        }
        const total = Number(res.headers['content-length'] || 0)
        let got = 0
        let lastPct = -1
        const h = crypto.createHash('sha256')
        const out = fs.createWriteStream(dest)
        res.on('data', (c: Buffer) => {
          h.update(c)
          got += c.length
          const pct = total ? Math.floor((got / total) * 100) : 0
          if (pct !== lastPct) onProgress((lastPct = pct))
        })
        res.pipe(out)
        out.on('finish', () => resolve(h.digest('hex')))
        out.on('error', reject)
        res.on('error', reject)
      },
    )
    req.setTimeout(60_000, () => req.destroy(new Error('Hết thời gian chờ khi tải file.')))
    req.on('error', reject)
  })
}

// ------------------------------------------------------------------ GitHub (phía Admin)

function githubRepo(): string | null {
  const m = getUpdateUrl()?.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download$/)
  return m ? `${m[1]}/${m[2]}` : null
}

async function ghJson<T>(method: string, url: string, token: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'MrThien-Studio',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: r.status, data: data as T }
}

function ghError(status: number, data: unknown): string {
  const msg = (data as { message?: string })?.message ?? ''
  if (status === 401) return 'Token GitHub không hợp lệ hoặc đã hết hạn.'
  if (status === 403 || status === 404) return `Token GitHub không có quyền ghi vào repo (cần "Contents: Read and write"). ${msg}`.trim()
  return `GitHub báo lỗi ${status}: ${msg}`
}

/** Đẩy 1 file lên release "tools" của repo phát hành, trả về link tải công khai */
async function uploadToGithub(file: string, onProgress: (pct: number) => void): Promise<Result<string>> {
  const token = db.get().githubToken
  if (!token) return fail('BAD_INPUT', 'Chưa nhập Token GitHub (Admin → Kho tool → Cài đặt đăng tool).')
  const repo = githubRepo()
  if (!repo) return fail('BAD_INPUT', 'Chưa cấu hình repo GitHub ("updateUrl" trong license-server.json).')

  let rel = await ghJson<{ id: number }>('GET', `${GH_API}/repos/${repo}/releases/tags/${TOOLS_TAG}`, token)
  if (rel.status === 404) {
    rel = await ghJson<{ id: number }>('POST', `${GH_API}/repos/${repo}/releases`, token, {
      tag_name: TOOLS_TAG,
      name: 'Kho tool (không xóa)',
      body: 'File tool do Admin đăng từ Mr.Thiên Studio. Đừng xóa release này — máy khách tải tool từ đây.',
      prerelease: true,
      make_latest: 'false',
    })
  }
  if (rel.status >= 300 || !rel.data?.id) return fail('FORBIDDEN', ghError(rel.status, rel.data))

  const safe = path.basename(file).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'tool'
  const name = `${crypto.randomBytes(4).toString('hex')}-${safe}`
  const size = fs.statSync(file).size
  const target = new URL(`${GH_UPLOAD}/repos/${repo}/releases/${rel.data.id}/assets?name=${encodeURIComponent(name)}`)

  return new Promise((resolve) => {
    const mod = target.protocol === 'https:' ? https : http
    const req = mod.request(
      target,
      {
        method: 'POST',
        rejectUnauthorized: !INSECURE_TLS,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'MrThien-Studio',
          'Content-Type': 'application/octet-stream',
          'Content-Length': size,
        },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (text += c))
        res.on('end', () => {
          let data: { browser_download_url?: string } | null = null
          try {
            data = JSON.parse(text)
          } catch {
            /* không phải JSON */
          }
          if ((res.statusCode ?? 0) >= 300 || !data?.browser_download_url) {
            resolve(fail('FORBIDDEN', ghError(res.statusCode ?? 0, data)))
          } else resolve({ ok: true, data: data.browser_download_url })
        })
      },
    )
    req.on('error', (e) => resolve(fail('NETWORK', `Không đẩy được file lên GitHub: ${e.message}`)))
    let sent = 0
    let last = -1
    const rs = fs.createReadStream(file)
    rs.on('data', (c) => {
      sent += c.length
      const pct = Math.floor((sent / (size || 1)) * 100)
      if (pct !== last) onProgress((last = pct))
    })
    rs.pipe(req)
  })
}

// ------------------------------------------------------------------ dịch vụ

class CatalogService {
  private downloading = new Map<string, number>()
  private installing = new Map<string, Promise<Result<ManagedInstall>>>()
  private onProgress: ProgressFn = () => undefined

  setProgressListener(fn: ProgressFn): void {
    this.onProgress = fn
  }

  get root(): string {
    return path.join(db.dataDir, 'managed_tools')
  }

  // ---------- Admin ----------

  hasGithubToken(): boolean {
    return !!db.get().githubToken
  }

  githubRepo(): string | null {
    return githubRepo()
  }

  setGithubToken(token: string | null): void {
    db.update((d) => (d.githubToken = token?.trim() || null))
  }

  /** Chuẩn bị file của Admin: tính hash, đẩy lên GitHub, lấy icon */
  async prepareUpload(
    id: string,
    file: string,
    entry: string | undefined,
  ): Promise<Result<{ fileUrl: string; fileName: string; fileSize: number; sha256: string; kind: 'exe' | 'zip'; entry: string; icon: string | null }>> {
    if (!fs.existsSync(file)) return fail('NOT_FOUND', 'Không tìm thấy file đã chọn.')
    const isZip = /\.zip$/i.test(file)
    if (!isZip && !RUNNABLE.test(file)) return fail('BAD_INPUT', 'Chỉ hỗ trợ file .exe, .bat, .cmd hoặc .zip.')
    const size = fs.statSync(file).size
    if (size > 2 * 1024 * 1024 * 1024 - 1) return fail('BAD_INPUT', 'File lớn hơn 2 GB — GitHub không nhận.')

    let icon: string | null = null
    let ent = ''
    if (isZip) {
      ent = (entry ?? '').replace(/\\/g, '/')
      const entries = await listZipEntries(file).catch(() => [] as string[])
      if (!entries.length) return fail('BAD_INPUT', 'File .zip không chứa file .exe / .bat / .cmd nào.')
      if (!entries.includes(ent)) return fail('BAD_INPUT', 'Hãy chọn file cần chạy bên trong .zip.')
      // Lấy icon từ file exe trong zip
      const tmp = path.join(app.getPath('temp'), `mrthien-icon-${crypto.randomBytes(4).toString('hex')}`)
      try {
        await extractZip(file, tmp)
        const exe = safeJoin(tmp, ent)
        if (exe && /\.exe$/i.test(exe)) icon = await launcher.extractIcon(exe)
      } catch {
        /* không lấy được icon cũng không sao */
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
    } else if (/\.exe$/i.test(file)) {
      icon = await launcher.extractIcon(file)
    }

    const sha256 = await sha256File(file, (p) => this.onProgress({ id, phase: 'hash', percent: p }))
    const up = await uploadToGithub(file, (p) => this.onProgress({ id, phase: 'upload', percent: p }))
    if (!up.ok) {
      this.onProgress({ id, phase: 'error', percent: 0, message: up.error })
      return up
    }
    this.onProgress({ id, phase: 'done', percent: 100 })
    return {
      ok: true,
      data: { fileUrl: up.data, fileName: path.basename(file), fileSize: size, sha256, kind: isZip ? 'zip' : 'exe', entry: ent, icon },
    }
  }

  // ---------- Khách ----------

  /** Gộp danh sách từ server với trạng thái cài đặt trên máy */
  states(tools: CatalogTool[]): CatalogToolState[] {
    const inst = db.get().managedTools
    const running = launcher.running()
    return tools.map((t) => {
      const i = inst[t.id]
      const dl = this.downloading.get(t.id)
      const installed = !!i && fs.existsSync(i.exePath)
      const status: CatalogToolState['status'] = !t.allowed
        ? 'locked'
        : dl !== undefined
          ? 'downloading'
          : !installed
            ? 'not_installed'
            : i.sha256 !== t.sha256
              ? 'outdated'
              : 'installed'
      return {
        ...t,
        status,
        installedVersion: installed ? i.version : null,
        progress: dl ?? 0,
        running: !!running[catalogRunId(t.id)],
      }
    })
  }

  /** Xóa bản đã tải của tool không còn trong kho */
  prune(tools: CatalogTool[]): void {
    const keep = new Set(tools.map((t) => t.id))
    const inst = db.get().managedTools
    for (const id of Object.keys(inst)) {
      if (keep.has(id) || launcher.running()[catalogRunId(id)]) continue
      try {
        fs.rmSync(path.join(this.root, id), { recursive: true, force: true })
      } catch {
        /* đang bị khóa: thử lần sau */
      }
      db.update((d) => delete d.managedTools[id])
    }
  }

  isInstalled(t: CatalogTool): boolean {
    const i = db.get().managedTools[t.id]
    return !!i && i.sha256 === t.sha256 && fs.existsSync(i.exePath)
  }

  /** Tải + kiểm tra + giải nén tool (gộp các lần gọi trùng) */
  install(t: CatalogTool): Promise<Result<ManagedInstall>> {
    const running = this.installing.get(t.id)
    if (running) return running
    const p = this.doInstall(t).finally(() => {
      this.installing.delete(t.id)
      this.downloading.delete(t.id)
    })
    this.installing.set(t.id, p)
    return p
  }

  private async doInstall(t: CatalogTool): Promise<Result<ManagedInstall>> {
    if (!t.allowed || !t.fileUrl) return fail('FORBIDDEN', `Tool "${t.name}" yêu cầu ${t.minPlanName ?? 'gói cao hơn'}.`)
    if (launcher.running()[catalogRunId(t.id)]) return fail('BAD_INPUT', `Hãy tắt "${t.name}" trước khi cập nhật.`)
    const base = path.join(this.root, t.id)
    const dir = path.join(base, `v${t.version}-${t.sha256.slice(0, 8)}`)
    // Expand-Archive chỉ nhận file có đuôi .zip
    const tmp = path.join(base, `download-${Date.now()}.${t.kind === 'zip' ? 'zip' : 'part'}`)
    fs.mkdirSync(base, { recursive: true })
    const progress = (phase: CatalogProgress['phase'], percent: number, message?: string) => {
      if (phase === 'download') this.downloading.set(t.id, percent)
      this.onProgress({ id: t.id, phase, percent, message })
    }
    progress('download', 0)
    try {
      const sha = await download(t.fileUrl, tmp, (p) => progress('download', p))
      if (sha !== t.sha256) throw new Error('File tải về không khớp mã kiểm tra (SHA-256) — có thể đã bị sửa hoặc tải lỗi.')
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      let exePath: string
      if (t.kind === 'zip') {
        progress('extract', 100)
        await extractZip(tmp, dir)
        const p = safeJoin(dir, t.entry)
        if (!p || !fs.existsSync(p)) throw new Error(`Không tìm thấy "${t.entry}" trong file .zip.`)
        exePath = p
      } else {
        exePath = path.join(dir, path.basename(t.fileName) || 'tool.exe')
        fs.renameSync(tmp, exePath)
      }
      const prev = db.get().managedTools[t.id]
      const rec: ManagedInstall = {
        version: t.version,
        sha256: t.sha256,
        dir,
        exePath,
        installedAt: Date.now(),
        runCount: prev?.runCount ?? 0,
        lastRunAt: prev?.lastRunAt ?? null,
      }
      db.update((d) => (d.managedTools[t.id] = rec))
      // Dọn các phiên bản cũ
      for (const name of fs.readdirSync(base)) {
        const full = path.join(base, name)
        if (full !== dir) fs.rmSync(full, { recursive: true, force: true })
      }
      db.log('tool', `Tải tool "${t.name}" (bản ${t.version}) từ kho`)
      progress('done', 100)
      return { ok: true, data: rec }
    } catch (e) {
      fs.rmSync(tmp, { force: true })
      fs.rmSync(dir, { recursive: true, force: true })
      const msg = (e as Error).message
      progress('error', 0, msg)
      return fail(/ENOTFOUND|ECONN|ETIMEDOUT|Hết thời gian|socket/i.test(msg) ? 'NETWORK' : 'SYSTEM', `Không tải được "${t.name}": ${msg}`)
    }
  }

  launch(t: CatalogTool): Result<number> {
    const i = db.get().managedTools[t.id]
    if (!i) return fail('NOT_FOUND', 'Tool chưa được tải về.')
    const r = launcher.launchFile(catalogRunId(t.id), t.name, i.exePath, t.args)
    if (r.ok) {
      db.update((d) => {
        const x = d.managedTools[t.id]
        if (x) {
          x.runCount += 1
          x.lastRunAt = Date.now()
        }
      })
    }
    return r
  }

  remove(id: string): void {
    fs.rmSync(path.join(this.root, id), { recursive: true, force: true })
    db.update((d) => delete d.managedTools[id])
  }
}

export const catalog = new CatalogService()
