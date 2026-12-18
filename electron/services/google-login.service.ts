/**
 * Tự động đăng nhập Google cho từng khung Google Flow nhúng (WebContentsView).
 *
 * Cách hoạt động:
 *  - Khi mở một profile chưa đăng nhập Google: chọn NGẪU NHIÊN một tài khoản Google
 *    đang bật do Admin lưu, rồi đăng nhập bằng **Chrome thật** (Google chặn đăng nhập
 *    trong Electron với thông báo "Trình duyệt hoặc ứng dụng này có thể không an toàn").
 *    Sau khi đăng nhập xong, cookie phiên được chuyển vào khung Flow nhúng.
 *  - Nếu máy chưa cài Chrome: quay lại cách cũ (bấm nút đăng nhập ngay trong khung Flow)
 *    và báo lỗi rõ ràng nếu Google chặn.
 *  - Profile đã có phiên Google thì giữ nguyên, không đăng nhập lại.
 */
import type { WebContents } from 'electron'
import type { FlowLoginState, GoogleAccount } from '../../shared/types'
import { db } from '../database/db'
import { chromeLogin, GOOGLE_AUTH_COOKIES, type ChromeLoginResult } from './chrome-login.service'
import { pickRandomGoogleAccount, recordGoogleAccountUse } from './google-accounts.service'
import { buildLaunchScript, buildLoginScript } from './google-login.scripts'
import { lic } from './license.provider'
import { currentTotpStep, totpCode } from './totp.service'

const TICK_MS = 1200
const ACTION_COOLDOWN_MS = 2200
/** Đủ thời gian cho đăng nhập qua Chrome (xếp hàng + captcha + xác minh thiết bị) */
const MAX_DURATION_MS = 600_000
const MAX_WAIT_TICKS = 25
/** Chờ tối đa chừng này kể từ lúc mở khung để danh sách tài khoản Google (online) kịp đồng bộ về */
const ACCOUNTS_GRACE_MS = 8000
const NO_ACCOUNT_MSG =
  'Chưa có tài khoản Google nào được bật. Vào Admin → Tài khoản Google để thêm email, mật khẩu (và khóa TOTP nếu có).'
const MAX_STEPS: Record<string, number> = { launch: 6, email: 4, password: 4, totp: 4, twofa: 8, chooser: 3, consent: 6 }
/** Chờ tối đa chừng này nhịp không thấy nút đăng nhập / form Google trên trang Flow => coi như đã có phiên đăng nhập */
const MAX_IDLE_TICKS = 6

type LoginStep = 'launch' | 'email' | 'password' | 'totp' | 'twofa' | 'chooser' | 'consent' | 'blocked' | 'wait'

interface ScriptResult {
  step: LoginStep
  submitted?: boolean
  reason?: string
}

interface Job {
  id: string
  wc: WebContents
  /** URL Flow của profile (dùng làm trang quay về sau khi đăng nhập Google) */
  flowUrl: string
  account: GoogleAccount | null
  startedAt: number
  cooldownUntil: number
  actions: number
  attempts: Record<string, number>
  busy: boolean
  done: boolean
  announced: boolean
  /** Đang mở Chrome thật để đăng nhập */
  chromeRunning: boolean
  /** Đã thử đăng nhập bằng Chrome (thành công / thất bại / máy chưa cài Chrome) */
  chromeTried: boolean
  /** Được phép đăng nhập ngay trong khung nhúng (khi không dùng được Chrome) */
  allowEmbedded: boolean
  timer: ReturnType<typeof setInterval> | null
  wake: () => void
}

type Listener = (s: FlowLoginState) => void

class GoogleLoginService {
  private jobs = new Map<string, Job>()
  /** Tài khoản Google đã dùng cho từng khung Flow (để công cụ bên trong dùng đúng cặp tài khoản) */
  private viewAccounts = new Map<string, GoogleAccount>()
  private listener: Listener = () => undefined

  /** Tài khoản Google đã gán cho khung Flow (nếu đã chọn trong phiên này) */
  accountFor(id: string): GoogleAccount | null {
    return this.viewAccounts.get(id) ?? null
  }

  private setAccount(job: Job, account: GoogleAccount): void {
    job.account = account
    this.viewAccounts.set(job.id, account)
  }

  onStatus(cb: Listener): void {
    this.listener = cb
  }

  private emit(s: FlowLoginState): void {
    try {
      this.listener(s)
    } catch {
      /* bỏ qua lỗi renderer */
    }
  }

  /** Bắt đầu theo dõi khung Flow vừa mở và tự đăng nhập Google nếu chưa có phiên */
  start(id: string, wc: WebContents, flowUrl: string): void {
    this.cancel(id)
    const job: Job = {
      id,
      wc,
      flowUrl,
      account: null,
      startedAt: Date.now(),
      cooldownUntil: Date.now() + 600,
      actions: 0,
      attempts: {},
      busy: false,
      done: false,
      announced: false,
      chromeRunning: false,
      chromeTried: false,
      allowEmbedded: false,
      timer: null,
      wake: () => undefined,
    }
    const wake = () => void this.tick(job)
    job.wake = wake
    wc.on('dom-ready', wake)
    wc.on('did-finish-load', wake)
    wc.on('did-navigate', wake)
    wc.on('did-navigate-in-page', wake)
    job.timer = setInterval(wake, TICK_MS)
    this.jobs.set(id, job)
    void this.bootstrap(job)
  }

  /** Hủy theo dõi (khi đóng khung Flow / xóa profile) */
  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (job) this.dispose(job)
    this.viewAccounts.delete(id)
  }

  private dispose(job: Job): void {
    if (job.done) return
    job.done = true
    if (job.timer) clearInterval(job.timer)
    job.timer = null
    try {
      if (!job.wc.isDestroyed()) {
        job.wc.removeListener('dom-ready', job.wake)
        job.wc.removeListener('did-finish-load', job.wake)
        job.wc.removeListener('did-navigate', job.wake)
        job.wc.removeListener('did-navigate-in-page', job.wake)
      }
    } catch {
      /* bỏ qua */
    }
    if (this.jobs.get(job.id) === job) this.jobs.delete(job.id)
  }

  private finish(job: Job, state: 'success' | 'error' | 'skipped', message: string): void {
    if (job.done) return
    const acc = job.account
    this.dispose(job)
    if (state === 'skipped') return
    const who = acc ? ` (${acc.email})` : ''
    if (state === 'success') {
      if (acc) recordGoogleAccountUse(acc.id, 'Thành công')
      db.log('chrome', `Tự động đăng nhập Google thành công${who}`)
      this.emit({ id: job.id, state, email: acc?.email, message })
    } else {
      if (acc && job.actions > 0) recordGoogleAccountUse(acc.id, `Lỗi: ${message}`)
      db.log('chrome', `Tự động đăng nhập Google thất bại${who}: ${message}`)
      this.emit({ id: job.id, state, email: acc?.email, message })
    }
  }

  /** Kiểm tra session của khung Flow đã có cookie đăng nhập Google chưa */
  private async hasGoogleSession(job: Job): Promise<boolean> {
    const cookies = await job.wc.session.cookies.get({})
    return cookies.some((c) => GOOGLE_AUTH_COOKIES.includes(c.name) && /(^|\.)google\.com$/i.test(c.domain || ''))
  }

  /** Chọn tài khoản Google đang bật; chờ thêm một chút để bản online kịp đồng bộ danh sách */
  private async pickAccount(job: Job): Promise<GoogleAccount | null> {
    // Tự đồng bộ danh sách từ server (online) thay vì phụ thuộc vào thứ tự gọi flow:open
    try {
      await lic().syncGoogleAccounts()
    } catch {
      /* lỗi mạng: dùng danh sách đã lưu */
    }
    for (;;) {
      if (job.done) return null
      const acc = pickRandomGoogleAccount(lic().googleAccountsForLogin())
      if (acc) return acc
      if (Date.now() - job.startedAt >= ACCOUNTS_GRACE_MS) return null
      await new Promise<void>((r) => setTimeout(r, 500))
    }
  }

  /** Chạy ngay khi mở khung: nếu chưa có phiên Google thì đăng nhập bằng Chrome thật */
  private async bootstrap(job: Job): Promise<void> {
    if (job.done) return
    try {
      if (await this.hasGoogleSession(job)) return
    } catch {
      /* không đọc được cookie: vẫn thử đăng nhập */
    }
    const account = await this.pickAccount(job)
    if (job.done) return
    if (!account) {
      this.finish(job, 'error', NO_ACCOUNT_MSG)
      return
    }
    this.setAccount(job, account)
    await this.runChromeLogin(job, account)
  }

  /** Đăng nhập bằng Chrome thật rồi chuyển cookie vào khung Flow */
  private async runChromeLogin(job: Job, account: GoogleAccount): Promise<void> {
    if (job.done || job.chromeRunning || job.chromeTried) return
    job.chromeTried = true
    job.chromeRunning = true
    this.emit({ id: job.id, state: 'running', email: account.email, message: 'Đang đăng nhập Google qua Chrome…' })
    let result: ChromeLoginResult
    try {
      result = await chromeLogin.loginForProfile(job.id, account, job.flowUrl, (message) => {
        if (!job.done) this.emit({ id: job.id, state: 'running', email: account.email, message })
      })
    } catch (e) {
      result = { ok: false, message: `Đăng nhập Google bằng Chrome thất bại: ${(e as Error).message}` }
    } finally {
      job.chromeRunning = false
    }
    if (job.done) return
    if (result.ok) {
      job.actions += 1
      try {
        await job.wc.loadURL(job.flowUrl)
      } catch {
        /* khung có thể đã đóng */
      }
      this.finish(job, 'success', result.message)
      return
    }
    if (result.fallback) {
      // Máy chưa cài Chrome: quay lại cách đăng nhập trong khung nhúng
      job.allowEmbedded = true
      job.cooldownUntil = Date.now() + 800
      return
    }
    this.finish(job, 'error', result.message)
  }

  private async tick(job: Job): Promise<void> {
    if (job.done || job.busy || job.chromeRunning) return
    const wc = job.wc
    if (wc.isDestroyed()) {
      this.finish(job, 'error', 'Khung Flow đã đóng.')
      return
    }
    const now = Date.now()
    if (now - job.startedAt > MAX_DURATION_MS) {
      this.finish(job, 'error', 'Hết thời gian tự động đăng nhập Google. Hãy đăng nhập thủ công trong khung Flow.')
      return
    }
    if (now < job.cooldownUntil) return
    let url = ''
    try {
      url = wc.getURL()
    } catch {
      return
    }
    if (!/^https?:\/\//i.test(url)) return
    let host = ''
    try {
      host = new URL(url).hostname.toLowerCase()
    } catch {
      return
    }
    if (host !== 'accounts.google.com') {
      // Đã điền form Google xong và rời trang đăng nhập => vừa đăng nhập thành công
      if (job.actions > 0) {
        this.finish(job, 'success', 'Đã đăng nhập Google.')
        return
      }
      // Chưa đăng nhập: Flow mở trang giới thiệu flow.google.com/about chứ không tự chuyển sang Google Login.
      if (!/(^|\.)(flow\.google\.com|labs\.google)$/.test(host)) {
        this.finish(job, 'skipped', '')
        return
      }
      // Trang Flow: nếu đang chờ/đã dùng Chrome để đăng nhập thì không bấm gì thêm
      if (!job.allowEmbedded) {
        if (job.account) return
        if (now - job.startedAt < ACCOUNTS_GRACE_MS) return
        this.finish(job, 'skipped', '')
        return
      }
      // Máy chưa cài Chrome: bấm nút "Tạo bằng Google Flow" để sang trang đăng nhập Google (best-effort)
      if (!job.account) {
        const picked = pickRandomGoogleAccount(lic().googleAccountsForLogin())
        if (!picked) {
          if (now - job.startedAt < ACCOUNTS_GRACE_MS) return
          this.finish(job, 'skipped', '')
          return
        }
        this.setAccount(job, picked)
      }
      job.busy = true
      try {
        const res = (await wc.executeJavaScript(buildLaunchScript(), true)) as { clicked?: boolean } | null
        if (job.done) return
        if (res?.clicked) {
          job.attempts.launch = (job.attempts.launch ?? 0) + 1
          job.attempts._idle = 0
          job.cooldownUntil = Date.now() + ACTION_COOLDOWN_MS
          if (job.attempts.launch > (MAX_STEPS.launch ?? 6)) {
            this.finish(job, 'error', 'Không mở được trang đăng nhập Google từ trang Flow. Hãy thử đăng nhập thủ công.')
          }
        } else {
          // Không có nút đăng nhập / không phải trang giới thiệu => nhiều khả năng profile đã có phiên Google sẵn
          job.attempts._idle = (job.attempts._idle ?? 0) + 1
          job.cooldownUntil = Date.now() + 1200
          if (job.attempts._idle > MAX_IDLE_TICKS) this.finish(job, 'skipped', '')
        }
      } catch {
        /* Trang đang chuyển hướng hoặc chưa sẵn sàng: thử lại ở nhịp sau */
      } finally {
        job.busy = false
      }
      return
    }
    let account = job.account
    if (!account) {
      const picked = pickRandomGoogleAccount(lic().googleAccountsForLogin())
      if (!picked) {
        // Có thể bản online chưa kịp đồng bộ danh sách: chờ thêm một chút; quá hạn báo rõ thiếu tài khoản
        if (now - job.startedAt < ACCOUNTS_GRACE_MS) return
        this.finish(job, 'error', NO_ACCOUNT_MSG)
        return
      }
      this.setAccount(job, picked)
      account = picked
    }
    job.busy = true
    try {
      let code = ''
      if (account.totpSecret) {
        try {
          code = totpCode(account.totpSecret, currentTotpStep())
        } catch {
          code = ''
        }
      }
      const res = (await wc.executeJavaScript(buildLoginScript(account.email, account.password, code), true)) as
        | ScriptResult
        | null
      if (job.done) return
      const step = res?.step ?? 'wait'
      if (step === 'blocked') {
        const reason = res?.reason || 'Google chặn đăng nhập tự động.'
        // Google chặn trình duyệt nhúng: thử đăng nhập bằng Chrome thật (nếu chưa thử)
        if (!job.chromeTried && /không an toàn|not be secure|từ chối đăng nhập tự động/i.test(reason)) {
          job.busy = false
          void this.runChromeLogin(job, account)
          return
        }
        if (job.chromeTried && /không an toàn|not be secure|từ chối đăng nhập tự động/i.test(reason)) {
          this.finish(
            job,
            'error',
            'Google chặn đăng nhập trong trình duyệt nhúng. Hãy cài Google Chrome trên máy để app tự đăng nhập, hoặc đăng nhập thủ công trong khung Flow.',
          )
          return
        }
        this.finish(job, 'error', reason)
        return
      }
      if (step === 'wait') {
        job.attempts._wait = (job.attempts._wait ?? 0) + 1
        if (job.attempts._wait > MAX_WAIT_TICKS) {
          this.finish(job, 'error', 'Không tìm thấy ô đăng nhập Google (giao diện Google có thể đã thay đổi).')
        }
        return
      }
      job.attempts[step] = (job.attempts[step] ?? 0) + 1
      job.actions += 1
      if (!res?.submitted) {
        job.cooldownUntil = Date.now() + 800
      } else {
        job.cooldownUntil = Date.now() + (step === 'email' || step === 'password' || step === 'totp' ? ACTION_COOLDOWN_MS : 1500)
      }
      if (!job.announced) {
        job.announced = true
        this.emit({ id: job.id, state: 'running', email: account.email, message: 'Đang tự động đăng nhập Google…' })
      }
      const max = MAX_STEPS[step] ?? 4
      if (job.attempts[step] > max) {
        const label =
          step === 'email'
            ? 'nhập email'
            : step === 'password'
              ? 'nhập mật khẩu'
              : step === 'totp'
                ? 'xác thực 2 lớp (TOTP)'
                : step === 'twofa'
                  ? 'chọn phương thức xác thực 2 lớp'
                  : 'xác nhận'
        this.finish(job, 'error', `Không vượt qua được bước ${label} của Google. Hãy đăng nhập thủ công trong khung Flow.`)
      }
    } catch {
      /* Trang đang chuyển hướng hoặc chưa sẵn sàng: thử lại ở nhịp sau */
    } finally {
      job.busy = false
    }
  }
}

export const googleLogin = new GoogleLoginService()
