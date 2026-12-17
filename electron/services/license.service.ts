/**
 * License: tạo mã, kiểm tra hạn, khóa HWID, trừ lượt dùng theo ngày.
 *
 * Mã kích hoạt MRTHIEN-XXXX-XXXX-XXXX (12 ký tự Base32 Crockford = 60 bit):
 *   [gói 3 bit][gắn HWID 1 bit][số seri 24 bit][chữ ký HMAC 32 bit]
 *   (28 bit đầu được XOR với mặt nạ sinh từ chữ ký nên mã trông hoàn toàn ngẫu nhiên)
 * Chữ ký giúp máy khách tự xác thực mã ngoại tuyến (không cần server). Nếu Admin
 * gắn sẵn HWID của khách khi tạo mã, chữ ký chứa luôn HWID đó nên mã chỉ chạy
 * được trên đúng máy ấy.
 *
 * Mọi thao tác đi qua interface LicenseProvider để sau này thay bằng bản online
 * (Supabase / Firebase / API riêng) mà không phải sửa giao diện.
 */
import crypto from 'node:crypto'
import type { ErrorCode, KeyRecord, PlanConfig, PlanId, Result, SessionInfo, TotpSetup, TotpStatus } from '../../shared/types'
import { PLAN_ORDER } from '../../shared/types'
import { db, hashPassword, verifyPassword, type AdminAccount } from '../database/db'
import { normalizeHwid } from './hwid.service'
import {
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  isTotpLike,
  otpauthUrl,
  verifyTotp,
} from './totp.service'

const DAY = 24 * 60 * 60 * 1000
// Bí mật ký mã. Đổi chuỗi này trước khi phát hành (mã cũ sẽ hết hiệu lực).
const KEY_SECRET = 'MrThien-Studio-AI::KeySigner::v1::0941615312'
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CLOCK_TOLERANCE = 10 * 60 * 1000

export const MSG_HWID_MISMATCH =
  'CẢNH BÁO BẢO MẬT: Mã kích hoạt này đã được liên kết với một thiết bị khác! Mỗi mã chỉ sử dụng trên 01 máy tính duy nhất.'

function fail<T>(code: ErrorCode, error: string): Result<T> {
  return { ok: false, code, error }
}
function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

function todayKey(ts = Date.now()): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ---------------- Mã hóa / giải mã key ----------------

const hmac32 = (msg: string) => crypto.createHmac('sha256', KEY_SECRET).update(msg).digest().readUInt32BE(0)

/** 8 bit kiểm tra không phụ thuộc HWID: phân biệt mã gõ sai với mã của máy khác */
function boundCheck(plan: number, serial: number): number {
  return hmac32(`v1c|${plan}|${serial}`) >>> 24
}

/**
 * Chữ ký 32 bit.
 * - Mã thường: HMAC đầy đủ 32 bit.
 * - Mã gắn HWID: [8 bit kiểm tra chung][24 bit HMAC có HWID].
 */
function mac(plan: number, bound: number, serial: number, hwid: string): number {
  if (!bound) return hmac32(`v1|${plan}|0|${serial}|`)
  const h = hmac32(`v1|${plan}|1|${serial}|${normalizeHwid(hwid)}`) & 0xffffff
  return ((boundCheck(plan, serial) << 24) | h) >>> 0
}

function boundCheckOk(dk: { plan: number; serial: number; sig: number }): boolean {
  return dk.sig >>> 24 === boundCheck(dk.plan, dk.serial)
}

/** Mặt nạ 28 bit sinh từ chữ ký: làm phần đầu mã trông ngẫu nhiên (không lộ gói/seri) */
function headMask(sig: number): bigint {
  return BigInt(crypto.createHmac('sha256', KEY_SECRET).update(`mask|${sig >>> 0}`).digest().readUInt32BE(0) & 0xfffffff)
}

function encodeKey(plan: number, bound: number, serial: number, sig: number): string {
  const head = ((BigInt(plan) << 25n) | (BigInt(bound) << 24n) | BigInt(serial)) ^ headMask(sig)
  let v = (head << 32n) | BigInt(sig >>> 0)
  let out = ''
  for (let i = 0; i < 12; i++) {
    out = ALPHABET[Number(v & 31n)] + out
    v >>= 5n
  }
  return `MRTHIEN-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`
}

interface DecodedKey {
  key: string
  plan: number
  bound: number
  serial: number
  sig: number
}

export function normalizeKey(input: string): string | null {
  let s = input.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (s.startsWith('MRTHIEN')) s = s.slice(7)
  s = s.replace(/[IL]/g, '1').replace(/O/g, '0').replace(/U/g, 'V')
  if (s.length !== 12) return null
  return `MRTHIEN-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`
}

function decodeKey(input: string): DecodedKey | null {
  const key = normalizeKey(input)
  if (!key) return null
  const body = key.slice(8).replace(/-/g, '')
  let v = 0n
  for (const ch of body) {
    const idx = ALPHABET.indexOf(ch)
    if (idx < 0) return null
    v = (v << 5n) | BigInt(idx)
  }
  const sig = Number(v & 0xffffffffn)
  const head = (v >> 32n) ^ headMask(sig)
  const plan = Number((head >> 25n) & 7n)
  const bound = Number((head >> 24n) & 1n)
  const serial = Number(head & 0xffffffn)
  if (plan >= PLAN_ORDER.length) return null
  return { key, plan, bound, serial, sig }
}

// ---------------- Provider ----------------

export interface LicenseProvider {
  getSession(): SessionInfo
  activateKey(key: string): Result<SessionInfo>
  adminLogin(username: string, password: string, code?: string): Result<SessionInfo>
  totpStatus(): Result<TotpStatus>
  totpSetup(): Result<TotpSetup>
  totpEnable(code: string): Result<string[]>
  totpDisable(code: string): Result<true>
  logout(): SessionInfo
  ensureActive(): Result<SessionInfo>
  consumeUse(reason: string): Result<SessionInfo>
}

class LocalLicenseService implements LicenseProvider {
  private hwid = ''
  private totpFails = 0
  private totpLockUntil = 0

  setHwid(hwid: string): void {
    this.hwid = hwid
  }

  getPlan(id: PlanId): PlanConfig {
    return db.get().settings.plans.find((p) => p.id === id)!
  }

  // ---------- Phiên đăng nhập ----------

  private emptySession(warning: string | null = null): SessionInfo {
    return {
      loggedIn: false,
      role: null,
      mode: null,
      username: null,
      licenseKey: null,
      planId: null,
      planName: null,
      activatedAt: null,
      expiresAt: null,
      daysLeft: null,
      totalDays: null,
      dailyLimit: null,
      usedToday: 0,
      remainingToday: null,
      expired: false,
      warning,
      hwid: this.hwid,
      licenseMode: 'offline',
      lastSyncAt: null,
    }
  }

  /** Kiểm tra đồng hồ hệ thống có bị chỉnh lùi để gian lận hạn dùng */
  private checkClock(): string | null {
    const now = Date.now()
    const { lastSeen } = db.get().clock
    if (now + CLOCK_TOLERANCE < lastSeen) {
      return 'Phát hiện thời gian hệ thống bị chỉnh lùi. Vui lòng đồng bộ lại đồng hồ Windows để tiếp tục.'
    }
    if (now - lastSeen > 60_000) db.update((d) => (d.clock.lastSeen = now))
    return null
  }

  private usedToday(): number {
    const u = db.get().usage
    return u.date === todayKey() ? u.count : 0
  }

  getSession(): SessionInfo {
    const d = db.get()
    const clockWarning = this.checkClock()
    const usedToday = this.usedToday()

    if (d.session.mode === 'admin') {
      return {
        ...this.emptySession(clockWarning),
        loggedIn: true,
        role: 'admin',
        mode: 'admin',
        username: d.session.username,
        planId: 'lifetime',
        planName: this.getPlan('lifetime').name,
        usedToday,
      }
    }

    if (d.session.mode === 'license' && d.license) {
      const lic = d.license
      if (d.bannedKeys.includes(lic.key)) {
        db.update((x) => (x.session = { mode: null, username: null }))
        return this.emptySession('Mã kích hoạt của bạn đã bị khóa. Vui lòng liên hệ Admin.')
      }
      if (lic.hwid !== this.hwid) {
        db.update((x) => (x.session = { mode: null, username: null }))
        return this.emptySession(MSG_HWID_MISMATCH)
      }
      const plan = this.getPlan(lic.planId)
      const now = Date.now()
      const expired = !!clockWarning || (lic.expiresAt !== null && now > lic.expiresAt)
      const daysLeft = lic.expiresAt === null ? null : Math.max(0, Math.ceil((lic.expiresAt - now) / DAY))
      const dailyLimit = lic.role === 'admin' ? null : plan.dailyLimit
      return {
        loggedIn: true,
        role: lic.role,
        mode: 'license',
        username: null,
        licenseKey: lic.key,
        planId: lic.planId,
        planName: plan.name,
        activatedAt: lic.activatedAt,
        expiresAt: lic.expiresAt,
        daysLeft,
        totalDays: lic.totalDays,
        dailyLimit,
        usedToday,
        remainingToday: dailyLimit === null ? null : Math.max(0, dailyLimit - usedToday),
        expired,
        warning: clockWarning,
        hwid: this.hwid,
        licenseMode: 'offline',
        lastSyncAt: null,
      }
    }
    return this.emptySession(clockWarning)
  }

  adminLogin(username: string, password: string, code?: string): Result<SessionInfo> {
    const acc = db.get().admin
    if (username.trim().toLowerCase() !== acc.username.toLowerCase() || !verifyPassword(password, acc)) {
      db.log('auth', `Đăng nhập Admin thất bại (${username})`)
      return fail('FORBIDDEN', 'Sai tài khoản hoặc mật khẩu Admin.')
    }
    if (acc.totpEnabled) {
      if (Date.now() < this.totpLockUntil) {
        return fail('FORBIDDEN', 'Sai mã xác thực quá nhiều lần. Vui lòng thử lại sau ít phút.')
      }
      if (!code || !code.trim()) {
        return fail('TWO_FACTOR_REQUIRED', 'Tài khoản Admin đang bật xác thực 2 lớp (2FA). Vui lòng nhập mã xác thực.')
      }
      const check = this.verifySecondFactor(acc, code)
      if (!check.ok) {
        this.totpFails += 1
        if (this.totpFails >= 10) {
          this.totpFails = 0
          this.totpLockUntil = Date.now() + 15 * 60 * 1000
        }
        db.log('auth', `Đăng nhập Admin thất bại: sai mã xác thực 2FA (${acc.username})`)
        return fail('FORBIDDEN', check.error)
      }
      this.totpFails = 0
      db.update((d) => (d.session = { mode: 'admin', username: acc.username }))
      db.log('auth', `Admin "${acc.username}" đăng nhập (2FA)`)
      return ok(this.getSession())
    }
    db.update((d) => (d.session = { mode: 'admin', username: acc.username }))
    db.log('auth', `Admin "${acc.username}" đăng nhập`)
    return ok(this.getSession())
  }

  /** Kiểm tra mã TOTP 6 số hoặc mã khôi phục; cập nhật trạng thái chống dùng lại */
  private verifySecondFactor(acc: AdminAccount, input: string): { ok: true } | { ok: false; error: string } {
    const raw = input.trim()
    if (isTotpLike(raw)) {
      if (!acc.totpSecret) return { ok: false, error: 'Chưa thiết lập khóa xác thực 2FA.' }
      const r = verifyTotp(acc.totpSecret, raw, { lastStep: acc.totpLastStep })
      if (!r.ok) return { ok: false, error: 'Mã xác thực 2FA không đúng hoặc đã hết hạn.' }
      db.update((d) => (d.admin.totpLastStep = r.step))
      return { ok: true }
    }
    const rc = consumeRecoveryCode(acc.totpRecovery, raw)
    if (!rc.ok) return { ok: false, error: 'Mã xác thực 2FA hoặc mã khôi phục không đúng.' }
    db.update((d) => (d.admin.totpRecovery = rc.remaining))
    db.log('admin', 'Dùng mã khôi phục 2FA')
    return { ok: true }
  }

  totpStatus(): Result<TotpStatus> {
    const admin = this.requireAdmin()
    if (!admin.ok) return admin
    const acc = db.get().admin
    return ok({ enabled: acc.totpEnabled, recoveryLeft: acc.totpEnabled ? acc.totpRecovery.length : 0 })
  }

  /** Tạo khóa bí mật TOTP mới (chưa bật) để quét mã QR */
  totpSetup(): Result<TotpSetup> {
    const admin = this.requireAdmin()
    if (!admin.ok) return admin
    const acc = db.get().admin
    if (acc.totpEnabled) return fail('BAD_INPUT', '2FA đang bật. Hãy tắt 2FA trước khi tạo khóa mới.')
    const secret = generateTotpSecret()
    db.update((d) => {
      d.admin.totpSecret = secret
      d.admin.totpEnabled = false
      d.admin.totpRecovery = []
      d.admin.totpLastStep = null
    })
    db.log('admin', 'Tạo khóa thiết lập xác thực 2 lớp (2FA)')
    return ok({ secret, otpauthUrl: otpauthUrl(secret, acc.username || 'Admin') })
  }

  /** Xác nhận mã 6 số, bật 2FA và trả về 8 mã khôi phục (chỉ hiện 1 lần) */
  totpEnable(code: string): Result<string[]> {
    const admin = this.requireAdmin()
    if (!admin.ok) return admin
    const acc = db.get().admin
    if (acc.totpEnabled) return fail('BAD_INPUT', '2FA đang bật.')
    if (!acc.totpSecret) return fail('BAD_INPUT', 'Chưa tạo khóa 2FA. Hãy bấm Bật 2FA trước.')
    const digits = String(code ?? '').replace(/[^0-9]/g, '')
    if (digits.length !== 6) return fail('BAD_INPUT', 'Mã xác thực phải gồm 6 chữ số.')
    const r = verifyTotp(acc.totpSecret, digits)
    if (!r.ok) {
      return fail('BAD_INPUT', 'Mã xác thực không đúng. Kiểm tra lại đồng hồ máy và mã trên ứng dụng Authenticator.')
    }
    const { plain, hashes } = generateRecoveryCodes()
    db.update((d) => {
      d.admin.totpEnabled = true
      d.admin.totpRecovery = hashes
      d.admin.totpLastStep = null
    })
    db.log('admin', 'Bật xác thực 2 lớp (2FA)')
    return ok(plain)
  }

  /** Tắt 2FA: luôn yêu cầu mã 2FA hoặc mã khôi phục còn hiệu lực */
  totpDisable(code: string): Result<true> {
    const admin = this.requireAdmin()
    if (!admin.ok) return admin
    const acc = db.get().admin
    if (!acc.totpEnabled) return fail('BAD_INPUT', '2FA chưa được bật.')
    if (!code || !String(code).trim()) return fail('BAD_INPUT', 'Nhập mã xác thực 2FA để tắt.')
    if (Date.now() < this.totpLockUntil) {
      return fail('FORBIDDEN', 'Sai mã xác thực quá nhiều lần. Vui lòng thử lại sau ít phút.')
    }
    const check = this.verifySecondFactor(acc, String(code))
    if (!check.ok) {
      this.totpFails += 1
      if (this.totpFails >= 10) {
        this.totpFails = 0
        this.totpLockUntil = Date.now() + 15 * 60 * 1000
      }
      return fail('FORBIDDEN', check.error)
    }
    this.totpFails = 0
    db.update((d) => {
      d.admin.totpEnabled = false
      d.admin.totpSecret = null
      d.admin.totpRecovery = []
      d.admin.totpLastStep = null
    })
    db.log('admin', 'Tắt xác thực 2 lớp (2FA)')
    return ok(true)
  }

  logout(): SessionInfo {
    db.update((d) => (d.session = { mode: null, username: null }))
    db.log('auth', 'Đăng xuất')
    return this.getSession()
  }

  /** Xác thực chữ ký của mã; trả về gói nếu hợp lệ trên máy này */
  verifyKey(input: string): Result<{ key: string; planId: PlanId; bound: boolean }> {
    const dk = decodeKey(input)
    if (!dk) return fail('INVALID_KEY', 'Mã kích hoạt không đúng định dạng MRTHIEN-XXXX-XXXX-XXXX.')
    const unboundOk = dk.bound === 0 && mac(dk.plan, 0, dk.serial, '') === dk.sig
    if (unboundOk) return ok({ key: dk.key, planId: PLAN_ORDER[dk.plan], bound: false })
    if (dk.bound === 1 && boundCheckOk(dk)) {
      if (mac(dk.plan, 1, dk.serial, this.hwid) === dk.sig) {
        return ok({ key: dk.key, planId: PLAN_ORDER[dk.plan], bound: true })
      }
      // Mã được Admin tạo riêng cho một máy khác
      return fail('HWID_MISMATCH', MSG_HWID_MISMATCH)
    }
    return fail('INVALID_KEY', 'Mã kích hoạt không hợp lệ hoặc đã bị chỉnh sửa.')
  }

  activateKey(input: string): Result<SessionInfo> {
    const clock = this.checkClock()
    if (clock) return fail('CLOCK_TAMPER', clock)
    const v = this.verifyKey(input)
    if (!v.ok) {
      db.log('auth', `Kích hoạt thất bại: ${v.error}`)
      return v
    }
    const { key, planId } = v.data
    const d = db.get()
    if (d.bannedKeys.includes(key)) return fail('BANNED', 'Mã kích hoạt này đã bị khóa. Vui lòng liên hệ Admin.')

    const plan = this.getPlan(planId)
    const role = planId === 'lifetime' ? 'admin' : 'user'
    const existing = d.activations.find((a) => a.key === key)
    const now = Date.now()

    if (existing) {
      if (existing.hwid && existing.hwid !== this.hwid) {
        db.log('auth', `Chặn mã ${key}: HWID không khớp`)
        return fail('HWID_MISMATCH', MSG_HWID_MISMATCH)
      }
      // Đăng nhập lại bằng chính mã đang dùng (hoặc mã vừa được Admin reset HWID)
      if (d.license && d.license.key === key) {
        if (d.session.mode === 'license' && d.license.hwid === this.hwid) {
          return fail('KEY_USED', 'Mã này đang được sử dụng cho gói hiện tại. Vui lòng nhập mã gia hạn mới.')
        }
        db.update((x) => {
          x.license!.hwid = this.hwid
          const a = x.activations.find((y) => y.key === key)!
          a.hwid = this.hwid
          x.session = { mode: 'license', username: null }
        })
        db.log('auth', `Đăng nhập bằng mã ${key}`)
        return ok(this.getSession())
      }
      if (!existing.hwid) {
        db.update((x) => (x.activations.find((y) => y.key === key)!.hwid = this.hwid))
      } else {
        return fail('KEY_USED', 'Mã này đã được sử dụng trước đó trên máy này. Mỗi mã chỉ kích hoạt 1 lần.')
      }
    }

    // Cộng dồn hạn dùng nếu license hiện tại cùng máy vẫn còn hạn
    const cur = d.license && d.license.hwid === this.hwid && !d.bannedKeys.includes(d.license.key) ? d.license : null
    const curActive = !!cur && (cur.expiresAt === null || cur.expiresAt > now)
    let expiresAt: number | null
    let totalDays: number | null
    if (plan.durationDays === null || (curActive && cur!.expiresAt === null)) {
      expiresAt = null
      totalDays = null
    } else {
      const base = cur && cur.expiresAt && cur.expiresAt > now ? cur.expiresAt : now
      expiresAt = base + plan.durationDays * DAY
      totalDays = Math.ceil((expiresAt - now) / DAY)
    }
    // Giữ gói cao hơn nếu gói hiện tại vẫn còn hiệu lực
    const finalPlan: PlanId =
      curActive && PLAN_ORDER.indexOf(cur!.planId) > PLAN_ORDER.indexOf(planId) ? cur!.planId : planId
    const finalRole = finalPlan === 'lifetime' ? 'admin' : role

    db.update((x) => {
      x.license = { key, planId: finalPlan, role: finalRole, hwid: this.hwid, activatedAt: now, expiresAt, totalDays }
      if (!existing) x.activations.push({ key, hwid: this.hwid, activatedAt: now, planId })
      x.session = { mode: 'license', username: null }
      const rec = x.keys.find((k) => k.key === key)
      if (rec) {
        rec.hwid = this.hwid
        rec.activatedAt = now
        rec.expiresAt = expiresAt
      }
    })
    db.log('auth', `Kích hoạt ${plan.name} bằng mã ${key}${cur ? ' (cộng dồn)' : ''}`)
    return ok(this.getSession())
  }

  ensureActive(): Result<SessionInfo> {
    const s = this.getSession()
    if (!s.loggedIn) return fail('NOT_LOGGED_IN', s.warning ?? 'Vui lòng đăng nhập / kích hoạt license.')
    if (s.warning) return fail('CLOCK_TAMPER', s.warning)
    if (s.expired) return fail('EXPIRED', 'Gói cước đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.')
    return ok(s)
  }

  consumeUse(reason: string): Result<SessionInfo> {
    const r = this.ensureActive()
    if (!r.ok) return r
    const s = r.data
    if (s.dailyLimit !== null && s.usedToday >= s.dailyLimit) {
      return fail('LIMIT_REACHED', `Bạn đã dùng hết ${s.dailyLimit} lượt hôm nay. Lượt dùng sẽ được làm mới lúc 00:00.`)
    }
    db.update((d) => {
      const t = todayKey()
      if (d.usage.date !== t) d.usage = { date: t, count: 0 }
      d.usage.count += 1
    })
    db.log('system', `Trừ 1 lượt: ${reason}`)
    return ok(this.getSession())
  }

  // ---------- Quản trị ----------

  requireAdmin(): Result<SessionInfo> {
    const s = this.getSession()
    if (!s.loggedIn || s.role !== 'admin') return fail('FORBIDDEN', 'Chức năng chỉ dành cho Admin.')
    return ok(s)
  }

  generateKeys(planId: PlanId, count: number, boundHwid: string, note: string): Result<KeyRecord[]> {
    const plan = PLAN_ORDER.indexOf(planId)
    if (plan < 0) return fail('BAD_INPUT', 'Gói cước không hợp lệ.')
    const n = Math.min(500, Math.max(1, Math.floor(count)))
    const hw = normalizeHwid(boundHwid)
    if (boundHwid.trim() && hw.length !== 32) return fail('BAD_INPUT', 'HWID khách hàng phải gồm 32 ký tự (XXXX-XXXX-...).')
    const bound = hw ? 1 : 0
    const existing = new Set(db.get().keys.map((k) => k.key))
    const created: KeyRecord[] = []
    while (created.length < n) {
      const serial = crypto.randomInt(0, 0x1000000)
      const key = encodeKey(plan, bound, serial, mac(plan, bound, serial, hw))
      if (existing.has(key)) continue
      existing.add(key)
      created.push({
        key,
        planId,
        createdAt: Date.now(),
        boundHwid: hw ? hw.match(/.{4}/g)!.join('-') : null,
        note: note.trim(),
        status: 'unused',
        hwid: null,
        activatedAt: null,
        expiresAt: null,
        extraDays: 0,
      })
    }
    db.update((d) => d.keys.unshift(...created))
    db.log('admin', `Tạo ${n} mã ${this.getPlan(planId).name}`)
    return ok(created)
  }

  listKeys(): KeyRecord[] {
    const d = db.get()
    const now = Date.now()
    return d.keys.map((k) => {
      let status: KeyRecord['status'] = 'unused'
      let expiresAt = k.expiresAt
      if (d.license?.key === k.key) expiresAt = d.license.expiresAt
      const act = d.activations.find((a) => a.key === k.key)
      if (d.bannedKeys.includes(k.key)) status = 'banned'
      else if (act || k.activatedAt) status = expiresAt !== null && expiresAt < now ? 'expired' : 'active'
      return { ...k, status, expiresAt, hwid: act ? act.hwid : k.hwid }
    })
  }

  extendKey(key: string, days: number): Result<KeyRecord[]> {
    const n = Math.floor(days)
    if (!Number.isFinite(n) || n === 0) return fail('BAD_INPUT', 'Số ngày gia hạn không hợp lệ.')
    const d = db.get()
    const rec = d.keys.find((k) => k.key === key)
    if (!rec && d.license?.key !== key) return fail('NOT_FOUND', 'Không tìm thấy mã.')
    db.update((x) => {
      if (rec) {
        rec.extraDays += n
        if (rec.expiresAt !== null) rec.expiresAt += n * DAY
      }
      if (x.license?.key === key && x.license.expiresAt !== null) {
        x.license.expiresAt += n * DAY
        x.license.totalDays = Math.max(x.license.totalDays ?? 0, Math.ceil((x.license.expiresAt - Date.now()) / DAY))
      }
    })
    db.log('admin', `Gia hạn ${n} ngày cho mã ${key}`)
    return ok(this.listKeys())
  }

  setBanned(key: string, banned: boolean): Result<KeyRecord[]> {
    db.update((d) => {
      d.bannedKeys = d.bannedKeys.filter((k) => k !== key)
      if (banned) d.bannedKeys.push(key)
    })
    db.log('admin', `${banned ? 'Khóa' : 'Mở khóa'} mã ${key}`)
    return ok(this.listKeys())
  }

  resetHwid(key: string): Result<KeyRecord[]> {
    db.update((d) => {
      const a = d.activations.find((x) => x.key === key)
      if (a) a.hwid = null
      const rec = d.keys.find((k) => k.key === key)
      if (rec) rec.hwid = null
      if (d.license?.key === key) d.license.hwid = ''
    })
    db.log('admin', `Reset HWID cho mã ${key}`)
    return ok(this.listKeys())
  }

  deleteKey(key: string): Result<KeyRecord[]> {
    db.update((d) => (d.keys = d.keys.filter((k) => k.key !== key)))
    db.log('admin', `Xóa mã ${key} khỏi danh sách`)
    return ok(this.listKeys())
  }

  /** Kiểm tra nhanh một mã (hỗ trợ khách) */
  inspectKey(input: string): Result<{ key: string; planId: PlanId; planName: string; bound: boolean; signature: 'valid' | 'invalid' | 'unknown'; validHere: boolean }> {
    const dk = decodeKey(input)
    if (!dk) return fail('INVALID_KEY', 'Sai định dạng mã.')
    const planId = PLAN_ORDER[dk.plan]
    const rec = db.get().keys.find((k) => k.key === dk.key)
    let signature: 'valid' | 'invalid' | 'unknown'
    if (dk.bound === 0) signature = mac(dk.plan, 0, dk.serial, '') === dk.sig ? 'valid' : 'invalid'
    else if (!boundCheckOk(dk)) signature = 'invalid'
    else if (rec?.boundHwid) signature = mac(dk.plan, 1, dk.serial, rec.boundHwid) === dk.sig ? 'valid' : 'invalid'
    else signature = 'unknown'
    const validHere = mac(dk.plan, dk.bound, dk.serial, dk.bound ? this.hwid : '') === dk.sig
    return ok({ key: dk.key, planId, planName: this.getPlan(planId).name, bound: dk.bound === 1, signature, validHere })
  }

  updatePlans(plans: PlanConfig[]): Result<PlanConfig[]> {
    db.update((d) => {
      d.settings.plans = d.settings.plans.map((p) => {
        const n = plans.find((x) => x.id === p.id)
        if (!n) return p
        return {
          ...p,
          name: n.name.trim() || p.name,
          price: Math.max(0, Math.round(Number(n.price) || 0)),
          dailyLimit: n.dailyLimit === null ? null : Math.max(1, Math.round(Number(n.dailyLimit) || 1)),
          audience: n.audience,
        }
      })
    })
    db.log('admin', 'Cập nhật bảng giá & lượt dùng')
    return ok(db.get().settings.plans)
  }

  changeAdminPassword(username: string, oldPass: string, newPass: string): Result<true> {
    const acc = db.get().admin
    if (!verifyPassword(oldPass, acc)) return fail('FORBIDDEN', 'Mật khẩu hiện tại không đúng.')
    if (newPass.length < 6) return fail('BAD_INPUT', 'Mật khẩu mới tối thiểu 6 ký tự.')
    const { salt, hash } = hashPassword(newPass)
    db.update((d) => {
      // Giữ nguyên cấu hình 2FA khi đổi mật khẩu
      d.admin = { ...d.admin, username: username.trim() || acc.username, salt, passwordHash: hash }
      if (d.session.mode === 'admin') d.session.username = d.admin.username
    })
    db.log('admin', 'Đổi thông tin đăng nhập Admin')
    return ok(true)
  }

  resetUsageToday(): void {
    db.update((d) => (d.usage = { date: todayKey(), count: 0 }))
  }
}

export const license = new LocalLicenseService()
export { todayKey }
