/**
 * Tự động đăng nhập màn hình "XÁC THỰC TRUY CẬP" của công cụ bên trong Google Flow.
 *
 * Công cụ chạy trong iframe cross-origin (SafeContentFrame `*.scf.usercontent.goog`) nên
 * trang Flow bên ngoài không đọc/điền được form. Main process thì tiếp cận được từng frame
 * qua `webContents.mainFrame.framesInSubtree`:
 *  - Tìm frame có form 2 ô (TÊN ĐĂNG NHẬP + MẬT KHẨU) và nút "ĐĂNG NHẬP".
 *  - Điền tên/mật khẩu công cụ lấy từ tài khoản Admin đã cấu hình (ưu tiên tài khoản Google
 *    đã dùng cho khung Flow; nếu tài khoản đó để trống phần công cụ thì tìm tài khoản có
 *    cấu hình tài khoản công cụ; cuối cùng mới dùng email/mật khẩu Google).
 *  - Bấm "ĐĂNG NHẬP"; nếu form biến mất => thành công, nếu hiện dòng lỗi đỏ => báo lỗi.
 *  - Không bấm "TRẢI NGHIỆM BẢN DEMO"; không lặp vô hạn khi sai tài khoản.
 */
import type { WebContents, WebFrameMain } from 'electron'
import type { FlowLoginState, GoogleAccount } from '../../shared/types'
import { db } from '../database/db'
import { pickRandomGoogleAccount, recordGoogleAccountUse } from './google-accounts.service'
import { googleLogin } from './google-login.service'
import { lic } from './license.provider'

const TICK_MS = 1500
/** Chờ tối đa cho một lần bấm ĐĂNG NHẬP (fetch users.json rồi kiểm tra phiên) */
const SUBMIT_TIMEOUT_MS = 12_000
const MAX_ATTEMPTS = 2
/** Form phải biến mất liên tục đủ lâu (sau khi bấm) mới coi là đăng nhập thành công */
const SUCCESS_CONFIRM_TICKS = 3
const MIN_SUCCESS_WAIT_MS = 2500
/** Số nhịp không thấy form sau khi bấm trước khi coi như đăng nhập thành công */
const MAX_ACCOUNT_SYNC_GRACE_MS = 8000
const NO_ACCOUNT_MSG =
  'Chưa có tài khoản nào được bật trong Admin → Tài khoản Google. Hãy thêm tài khoản Google (và tên/mật khẩu công cụ nếu khác).'
const NO_CREDENTIAL_MSG =
  'Chưa có tên/mật khẩu công cụ. Vào Admin → Tài khoản Google để nhập "Tài khoản công cụ".'

/** Script dò form đăng nhập công cụ trong một frame bất kỳ (thường là iframe scf.usercontent.goog) */
function buildDetectScript(): string {
  return `(() => {
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
  if (inputs.length < 2) return { found: false };
  const pass = inputs.find((i) => i.type === 'password');
  const user =
    inputs.find((i) => i !== pass && /đăng nhập|username|tài khoản|login|user/i.test((i.placeholder || '') + ' ' + (i.name || '') + ' ' + (i.getAttribute('aria-label') || ''))) ||
    inputs.find((i) => i !== pass && (i.type === 'text' || i.type === 'email' || !i.type));
  if (!user || !pass) return { found: false };
  const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(visible);
  const btn = buttons.find((b) => / ĐĂNG NHẬP|^ĐĂNG NHẬP|SIGN IN|LOGIN/i.test(textOf(b) || (b.value || '')));
  const errEl = Array.from(document.querySelectorAll('p.text-red-500, [class*="text-red-"]')).find((el) => visible(el) && textOf(el));
  const bodyText = textOf(document.body);
  const errText = (errEl && textOf(errEl)) || (/(Sai tên đăng nhập hoặc mật khẩu|mật khẩu không đúng|incorrect password|invalid username)/i.test(bodyText) ? (bodyText.match(/(Sai tên đăng nhập hoặc mật khẩu|mật khẩu không đúng|incorrect password|invalid username)[^.!?]*[.!?]?/i) || [''])[0] : '');
  return {
    found: true,
    hasButton: !!btn,
    buttonDisabled: btn ? !!btn.disabled : true,
    filledUser: String(user.value || ''),
    filledPass: String(pass.value || ''),
    error: (errText || '').slice(0, 200),
  };
})()`
}

/** Script điền tài khoản công cụ và bấm nút ĐĂNG NHẬP (chờ React cập nhật trạng thái nút) */
function buildFillScript(username: string, password: string): string {
  const params = JSON.stringify({ username, password })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `(async () => {
  const P = ${params};
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
  const pass = inputs.find((i) => i.type === 'password');
  const user =
    inputs.find((i) => i !== pass && /đăng nhập|username|tài khoản|login|user/i.test((i.placeholder || '') + ' ' + (i.name || '') + ' ' + (i.getAttribute('aria-label') || ''))) ||
    inputs.find((i) => i !== pass && (i.type === 'text' || i.type === 'email' || !i.type));
  if (!user || !pass) return { clicked: false, reason: 'no-input' };
  const setVal = (el, value) => {
    try { el.focus(); } catch {}
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value })); }
    catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (user.value !== P.username) setVal(user, P.username);
  if (pass.value !== P.password) setVal(pass, P.password);
  await new Promise((r) => setTimeout(r, 400));
  const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(visible);
  const btn = buttons.find((b) => / ĐĂNG NHẬP|^ĐĂNG NHẬP|SIGN IN|LOGIN/i.test(textOf(b) || (b.value || '')));
  if (!btn) return { clicked: false, reason: 'no-button' };
  if (btn.disabled) return { clicked: false, reason: 'disabled' };
  try { btn.scrollIntoView({ block: 'center' }); } catch {}
  try { btn.click(); return { clicked: true }; } catch { return { clicked: false, reason: 'click-failed' }; }
})()`
}

interface DetectResult {
  found: boolean
  hasButton?: boolean
  buttonDisabled?: boolean
  filledUser?: string
  filledPass?: string
  error?: string
}

interface FillResult {
  clicked: boolean
  reason?: string
}

interface ToolCredentials {
  account: GoogleAccount
  username: string
  password: string
}

interface Job {
  id: string
  wc: WebContents
  timer: ReturnType<typeof setInterval> | null
  wake: () => void
  busy: boolean
  /** URL trang chính lúc bắt đầu theo dõi (để phát hiện đổi trang/tải lại) */
  pageUrl: string
  /** Đã xong (thành công / thất bại) cho lần tải trang này */
  done: boolean
  announced: boolean
  submitted: boolean
  submitAt: number
  attempts: number
  lastFillAt: number
  noFormTicks: number
  creds: ToolCredentials | null
  credsResolved: boolean
  accountsSynced: boolean
  accountWaitSince: number
  errorNotified: boolean
}

type Listener = (s: FlowLoginState) => void

class ToolLoginService {
  private jobs = new Map<string, Job>()
  private listener: Listener = () => undefined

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

  /** Bắt đầu theo dõi một khung Flow đã mở */
  start(id: string, wc: WebContents): void {
    this.cancel(id)
    const job: Job = {
      id,
      wc,
      timer: null,
      wake: () => undefined,
      busy: false,
      pageUrl: '',
      done: false,
      announced: false,
      submitted: false,
      submitAt: 0,
      attempts: 0,
      lastFillAt: 0,
      noFormTicks: 0,
      creds: null,
      credsResolved: false,
      accountsSynced: false,
      accountWaitSince: 0,
      errorNotified: false,
    }
    const wake = () => void this.tick(job)
    const onDomReady = () => {
      // Trang chính tải lại (kể cả cùng URL) => cho phép tự đăng nhập lại từ đầu
      job.pageUrl = ''
      this.syncPage(job)
      wake()
    }
    job.wake = wake
    wc.on('dom-ready', onDomReady)
    wc.on('did-finish-load', wake)
    wc.on('did-navigate', wake)
    wc.on('did-navigate-in-page', wake)
    // Lưu handler để gỡ khi hủy
    ;(job as Job & { onDomReady?: () => void }).onDomReady = onDomReady
    job.timer = setInterval(wake, TICK_MS)
    this.jobs.set(id, job)
  }

  /** Dừng theo dõi (khi đóng khung Flow / xóa dữ liệu profile) */
  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    if (job.timer) clearInterval(job.timer)
    job.timer = null
    try {
      if (!job.wc.isDestroyed()) {
        const onDomReady = (job as Job & { onDomReady?: () => void }).onDomReady
        if (onDomReady) job.wc.removeListener('dom-ready', onDomReady)
        job.wc.removeListener('did-finish-load', job.wake)
        job.wc.removeListener('did-navigate', job.wake)
        job.wc.removeListener('did-navigate-in-page', job.wake)
      }
    } catch {
      /* bỏ qua */
    }
    this.jobs.delete(id)
  }

  private resetForPage(job: Job): void {
    job.pageUrl = job.wc.isDestroyed() ? '' : job.wc.getURL()
    job.done = false
    job.announced = false
    job.submitted = false
    job.submitAt = 0
    job.attempts = 0
    job.lastFillAt = 0
    job.noFormTicks = 0
    job.creds = null
    job.credsResolved = false
    job.accountWaitSince = 0
    job.errorNotified = false
  }

  private syncPage(job: Job): void {
    if (job.wc.isDestroyed()) return
    let u = ''
    try {
      u = job.wc.getURL()
    } catch {
      return
    }
    if (u !== job.pageUrl) this.resetForPage(job)
  }

  private finish(job: Job, state: 'success' | 'error', message: string): void {
    if (job.done) return
    job.done = true
    const username = job.creds?.username ?? ''
    const acc = job.creds?.account
    if (state === 'success') {
      if (acc) recordGoogleAccountUse(acc.id, 'Thành công (công cụ)')
      db.log('chrome', `Tự động đăng nhập công cụ thành công${username ? ` (${username})` : ''}`)
      this.emit({ id: job.id, kind: 'tool', state, email: username || undefined, message })
    } else {
      if (acc) recordGoogleAccountUse(acc.id, `Lỗi công cụ: ${message}`)
      db.log('chrome', `Tự động đăng nhập công cụ thất bại${username ? ` (${username})` : ''}: ${message}`)
      this.emit({ id: job.id, kind: 'tool', state, email: username || undefined, message })
    }
  }

  private async syncAccounts(job: Job): Promise<void> {
    if (job.accountsSynced) return
    job.accountsSynced = true
    try {
      await lic().syncGoogleAccounts()
    } catch {
      /* lỗi mạng: dùng danh sách đã lưu */
    }
  }

  private resolveCreds(job: Job): ToolCredentials | null {
    const viewAcc = googleLogin.accountFor(job.id)
    const all = lic().googleAccountsForLogin()
    const hasToolFields = (a: GoogleAccount) => !!((a.toolUsername ?? '').trim() || (a.toolPassword ?? ''))
    const source = (viewAcc && hasToolFields(viewAcc) ? viewAcc : all.find(hasToolFields)) ?? viewAcc ?? pickRandomGoogleAccount(all)
    if (!source) return null
    const username = ((source.toolUsername ?? '').trim() || source.email || '').trim()
    const password = source.toolPassword || source.password || ''
    if (!username || !password) return null
    return { account: source, username, password }
  }

  /** Các frame con có thể chứa form công cụ (bỏ qua frame Google/Flow chính) */
  private candidateFrames(wc: WebContents): WebFrameMain[] {
    let frames: WebFrameMain[] = []
    try {
      frames = wc.mainFrame.framesInSubtree
    } catch {
      return []
    }
    const out: WebFrameMain[] = []
    for (const f of frames) {
      try {
        if (f === wc.mainFrame || f.isDestroyed() || f.detached) continue
        const u = f.url || ''
        if (/^https?:\/\/(accounts\.google\.com|ogs\.google\.com|www\.google\.com|flow\.google\.com)/i.test(u)) continue
        if (/usercontent\.goog|usercontent\.google|^blob:|^about:blank/i.test(u) || !u) out.push(f)
      } catch {
        /* frame đã bị hủy */
      }
    }
    return out
  }

  private async detect(frame: WebFrameMain): Promise<DetectResult | null> {
    try {
      const res = (await frame.executeJavaScript(buildDetectScript(), false)) as DetectResult | null
      return res && typeof res === 'object' ? res : null
    } catch {
      return null
    }
  }

  private async tick(job: Job): Promise<void> {
    if (job.busy) return
    const wc = job.wc
    if (wc.isDestroyed()) {
      this.cancel(job.id)
      return
    }
    this.syncPage(job)
    if (job.done) return

    let host = ''
    try {
      host = new URL(job.pageUrl).hostname.toLowerCase()
    } catch {
      return
    }
    if (host !== 'flow.google.com' && host !== 'labs.google' && !host.endsWith('.flow.google.com')) return

    const frames = this.candidateFrames(wc)
    if (!frames.length) return

    job.busy = true
    try {
      // Chưa có tài khoản (online chưa kịp đồng bộ): chờ thêm một chút
      if (!job.credsResolved && !lic().googleAccountsForLogin().length) {
        if (!job.accountWaitSince) job.accountWaitSince = Date.now()
        await this.syncAccounts(job)
        if (!lic().googleAccountsForLogin().length && Date.now() - job.accountWaitSince < MAX_ACCOUNT_SYNC_GRACE_MS) return
      }

      let hit: { frame: WebFrameMain; det: DetectResult } | null = null
      for (const f of frames) {
        const det = await this.detect(f)
        if (det?.found) {
          hit = { frame: f, det }
          break
        }
      }

      if (!hit) {
        // Không còn form đăng nhập: nếu vừa bấm ĐĂNG NHẬP => công cụ đã vào màn hình chính
        if (job.submitted) {
          job.noFormTicks += 1
          const waited = Date.now() - job.submitAt
          if (
            waited >= MIN_SUCCESS_WAIT_MS &&
            (job.noFormTicks >= SUCCESS_CONFIRM_TICKS || waited >= SUBMIT_TIMEOUT_MS)
          ) {
            this.finish(job, 'success', 'Đã tự động đăng nhập công cụ.')
          }
        }
        return
      }

      const det = hit.det
      // Hiện lỗi đỏ dưới form => sai tài khoản công cụ (không thử lại vô hạn)
      if (det.error) {
        this.finish(job, 'error', `Sai tài khoản công cụ: ${det.error} Kiểm tra lại trong Admin → Tài khoản Google.`)
        return
      }

      if (!job.credsResolved) {
        job.credsResolved = true
        job.creds = this.resolveCreds(job)
      }
      const creds = job.creds
      if (!creds) {
        if (!job.errorNotified) {
          job.errorNotified = true
          const hasAccount = lic().googleAccountsForLogin().length > 0
          this.finish(job, 'error', hasAccount ? NO_CREDENTIAL_MSG : NO_ACCOUNT_MSG)
        }
        return
      }

      if (!job.announced) {
        job.announced = true
        this.emit({
          id: job.id,
          kind: 'tool',
          state: 'running',
          email: creds.username,
          message: 'Đang tự động đăng nhập công cụ…',
        })
      }

      if (job.submitted) {
        const waited = Date.now() - job.submitAt
        if (waited < SUBMIT_TIMEOUT_MS) return
        // Quá lâu mà form vẫn còn: thử lại một lần, sau đó báo lỗi
        if (job.attempts >= MAX_ATTEMPTS) {
          this.finish(job, 'error', 'Không đăng nhập được công cụ (quá thời gian chờ). Hãy thử lại sau.')
          return
        }
        job.submitted = false
        job.noFormTicks = 0
      }

      if (det.hasButton && !det.buttonDisabled &&
          det.filledUser === creds.username && det.filledPass === creds.password &&
          Date.now() - job.lastFillAt < 3000) {
        return
      }

      // Điền và bấm ĐĂNG NHẬP
      job.lastFillAt = Date.now()
      let res: FillResult | null = null
      try {
        res = (await hit.frame.executeJavaScript(buildFillScript(creds.username, creds.password), true)) as FillResult | null
      } catch {
        res = null
      }
      if (res?.clicked) {
        job.attempts += 1
        job.submitted = true
        job.submitAt = Date.now()
        job.noFormTicks = 0
      }
    } finally {
      job.busy = false
    }
  }
}

export const toolLogin = new ToolLoginService()
