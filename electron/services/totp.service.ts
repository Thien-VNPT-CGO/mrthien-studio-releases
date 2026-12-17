/**
 * Xác thực 2 lớp (TOTP - RFC 6238) cho tài khoản Admin ở chế độ offline.
 * Chỉ dùng module `node:crypto` có sẵn của Node/Electron, không cần native module.
 * Chế độ online dùng cùng thuật toán nhưng tính trên PostgreSQL (xem server/supabase/schema.sql).
 */
import crypto from 'node:crypto'

export const TOTP_ISSUER = 'Mr.Thien Studio AI'
export const TOTP_DIGITS = 6
export const TOTP_PERIOD = 30
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(input: string): Buffer {
  const s = input.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of s) {
    const idx = BASE32.indexOf(ch)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

/** Sinh khóa bí mật TOTP mới (160 bit = 32 ký tự Base32) */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20))
}

/** Mã TOTP 6 số cho một bước thời gian (mỗi bước 30 giây) */
export function totpCode(secret: string, step: number): string {
  const key = base32Decode(secret)
  if (!key.length) return ''
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', key).update(msg).digest()
  const off = h[h.length - 1] & 15
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0')
}

export function currentTotpStep(now = Date.now()): number {
  return Math.floor(now / 1000 / TOTP_PERIOD)
}

/**
 * Kiểm tra mã TOTP 6 số, chấp nhận lệch ±1 bước (30 giây).
 * Truyền `lastStep` để chống dùng lại mã cũ (replay).
 */
export function verifyTotp(
  secret: string,
  input: string,
  opts: { lastStep?: number | null; now?: number } = {},
): { ok: true; step: number } | { ok: false } {
  const code = input.replace(/[^0-9]/g, '')
  if (code.length !== TOTP_DIGITS) return { ok: false }
  const current = currentTotpStep(opts.now)
  const last = opts.lastStep ?? -1
  for (let i = -1; i <= 1; i++) {
    const step = current + i
    if (step <= last) continue
    if (totpCode(secret, step) === code) return { ok: true, step }
  }
  return { ok: false }
}

export function otpauthUrl(secret: string, account = 'Admin', issuer = TOTP_ISSUER): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD}`
}

/** Chuẩn hóa mã khôi phục: bỏ dấu gạch/khoảng trắng, viết hoa */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function hashRecoveryCode(input: string): string {
  return crypto.createHash('sha256').update(normalizeRecoveryCode(input)).digest('hex')
}

export function generateRecoveryCodes(count = 8): { plain: string[]; hashes: string[] } {
  const plain: string[] = []
  const hashes: string[] = []
  for (let n = 0; n < count; n++) {
    const bytes = crypto.randomBytes(8)
    let s = ''
    for (let i = 0; i < 8; i++) s += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length]
    const code = `${s.slice(0, 4)}-${s.slice(4)}`
    plain.push(code)
    hashes.push(hashRecoveryCode(code))
  }
  return { plain, hashes }
}

export function isTotpLike(input: string): boolean {
  return /^[0-9]{6}$/.test(input.replace(/[^0-9]/g, '')) && !/[A-Za-z]/.test(input)
}

/** Kiểm tra mã khôi phục (dùng 1 lần); trả về danh sách hash còn lại nếu hợp lệ */
export function consumeRecoveryCode(hashes: string[], input: string): { ok: boolean; remaining: string[] } {
  const h = Buffer.from(hashRecoveryCode(input), 'hex')
  const idx = hashes.findIndex((x) => {
    const b = Buffer.from(x, 'hex')
    return b.length === h.length && crypto.timingSafeEqual(b, h)
  })
  if (idx < 0) return { ok: false, remaining: hashes }
  return { ok: true, remaining: hashes.filter((_, i) => i !== idx) }
}
