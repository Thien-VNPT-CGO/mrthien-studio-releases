/**
 * Kho dữ liệu cục bộ: 1 file JSON mã hóa AES-256-GCM (toàn vẹn + bí mật).
 * Không dùng native module nên đóng gói .exe không cần build lại cho Electron.
 */
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AppSettings,
  ChromeProfile,
  GoogleAccount,
  KeyRecord,
  LogEntry,
  PlanConfig,
  PlanId,
  Role,
  ToolItem,
} from '../../shared/types'

export interface AdminAccount {
  username: string
  salt: string
  passwordHash: string
  /** Khóa bí mật TOTP (Base32) — null nếu chưa thiết lập */
  totpSecret: string | null
  /** Đã bật xác thực 2 lớp (TOTP) */
  totpEnabled: boolean
  /** SHA-256 (hex) của các mã khôi phục dùng 1 lần */
  totpRecovery: string[]
  /** Bước thời gian TOTP đã dùng gần nhất (chống dùng lại mã) */
  totpLastStep: number | null
}

export interface LocalLicense {
  key: string
  planId: PlanId
  role: Role
  hwid: string
  activatedAt: number
  /** null = vĩnh viễn */
  expiresAt: number | null
  /** Tổng số ngày của chu kỳ hiện tại (để vẽ thanh tiến trình) */
  totalDays: number | null
}

export interface ActivationRecord {
  key: string
  hwid: string | null
  activatedAt: number
  planId: PlanId
}

/** Thông tin license do server trả về (chế độ online) */
export interface RemoteLicenseInfo {
  key: string
  planId: PlanId
  planName: string
  role: Role
  activatedAt: number | null
  expiresAt: number | null
  totalDays: number | null
  dailyLimit: number | null
  usedToday: number
  serverTime: number
}

/** Cấu hình công khai lấy từ server */
export interface RemoteConfig {
  plans: PlanConfig[]
  zaloPhone: string
  payment: AppSettings['payment']
  allowUserAddTools: boolean
  chromeConsumesUse: boolean
  defaultFlowUrl: string
}

export interface RemoteState {
  key: string | null
  token: string | null
  info: RemoteLicenseInfo | null
  /** Thời điểm (giờ máy) đồng bộ thành công gần nhất */
  syncedAt: number | null
  /** serverTime - giờ máy */
  serverOffset: number
  /** Số lượt dùng khi mất mạng, chờ gửi lên server */
  pending: number
  config: RemoteConfig | null
  adminSecret: string | null
  warning: string | null
  /** Danh sách tài khoản Google đồng bộ từ server (online) */
  googleAccounts?: GoogleAccount[] | null
}

/** Thống kê sử dụng tài khoản Google trên máy này (khóa theo id tài khoản) */
export interface GoogleAccountUsage {
  lastUsedAt: number | null
  useCount: number
  lastStatus: string | null
}

export interface SessionState {
  mode: 'admin' | 'license' | null
  username: string | null
}

export interface ManagedInstall {
  version: number
  sha256: string
  dir: string
  exePath: string
  installedAt: number
  runCount: number
  lastRunAt: number | null
}

export interface DbSchema {
  version: number
  settings: AppSettings
  admin: AdminAccount
  license: LocalLicense | null
  session: SessionState
  remote: RemoteState
  /** Phiên bản tối thiểu bắt buộc (từ policy.json), giữ lại để khóa cả khi mất mạng */
  updateMinVersion: string | null
  usage: { date: string; count: number }
  clock: { lastSeen: number }
  keys: KeyRecord[]
  activations: ActivationRecord[]
  bannedKeys: string[]
  tools: ToolItem[]
  /** Tool từ kho tập trung đã tải về máy: id -> thông tin cài đặt */
  managedTools: Record<string, ManagedInstall>
  /** Token GitHub của Admin để đẩy file tool (chỉ lưu trên máy Admin, file đã mã hóa) */
  githubToken: string | null
  chromeProfiles: ChromeProfile[]
  /** Tài khoản Google Admin khai báo để tự động đăng nhập Flow (chế độ offline; online lấy từ server) */
  googleAccounts: GoogleAccount[]
  /** Thống kê sử dụng tài khoản Google trên máy này */
  googleAccountUsage: Record<string, GoogleAccountUsage>
  logs: LogEntry[]
}

export const DEFAULT_PLANS: PlanConfig[] = [
  { id: 'trial', name: 'Gói Trải Nghiệm', durationDays: 7, durationLabel: '7 ngày', price: 20000, dailyLimit: 15, audience: 'Người dùng mới' },
  { id: 'basic', name: 'Gói Cơ Bản', durationDays: 30, durationLabel: '1 tháng', price: 79000, dailyLimit: 50, audience: 'Cá nhân' },
  { id: 'standard', name: 'Gói Tiêu Chuẩn', durationDays: 90, durationLabel: '3 tháng', price: 199000, dailyLimit: 100, audience: 'Chuyên nghiệp' },
  { id: 'advanced', name: 'Gói Nâng Cao', durationDays: 180, durationLabel: '6 tháng', price: 369000, dailyLimit: 200, audience: 'Studio nhỏ' },
  { id: 'pro_year', name: 'Gói Pro Năm', durationDays: 365, durationLabel: '1 năm', price: 650000, dailyLimit: null, audience: 'Doanh nghiệp / Pro' },
  { id: 'lifetime', name: 'Gói Vĩnh Viễn', durationDays: null, durationLabel: 'Vĩnh viễn', price: 0, dailyLimit: null, audience: 'Chỉ dành cho Admin' },
]

export const DEFAULT_FLOW_URL = 'https://labs.google/fx/tools/flow'

/** Băm mật khẩu bằng scrypt */
export function hashPassword(
  password: string,
  salt = crypto.randomBytes(16).toString('hex'),
): { salt: string; hash: string } {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return { salt, hash }
}

export function verifyPassword(password: string, account: AdminAccount): boolean {
  const hash = crypto.scryptSync(password, account.salt, 64)
  const stored = Buffer.from(account.passwordHash, 'hex')
  return stored.length === hash.length && crypto.timingSafeEqual(stored, hash)
}

function defaultData(): DbSchema {
  const { salt, hash } = hashPassword('Admin@123')
  return {
    version: 1,
    settings: {
      chromePath: '',
      zaloPhone: '0941615312',
      payment: {
        // Admin cập nhật thông tin thật tại Admin Dashboard > Cài đặt
        bankName: 'Chưa cập nhật',
        accountNumber: 'Liên hệ Admin qua Zalo',
        accountName: 'Chưa cập nhật',
        transferNote: 'MRTHIEN <Tên gói> <SĐT của bạn>',
      },
      allowUserAddTools: true,
      chromeConsumesUse: false,
      defaultFlowUrl: DEFAULT_FLOW_URL,
      plans: DEFAULT_PLANS.map((p) => ({ ...p })),
    },
    admin: {
      username: 'admin',
      salt,
      passwordHash: hash,
      totpSecret: null,
      totpEnabled: false,
      totpRecovery: [],
      totpLastStep: null,
    },
    license: null,
    session: { mode: null, username: null },
    remote: {
      key: null,
      token: null,
      info: null,
      syncedAt: null,
      serverOffset: 0,
      pending: 0,
      config: null,
      adminSecret: null,
      warning: null,
      googleAccounts: null,
    },
    updateMinVersion: null,
    usage: { date: '', count: 0 },
    clock: { lastSeen: Date.now() },
    keys: [],
    activations: [],
    bannedKeys: [],
    tools: [],
    managedTools: {},
    githubToken: null,
    chromeProfiles: [],
    googleAccounts: [],
    googleAccountUsage: {},
    logs: [],
  }
}

// Khóa mã hóa file dữ liệu. Hãy đổi chuỗi này trước khi phát hành bản thương mại.
const STORE_SECRET = 'MrThien::StudioAI::DataVault::2026'
const STORE_KEY = crypto.scryptSync(STORE_SECRET, 'mrthien-studio-ai-salt', 32)
const MAGIC = Buffer.from('MTDB1')

function encrypt(plain: string): Buffer {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', STORE_KEY, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([MAGIC, iv, tag, body])
}

function decrypt(buf: Buffer): string {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Sai định dạng dữ liệu')
  const iv = buf.subarray(MAGIC.length, MAGIC.length + 12)
  const tag = buf.subarray(MAGIC.length + 12, MAGIC.length + 28)
  const body = buf.subarray(MAGIC.length + 28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', STORE_KEY, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
}

class Database {
  private data!: DbSchema
  private file = ''
  private saveTimer: NodeJS.Timeout | null = null

  get dataDir(): string {
    return path.join(app.getPath('userData'), 'data')
  }

  init(): void {
    fs.mkdirSync(this.dataDir, { recursive: true })
    this.file = path.join(this.dataDir, 'studio.db')
    if (fs.existsSync(this.file)) {
      try {
        const parsed = JSON.parse(decrypt(fs.readFileSync(this.file))) as Partial<DbSchema>
        this.data = this.migrate(parsed)
      } catch {
        // File bị sửa / hỏng: lưu bản sao để điều tra và khởi tạo lại
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
        this.data = defaultData()
        this.flush()
      }
    } else {
      this.data = defaultData()
      this.flush()
    }
  }

  private migrate(parsed: Partial<DbSchema>): DbSchema {
    const base = defaultData()
    const merged: DbSchema = { ...base, ...parsed } as DbSchema
    merged.admin = { ...base.admin, ...(parsed.admin ?? {}) }
    merged.admin.totpSecret = merged.admin.totpSecret ?? null
    merged.admin.totpEnabled = merged.admin.totpEnabled === true
    merged.admin.totpRecovery = Array.isArray(merged.admin.totpRecovery) ? merged.admin.totpRecovery : []
    merged.admin.totpLastStep = typeof merged.admin.totpLastStep === 'number' ? merged.admin.totpLastStep : null
    merged.remote = { ...base.remote, ...(parsed.remote ?? {}) }
    merged.googleAccounts = Array.isArray(merged.googleAccounts) ? merged.googleAccounts : []
    merged.googleAccountUsage =
      merged.googleAccountUsage && typeof merged.googleAccountUsage === 'object' ? merged.googleAccountUsage : {}
    if (merged.remote.googleAccounts !== null && !Array.isArray(merged.remote.googleAccounts)) {
      merged.remote.googleAccounts = null
    }
    merged.settings = { ...base.settings, ...(parsed.settings ?? {}) }
    merged.settings.payment = { ...base.settings.payment, ...(parsed.settings?.payment ?? {}) }
    // đảm bảo đủ 6 gói
    merged.settings.plans = base.settings.plans.map(
      (p) => merged.settings.plans.find((x) => x.id === p.id) ?? p,
    )
    return merged
  }

  get(): DbSchema {
    return this.data
  }

  /** Cập nhật dữ liệu và lưu (gộp các lần ghi liên tiếp) */
  update(mutator: (d: DbSchema) => void): void {
    mutator(this.data)
    this.scheduleSave()
  }

  log(type: LogEntry['type'], message: string): void {
    this.update((d) => {
      d.logs.unshift({ ts: Date.now(), type, message })
      if (d.logs.length > 500) d.logs.length = 500
    })
  }

  private scheduleSave(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.flush()
    }, 150)
  }

  /** Ghi an toàn: ghi file tạm rồi đổi tên */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, encrypt(JSON.stringify(this.data)))
    fs.renameSync(tmp, this.file)
  }
}

export const db = new Database()
