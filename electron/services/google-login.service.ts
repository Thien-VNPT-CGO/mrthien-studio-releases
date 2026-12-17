/**
 * Tự động đăng nhập Google cho từng khung Google Flow nhúng (WebContentsView).
 *
 * Khi mở một profile chưa đăng nhập Google:
 *  - Chọn NGẪU NHIÊN một tài khoản Google đang bật do Admin lưu,
 *  - Điền email → mật khẩu → mã 2FA (TOTP nếu có cấu hình khóa) trên trang đăng nhập Google,
 *  - Chờ Google chuyển hướng về Google Flow là xong.
 *
 * Đây là cơ chế "best-effort": giao diện đăng nhập của Google thay đổi thường xuyên
 * và có thể yêu cầu captcha / xác minh thiết bị. Khi bị chặn, app dừng và báo lỗi để
 * người dùng đăng nhập thủ công. Nếu profile đã có phiên Google (cookie còn hạn),
 * app giữ nguyên phiên đó và không đăng nhập lại.
 */
import type { WebContents } from 'electron'
import type { FlowLoginState, GoogleAccount } from '../../shared/types'
import { db } from '../database/db'
import { pickRandomGoogleAccount, recordGoogleAccountUse } from './google-accounts.service'
import { lic } from './license.provider'
import { currentTotpStep, totpCode } from './totp.service'

const TICK_MS = 1200
const ACTION_COOLDOWN_MS = 2200
const MAX_DURATION_MS = 120_000
const MAX_WAIT_TICKS = 25
/** Chờ tối đa chừng này kể từ lúc mở khung để danh sách tài khoản Google (online) kịp đồng bộ về */
const ACCOUNTS_GRACE_MS = 8000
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
  account: GoogleAccount | null
  startedAt: number
  cooldownUntil: number
  actions: number
  attempts: Record<string, number>
  busy: boolean
  done: boolean
  announced: boolean
  timer: ReturnType<typeof setInterval> | null
  wake: () => void
}

type Listener = (s: FlowLoginState) => void

/**
 * Script chạy trên trang Google Flow chưa đăng nhập (flow.google.com/about):
 * bấm nút "Tạo bằng Google Flow" (hoặc liên kết đăng nhập tài khoản Google) để chuyển sang trang đăng nhập.
 */
function buildLaunchScript(): string {
  return `(() => {
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const els = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(visible);
  const re = /^(tạo bằng google flow|create with google flow|dùng thử google flow|try google flow|try flow)$/i;
  const cta = els.find((el) => !el.disabled && re.test(textOf(el)));
  if (cta) {
    try { cta.scrollIntoView({ block: 'center' }); } catch {}
    try { cta.click(); return { clicked: true, how: 'cta', text: textOf(cta).slice(0, 80) }; } catch {}
  }
  const signin = els.find((el) => /^https:\\/\\/accounts\\.google\\.com\\/(ServiceLogin|v3\\/signin)/i.test(el.getAttribute('href') || ''));
  if (signin) {
    try { signin.click(); return { clicked: true, how: 'signin-link' }; } catch {}
  }
  return { clicked: false, href: location.href };
})()`
}

/** Script chạy trong trang Google: nhận diện bước đăng nhập hiện tại, điền và bấm nút */
function buildLoginScript(email: string, password: string, totp: string): string {
  const params = JSON.stringify({ email, password, totp })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  return `(() => {
  const P = ${params};
  const textOf = (el) => ((el && (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '')) || '').replace(/\\s+/g, ' ').trim();
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05;
  };
  const pick = (sels) => {
    for (const sel of sels) {
      let list;
      try { list = document.querySelectorAll(sel); } catch { continue; }
      for (const el of list) if (visible(el) && !el.disabled && !el.readOnly) return el;
    }
    return null;
  };
  const pickAny = (sels) => {
    for (const sel of sels) {
      let list;
      try { list = document.querySelectorAll(sel); } catch { continue; }
      for (const el of list) if (visible(el)) return el;
    }
    return null;
  };
  const setVal = (el, value) => {
    try { el.focus(); } catch {}
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    try { el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value })); }
    catch { el.dispatchEvent(new Event('input', { bubbles: true })); }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    try { el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Tab' })); } catch {}
  };
  const press = (el) => {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch {}
    try { el.click(); return true; } catch { return false; }
  };
  const next = (id) => {
    const box = document.getElementById(id);
    if (box) {
      const btn = box.tagName === 'BUTTON' ? box : box.querySelector('button, [role="button"], input[type="submit"]');
      if (press(btn || box)) return true;
    }
    const textBtn = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]'))
      .find((el) => visible(el) && !el.disabled && /^(tiếp theo|next)$/i.test(textOf(el) || (el.value || '').trim()));
    if (textBtn) return press(textBtn);
    const submit = pickAny(['button[type="submit"]', 'input[type="submit"]']);
    return press(submit);
  };
  const body = textOf(document.body).slice(0, 8000);
  const host = (location.hostname || '').toLowerCase();
  const pathQuery = (location.pathname || '') + (location.search || '');
  const blocked = (reason) => ({ step: 'blocked', reason });

  if (pickAny(['iframe[src*="recaptcha"]', 'iframe[src*="hcaptcha"]', '#captcha', '[data-sitekey]'])) {
    return blocked('Google yêu cầu xác minh (captcha). Hãy đăng nhập thủ công trong khung Flow.');
  }
  if (/trình duyệt này hoặc ứng dụng này có thể không an toàn|this browser or app may not be secure|không thể đăng nhập vào tài khoản|couldn.t sign you in/i.test(body)) {
    return blocked('Google từ chối đăng nhập tự động. Hãy đăng nhập thủ công trong khung Flow.');
  }
  if (/\\/signin\\/rejected/i.test(pathQuery) || /không tìm thấy tài khoản google|couldn.t find your google account|không thể đăng nhập cho bạn/i.test(body)) {
    return blocked('Google từ chối đăng nhập (sai email/mật khẩu hoặc tài khoản bị hạn chế). Kiểm tra lại tài khoản Google đã lưu.');
  }
  if (/sai mật khẩu|mật khẩu[^.]{0,40}không đúng|không đúng[^.]{0,20}mật khẩu|wrong password|incorrect password/i.test(body)) {
    return blocked('Sai mật khẩu Google. Kiểm tra lại tài khoản đã lưu.');
  }
  if (/mã[^.]{0,30}không đúng|mã[^.]{0,30}không hợp lệ|wrong code|incorrect code|invalid code/i.test(body)) {
    return blocked('Mã xác thực 2 lớp (TOTP) không đúng hoặc đã hết hạn.');
  }

  if (host === 'accounts.google.com') {
    // 1) Ô email
    const emailEl = pick(['input#identifierId', 'input[name="identifier"]', 'input[type="email"]', 'input[name="email"]', 'input[autocomplete="username"]']);
    if (emailEl) {
      if (emailEl.value !== P.email) setVal(emailEl, P.email);
      const submitted = next('identifierNext');
      return { step: 'email', submitted };
    }
    // 2) Ô mật khẩu
    const pwEl = pick(['input[type="password"]', 'input[name="Passwd"]', 'input[name="password"]']);
    if (pwEl) {
      if (pwEl.value !== P.password) setVal(pwEl, P.password);
      const submitted = next('passwordNext');
      return { step: 'password', submitted };
    }
    // 3) Mã xác minh 2 lớp (TOTP)
    const totpEl = pick(['input[name="totpPin"]', 'input#totpPin', 'input[name="Pin"]', 'input[autocomplete="one-time-code"]']);
    if (totpEl) {
      if (!P.totp) return blocked('Tài khoản Google yêu cầu xác thực 2 lớp nhưng chưa cấu hình khóa TOTP (Base32).');
      if (totpEl.value !== P.totp) setVal(totpEl, P.totp);
      const submitted = next('totpNext');
      return { step: 'totp', submitted };
    }
    // 3b) Xác minh 2 bước: nếu Google đang mặc định phương thức khác (ví dụ Google prompt trên điện thoại)
    // thì chọn "Thử cách khác" → "Ứng dụng xác thực" để nhập mã TOTP đã lưu
    const twoFa =
      /\/challenge\/(iap|totp|sk|sms|az|selection|ipp)/i.test(pathQuery) ||
      /xác minh 2 bước|xác minh 2 lớp|2-step verification|verify it.s you/i.test(body);
    if (twoFa) {
      if (!P.totp) return blocked('Tài khoản Google yêu cầu xác thực 2 lớp nhưng chưa cấu hình khóa TOTP (Base32).');
      const clickable = Array.from(document.querySelectorAll('[role="link"], [role="button"], [role="radio"], a, button, li')).filter(
        (el) => visible(el) && !el.disabled);
      const totpChoice = clickable
        .filter((el) => /(ứng dụng xác thực|google authenticator|authenticator)/i.test(textOf(el)))
        .sort((a, b) => textOf(a).length - textOf(b).length)[0];
      if (totpChoice && !/thử cách khác|try another way/i.test(textOf(totpChoice))) {
        press(totpChoice);
        return { step: 'twofa', submitted: true };
      }
      const other = clickable.find((el) => /^(thử cách khác|thử phương thức khác|try another way|try a different way|more options)$/i.test(textOf(el)));
      if (other) {
        press(other);
        return { step: 'twofa', submitted: true };
      }
    }
    // 4) Màn hình chọn tài khoản
    if (/AccountChooser|accountchooser/i.test(pathQuery) || pickAny(['[data-identifier]', '[data-email]', '[data-gaia-id]'])) {
      const items = Array.from(document.querySelectorAll('[data-identifier], [data-email], [data-gaia-id]'));
      const mine = items.find((el) => {
        const id = (el.getAttribute('data-identifier') || el.getAttribute('data-email') || '') + ' ' + textOf(el);
        return id.toLowerCase().includes(P.email.toLowerCase());
      });
      if (mine && visible(mine)) {
        press(mine.querySelector('button, [role="button"]') || mine);
        return { step: 'chooser', submitted: true };
      }
      const other = Array.from(document.querySelectorAll('div, button, a, span')).find((el) =>
        visible(el) && /^(dùng tài khoản khác|use another account|tài khoản khác)$/i.test(textOf(el)));
      if (other) {
        press(other);
        return { step: 'chooser', submitted: true };
      }
    }
    // 5) Trang đồng ý / xác nhận của Google (OAuth consent, xác minh thiết bị...)
    const re = /^(tiếp tục|continue|tiếp theo|next|cho phép|allow|đồng ý|i agree|accept|chấp nhận|xác nhận|confirm|đồng ý và tiếp tục)$/i;
    const btns = Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"]')).filter(
      (el) => visible(el) && !el.disabled);
    const hit = btns.find((b) => re.test(textOf(b)) || re.test((b.value || '').trim()));
    if (hit) {
      press(hit);
      return { step: 'consent', submitted: true };
    }
  }
  return { step: 'wait' };
})()`
}

class GoogleLoginService {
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

  /** Bắt đầu theo dõi khung Flow vừa mở. Chỉ thực sự đăng nhập khi trang chuyển tới accounts.google.com */
  start(id: string, wc: WebContents): void {
    this.cancel(id)
    const job: Job = {
      id,
      wc,
      account: null,
      startedAt: Date.now(),
      cooldownUntil: Date.now() + 600,
      actions: 0,
      attempts: {},
      busy: false,
      done: false,
      announced: false,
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
  }

  /** Hủy theo dõi (khi đóng khung Flow / xóa profile) */
  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (job) this.dispose(job)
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

  private async tick(job: Job): Promise<void> {
    if (job.done || job.busy) return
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
      // Bấm nút "Tạo bằng Google Flow" để Google chuyển sang trang đăng nhập (accounts.google.com).
      if (!/(^|\.)(flow\.google\.com|labs\.google)$/.test(host)) {
        this.finish(job, 'skipped', '')
        return
      }
      if (!job.account) {
        job.account = pickRandomGoogleAccount(lic().googleAccountsForLogin())
        if (!job.account) {
          // Có thể bản online chưa kịp đồng bộ danh sách: chờ thêm một chút; quá hạn coi như chưa cấu hình
          if (now - job.startedAt < ACCOUNTS_GRACE_MS) return
          this.finish(job, 'skipped', '')
          return
        }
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
    if (!job.account) {
      job.account = pickRandomGoogleAccount(lic().googleAccountsForLogin())
      if (!job.account) {
        // Có thể bản online chưa kịp đồng bộ danh sách: chờ thêm một chút; quá hạn coi như chưa cấu hình
        if (now - job.startedAt < ACCOUNTS_GRACE_MS) return
        this.finish(job, 'skipped', '')
        return
      }
    }
    const account = job.account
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
        this.finish(job, 'error', res?.reason || 'Google chặn đăng nhập tự động.')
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
