/**
 * Đăng nhập Google bằng **Chrome thật** rồi chuyển cookie phiên vào khung Flow nhúng.
 *
 * Vì sao cần: Google chặn đăng nhập từ trình duyệt nhúng/Electron với thông báo
 * "Trình duyệt hoặc ứng dụng này có thể không an toàn". Chrome thật thì được Google tin cậy.
 *
 * Cách làm:
 *  1. Mở chrome.exe với `--remote-debugging-pipe` + thư mục dữ liệu riêng của profile
 *     (giữ lại giữa các lần => Google nhớ thiết bị, lần sau đăng nhập nhanh hơn).
 *  2. Điều khiển Chrome qua CDP: mở trang đăng nhập Google, tự điền email → mật khẩu → TOTP.
 *  3. Khi Google chuyển về Google Flow: lấy toàn bộ cookie (Network.getAllCookies)
 *     và ghi vào session `persist:flow-<id>` của khung Flow nhúng.
 *  4. Đóng Chrome. Khung Flow tải lại là đã đăng nhập.
 *
 * Cửa sổ Chrome được hiển thị để người dùng có thể xử lý captcha / xác minh thiết bị nếu Google yêu cầu.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import fs from 'node:fs'
import path from 'node:path'
import { session } from 'electron'
import type { GoogleAccount } from '../../shared/types'
import { db } from '../database/db'
import { chrome } from './chrome.service'
import { buildLoginScript } from './google-login.scripts'
import { killTree } from './launcher.service'
import { currentTotpStep, totpCode } from './totp.service'

/** Tên các cookie cho biết đã có phiên đăng nhập Google */
export const GOOGLE_AUTH_COOKIES = ['SID', '__Secure-1PSID', 'SAPISID', '__Secure-3PSID']

const LOGIN_TIMEOUT_MS = 180_000
const POLL_MS = 1400
const STARTUP_MS = 900
const CHROME_ARGS = [
  '--remote-debugging-pipe',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-blink-features=AutomationControlled',
  '--exclude-switches=enable-automation',
  '--disable-features=Translate',
  '--hide-crash-restore-bubble',
  '--window-size=1080,860',
  '--window-position=90,60',
  '--lang=vi',
]

interface ChromeCookie {
  name?: string
  value?: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  expires?: number
  session?: boolean
  sameSite?: string
}

interface CdpMessage {
  id?: number
  result?: unknown
  error?: { message?: string }
}

interface CdpWaiter {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface ChromeLoginResult {
  ok: boolean
  /** Chưa dùng được Chrome (chưa cài / lỗi khởi động) => thử cách cũ trong khung nhúng */
  fallback?: boolean
  message: string
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Giao tiếp Chrome DevTools Protocol qua pipe (fd 3 = gửi, fd 4 = nhận, JSON cách nhau bởi \0) */
class CdpPipe {
  private buf = ''
  private seq = 1
  private waiting = new Map<number, CdpWaiter>()

  constructor(private readonly child: ChildProcess) {
    const out = child.stdio[4] as Readable | null
    if (!out) throw new Error('Không mở được kênh điều khiển Chrome.')
    out.on('data', (chunk: Buffer | string) => this.onData(chunk.toString()))
    child.once('exit', () => this.failAll('Cửa sổ Chrome đã đóng.'))
    child.once('error', (e) => this.failAll(`Không chạy được Chrome: ${e.message}`))
  }

  private failAll(message: string): void {
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer)
      w.reject(new Error(message))
    }
    this.waiting.clear()
  }

  private onData(chunk: string): void {
    this.buf += chunk
    let i = this.buf.indexOf('\0')
    while (i >= 0) {
      const raw = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 1)
      i = this.buf.indexOf('\0')
      if (!raw.trim()) continue
      let msg: CdpMessage
      try {
        msg = JSON.parse(raw) as CdpMessage
      } catch {
        continue
      }
      if (typeof msg.id !== 'number') continue
      const w = this.waiting.get(msg.id)
      if (!w) continue
      this.waiting.delete(msg.id)
      clearTimeout(w.timer)
      if (msg.error) w.reject(new Error(msg.error.message || 'Lỗi Chrome DevTools Protocol.'))
      else w.resolve(msg.result)
    }
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    const input = this.child.stdio[3] as Writable | null
    if (!input || input.destroyed) return Promise.reject(new Error('Cửa sổ Chrome đã đóng.'))
    const id = this.seq++
    const msg = sessionId ? { id, method, params, sessionId } : { id, method, params }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`Chrome không phản hồi (${method}).`))
      }, 30_000)
      this.waiting.set(id, { resolve, reject, timer })
      input.write(JSON.stringify(msg) + '\0')
    })
  }
}

class ChromeLoginService {
  /** Hàng đợi: chỉ mở 1 cửa sổ Chrome tại một thời điểm để không làm rối màn hình */
  private queue: Promise<void> = Promise.resolve()

  /** Đăng nhập bằng Chrome thật rồi nhập cookie vào session của profile */
  loginForProfile(
    profileId: string,
    account: GoogleAccount,
    flowUrl: string,
    onProgress?: (message: string) => void,
  ): Promise<ChromeLoginResult> {
    const run = () => this.run(profileId, account, flowUrl, onProgress)
    const task = this.queue.then(run, run)
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  /** Xóa dữ liệu Chrome dùng để đăng nhập của profile (khi xóa profile) */
  clear(profileId: string): void {
    try {
      fs.rmSync(this.userDataDir(profileId), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    } catch {
      /* đang bị giữ: dọn lần sau */
    }
  }

  private userDataDir(profileId: string): string {
    return path.join(db.dataDir, 'chrome_login', profileId)
  }

  private async run(
    profileId: string,
    account: GoogleAccount,
    flowUrl: string,
    onProgress?: (message: string) => void,
  ): Promise<ChromeLoginResult> {
    const exe = chrome.resolvePath()
    if (!exe) {
      return {
        ok: false,
        fallback: true,
        message: 'Chưa tìm thấy Google Chrome trên máy nên không thể đăng nhập tự động.',
      }
    }
    const userDataDir = this.userDataDir(profileId)
    try {
      fs.mkdirSync(userDataDir, { recursive: true })
    } catch {
      return { ok: false, fallback: true, message: 'Không tạo được thư mục dữ liệu Chrome để đăng nhập.' }
    }

    let child: ChildProcess
    try {
      child = spawn(exe, [...CHROME_ARGS, `--user-data-dir=${userDataDir}`, 'about:blank'], {
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
        windowsHide: false,
      })
    } catch (e) {
      return { ok: false, fallback: true, message: `Không mở được Chrome: ${(e as Error).message}` }
    }

    const cdp = new CdpPipe(child)
    const cleanup = async () => {
      try {
        child.kill()
      } catch {
        /* bỏ qua */
      }
      if (child.pid) await killTree(child.pid).catch(() => undefined)
    }

    try {
      await sleep(STARTUP_MS)
      const target = (await cdp.send('Target.createTarget', { url: 'about:blank' })) as { targetId?: string }
      if (!target?.targetId) return { ok: false, message: 'Không mở được tab Chrome để đăng nhập.' }
      const attached = (await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: true })) as {
        sessionId?: string
      }
      const sid = attached?.sessionId
      if (!sid) return { ok: false, message: 'Không điều khiển được tab Chrome để đăng nhập.' }
      await cdp.send('Page.enable', {}, sid)
      await cdp.send('Runtime.enable', {}, sid)
      await cdp.send('Network.enable', {}, sid)

      const loginUrl = `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(flowUrl)}`
      await cdp.send('Page.navigate', { url: loginUrl }, sid)

      const deadline = Date.now() + LOGIN_TIMEOUT_MS
      let captchaNotified = false
      while (Date.now() < deadline) {
        await sleep(POLL_MS)
        const where = (await this.evaluate(
          cdp,
          sid,
          `JSON.stringify({ href: location.href, title: document.title })`,
        )) as string | null
        if (!where) continue
        let info: { href?: string } = {}
        try {
          info = JSON.parse(where) as { href?: string }
        } catch {
          continue
        }
        const href = info.href || ''
        let host = ''
        try {
          host = new URL(href).hostname.toLowerCase()
        } catch {
          continue
        }
        // Đã rời trang đăng nhập Google => đăng nhập xong (Google chuyển về Flow)
        if (host && host !== 'accounts.google.com') {
          await sleep(1200)
          const res = (await cdp.send('Network.getAllCookies', {}, sid)) as { cookies?: ChromeCookie[] }
          const imported = await this.importCookies(profileId, res.cookies ?? [])
          if (imported > 0) {
            return {
              ok: true,
              message: `Đã đăng nhập Google (${account.email}) và chuyển phiên vào tool.`,
            }
          }
          return { ok: false, message: 'Đăng nhập Google xong nhưng không lấy được cookie phiên. Hãy thử lại.' }
        }

        let code = ''
        if (account.totpSecret) {
          try {
            code = totpCode(account.totpSecret, currentTotpStep())
          } catch {
            code = ''
          }
        }
        const raw = (await this.evaluate(cdp, sid, buildLoginScript(account.email, account.password, code))) as
          | { step?: string; submitted?: boolean; reason?: string }
          | null
        if (!raw) continue
        if (raw.step === 'blocked') {
          const reason = raw.reason || 'Google chặn đăng nhập tự động.'
          // Captcha: để người dùng xử lý trong cửa sổ Chrome đang mở rồi tiếp tục chờ
          if (/captcha|xác minh/i.test(reason)) {
            if (!captchaNotified) {
              captchaNotified = true
              onProgress?.('Google yêu cầu xác minh — hãy hoàn tất trong cửa sổ Chrome vừa mở.')
            }
            continue
          }
          return { ok: false, message: reason }
        }
      }
      return {
        ok: false,
        message: 'Hết thời gian đăng nhập Google bằng Chrome. Hãy thử mở lại profile hoặc đăng nhập thủ công.',
      }
    } catch (e) {
      return { ok: false, message: `Đăng nhập Google bằng Chrome thất bại: ${(e as Error).message}` }
    } finally {
      await cleanup()
    }
  }

  private async evaluate(cdp: CdpPipe, sessionId: string, expression: string): Promise<unknown> {
    const res = (await cdp.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    )) as { result?: { value?: unknown } } | undefined
    return res?.result?.value ?? null
  }

  /** Ghi cookie lấy từ Chrome vào session của khung Flow nhúng */
  private async importCookies(profileId: string, cookies: ChromeCookie[]): Promise<number> {
    const ses = session.fromPartition(`persist:flow-${profileId}`)
    let imported = 0
    for (const c of cookies) {
      try {
        if (!c.name || !c.domain) continue
        const host = c.domain.replace(/^\./, '')
        if (!host) continue
        const cookiePath = c.path && c.path.startsWith('/') ? c.path : '/'
        const secure = c.secure !== false
        const details: Electron.CookiesSetDetails = {
          url: `${secure ? 'https' : 'http'}://${host}${cookiePath}`,
          name: c.name,
          value: c.value ?? '',
          path: cookiePath,
          secure,
          httpOnly: !!c.httpOnly,
          sameSite:
            c.sameSite === 'Strict'
              ? 'strict'
              : c.sameSite === 'Lax'
                ? 'lax'
                : c.sameSite === 'None'
                  ? 'no_restriction'
                  : 'unspecified',
        }
        // Cookie __Host- bắt buộc không có domain; cookie thường giữ nguyên domain của Chrome
        if (!c.name.startsWith('__Host-')) details.domain = c.domain
        if (!c.session && typeof c.expires === 'number' && c.expires > 0) details.expirationDate = c.expires
        await ses.cookies.set(details)
        imported += 1
      } catch {
        /* cookie lỗi/không hợp lệ: bỏ qua */
      }
    }
    return imported
  }
}

export const chromeLogin = new ChromeLoginService()
