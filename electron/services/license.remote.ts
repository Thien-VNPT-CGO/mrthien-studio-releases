/**
 * License ONLINE: mọi kiểm tra (mã, HWID, hạn dùng, lượt dùng, phiên) chạy trên server
 * (Supabase RPC, xem server/supabase/schema.sql). App chỉ giữ bản sao trạng thái để
 * hiển thị nhanh và chịu được mất mạng ngắn (tối đa OFFLINE_GRACE).
 */
import type {
  AppSettings,
  CatalogTool,
  GoogleAccount,
  ToolKeyGrant,
  ToolKeyRecord,
  ErrorCode,
  InspectKeyResult,
  KeyRecord,
  LogEntry,
  PlanConfig,
  PlanId,
  Result,
  SessionInfo,
  TotpSetup,
  TotpStatus,
} from '../../shared/types'
import { db, type RemoteConfig, type RemoteLicenseInfo } from '../database/db'
import { normalizeKey } from './license.service'
import type { ServerConfig } from './server-config'
import { otpauthUrl } from './totp.service'

const DAY = 24 * 60 * 60 * 1000
const SYNC_EVERY = 5 * 60 * 1000
/** Cho phép dùng tiếp tối đa 6 giờ khi mất mạng (lượt dùng được ghi nợ và gửi lên sau) */
export const OFFLINE_GRACE = 6 * 60 * 60 * 1000
const TIMEOUT = 12000

/** Mã lỗi khiến phiên trên máy bị hủy */
const SESSION_ENDING: ErrorCode[] = ['BANNED', 'INVALID_KEY', 'SESSION_REPLACED', 'HWID_MISMATCH']

type Raw<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; error: string }

const fail = <T>(code: ErrorCode, error: string): Result<T> => ({ ok: false, code, error })
const ok = <T>(data: T): Result<T> => ({ ok: true, data })

/** Ngày hiện tại theo giờ Việt Nam (server reset lượt lúc 00:00 giờ VN) */
const vnDay = (ts: number) => new Date(ts + 7 * 3600 * 1000).toISOString().slice(0, 10)

interface ServerKeyRow {
  key: string
  planId: PlanId
  effectivePlan: PlanId
  createdAt: number
  boundHwid: string | null
  note: string
  status: KeyRecord['status']
  hwid: string | null
  activatedAt: number | null
  expiresAt: number | null
  extraDays: number
  lastSeenAt: number | null
  usedToday: number
  replacedBy: string | null
  online: boolean
}

interface ServerLog {
  ts: number
  key: string | null
  hwid: string | null
  action: string
  detail: string
}

const ACTION_LABEL: Record<string, [LogEntry['type'], string]> = {
  activate: ['auth', 'Kích hoạt'],
  renew: ['auth', 'Gia hạn'],
  login: ['auth', 'Đăng nhập lại'],
  logout: ['auth', 'Đăng xuất'],
  activate_fail: ['auth', 'Kích hoạt thất bại'],
  hwid_mismatch: ['auth', 'CHẶN: sai thiết bị'],
  use: ['tool', 'Dùng 1 lượt'],
  use_offline: ['tool', 'Đồng bộ lượt dùng khi mất mạng'],
  admin_login: ['admin', 'Admin đăng nhập'],
  admin_logout: ['admin', 'Admin đăng xuất'],
  admin_fail: ['admin', 'Admin nhập sai mật khẩu hoặc mã 2FA'],
  admin_totp_enable: ['admin', 'Bật xác thực 2 lớp (2FA)'],
  admin_totp_disable: ['admin', 'Tắt xác thực 2 lớp (2FA)'],
  admin_totp_recovery: ['admin', 'Dùng mã khôi phục 2FA'],
  admin_generate: ['admin', 'Tạo mã'],
  admin_extend: ['admin', 'Gia hạn'],
  admin_ban: ['admin', 'Khóa mã'],
  admin_unban: ['admin', 'Mở khóa mã'],
  admin_reset_hwid: ['admin', 'Reset HWID'],
  admin_reset_usage: ['admin', 'Reset lượt hôm nay'],
  admin_delete: ['admin', 'Xóa mã'],
  admin_plans: ['admin', 'Cập nhật bảng giá'],
  admin_config: ['admin', 'Cập nhật cài đặt'],
  admin_tool_add: ['admin', 'Đăng tool lên kho'],
  admin_tool_update: ['admin', 'Cập nhật tool trong kho'],
  admin_tool_delete: ['admin', 'Gỡ tool khỏi kho'],
  admin_toolkey_add: ['admin', 'Nhập key tool'],
  admin_toolkey_release: ['admin', 'Thu hồi key tool'],
  admin_toolkey_delete: ['admin', 'Xóa key tool'],
  admin_toolkey_reclaim: ['admin', 'Thu hồi key của khách hết hạn'],
  tool_key_assign: ['tool', 'Được cấp key tool'],
  tool_key_empty: ['tool', 'Tool hết key để cấp'],
  admin_change_secret: ['admin', 'Đổi mật khẩu Admin server'],
  admin_google_accounts: ['admin', 'Cập nhật tài khoản Google tự động đăng nhập'],
}

export class RemoteLicenseService {
  private hwid = ''
  private syncing: Promise<void> | null = null
  private accountsSyncedAt = 0
  private accountsSyncing: Promise<void> | null = null

  constructor(private cfg: ServerConfig) {}

  setHwid(hwid: string): void {
    this.hwid = hwid
  }

  get serverUrl(): string {
    return this.cfg.url
  }

  // ---------------- HTTP ----------------

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Raw<T>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: this.cfg.anonKey }
    // Khóa kiểu cũ (JWT anon) cần thêm Authorization; khóa mới sb_publishable_ thì không
    if (!this.cfg.anonKey.startsWith('sb_')) headers.Authorization = `Bearer ${this.cfg.anonKey}`
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT)
    try {
      const res = await fetch(`${this.cfg.url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(args),
        signal: ctrl.signal,
      })
      const text = await res.text()
      if (!res.ok) {
        let msg = text
        try {
          msg = (JSON.parse(text) as { message?: string }).message ?? text
        } catch {
          /* giữ nguyên nội dung */
        }
        return { ok: false, code: 'SYSTEM', error: `Server bản quyền báo lỗi (${res.status}): ${msg.slice(0, 200)}` }
      }
      return JSON.parse(text) as Raw<T>
    } catch {
      return { ok: false, code: 'NETWORK', error: 'Không kết nối được server bản quyền. Vui lòng kiểm tra Internet.' }
    } finally {
      clearTimeout(timer)
    }
  }

  private adminArgs(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { p_secret: this.adminSecret(), p_hwid: this.hwid, ...extra }
  }

  /** Mật khẩu admin server, hoặc chính Master Key vĩnh viễn đang đăng nhập */
  private adminSecret(): string | null {
    const d = db.get()
    if (d.session.mode === 'admin') return d.remote.adminSecret
    if (d.session.mode === 'license' && d.remote.info?.role === 'admin') return d.remote.key
    return null
  }

  // ---------------- Trạng thái cục bộ ----------------

  private now(): number {
    return Date.now() + db.get().remote.serverOffset
  }

  private storeInfo(info: RemoteLicenseInfo & { token?: string }): void {
    db.update((d) => {
      const { token, ...rest } = info
      d.remote.info = rest
      d.remote.key = info.key
      if (token) d.remote.token = token
      d.remote.syncedAt = Date.now()
      d.remote.serverOffset = info.serverTime - Date.now()
      d.remote.warning = null
    })
  }

  private endSession(warning: string | null): void {
    db.update((d) => {
      d.session = { mode: null, username: null }
      d.remote = { ...d.remote, key: null, token: null, info: null, pending: 0, adminSecret: null, warning, googleAccounts: null }
    })
    db.log('auth', `Phiên online kết thúc${warning ? `: ${warning}` : ''}`)
  }

  private emptySession(warning: string | null): SessionInfo {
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
      licenseMode: 'online',
      lastSyncAt: db.get().remote.syncedAt,
    }
  }

  private offlineTooLong(): boolean {
    const t = db.get().remote.syncedAt
    return !t || Date.now() - t > OFFLINE_GRACE
  }

  getSession(): SessionInfo {
    const d = db.get()
    const r = d.remote
    if (d.session.mode === 'admin' && r.adminSecret) {
      const lifetime = this.getPlans().find((p) => p.id === 'lifetime')
      return {
        ...this.emptySession(r.warning),
        loggedIn: true,
        role: 'admin',
        mode: 'admin',
        username: 'Admin server',
        planId: 'lifetime',
        planName: lifetime?.name ?? 'Gói Vĩnh Viễn',
      }
    }
    if (d.session.mode === 'license' && r.info && r.key && r.token) {
      const info = r.info
      const now = this.now()
      const sameDay = vnDay(info.serverTime) === vnDay(now)
      const usedToday = (sameDay ? info.usedToday : 0) + r.pending
      const expired = info.expiresAt !== null && now > info.expiresAt
      const dailyLimit = info.dailyLimit
      return {
        loggedIn: true,
        role: info.role,
        mode: 'license',
        username: null,
        licenseKey: info.key,
        planId: info.planId,
        planName: info.planName,
        activatedAt: info.activatedAt,
        expiresAt: info.expiresAt,
        daysLeft: info.expiresAt === null ? null : Math.max(0, Math.ceil((info.expiresAt - now) / DAY)),
        totalDays: info.totalDays,
        dailyLimit,
        usedToday,
        remainingToday: dailyLimit === null ? null : Math.max(0, dailyLimit - usedToday),
        expired,
        warning: r.warning,
        hwid: this.hwid,
        licenseMode: 'online',
        lastSyncAt: r.syncedAt,
      }
    }
    return this.emptySession(r.warning)
  }

  // ---------------- Đồng bộ ----------------

  async refreshConfig(): Promise<void> {
    const r = await this.rpc<RemoteConfig>('lic_public_config')
    if (r.ok) db.update((d) => (d.remote.config = r.data))
  }

  /** Lấy danh sách tài khoản Google tự động đăng nhập từ server (admin: đầy đủ, khách: tài khoản đang bật) */
  private refreshGoogleAccountsCache(): Promise<void> {
    if (this.accountsSyncing) return this.accountsSyncing
    this.accountsSyncing = this.doRefreshGoogleAccountsCache().finally(() => {
      this.accountsSyncing = null
    })
    return this.accountsSyncing
  }

  private async doRefreshGoogleAccountsCache(): Promise<void> {
    const d = db.get()
    if (!d.session.mode) return
    let ok = false
    if (this.adminSecret() && (d.session.mode === 'admin' || d.remote.info?.role === 'admin')) {
      const r = await this.rpc<GoogleAccount[]>('adm_google_accounts_list', this.adminArgs())
      if (r.ok) {
        db.update((x) => (x.remote.googleAccounts = r.data))
        ok = true
      }
    } else if (d.session.mode === 'license' && d.remote.key && d.remote.token) {
      const r = await this.rpc<GoogleAccount[]>('lic_google_accounts', {
        p_key: d.remote.key,
        p_hwid: this.hwid,
        p_token: d.remote.token,
      })
      if (r.ok) {
        db.update((x) => (x.remote.googleAccounts = r.data))
        ok = true
      }
    } else {
      ok = true
    }
    // Chỉ tính là đã đồng bộ khi thành công; lỗi mạng thì cho phép thử lại ngay lần sau
    this.accountsSyncedAt = ok ? Date.now() : 0
  }

  /** Bảo đảm danh sách tài khoản Google tự động đăng nhập đã đồng bộ (tối đa 1 phút gọi lại 1 lần) */
  async syncGoogleAccounts(): Promise<void> {
    const d = db.get()
    if (!d.session.mode) return
    if (Date.now() - this.accountsSyncedAt < 60_000) return
    await this.refreshGoogleAccountsCache()
  }

  /** Đồng bộ với server (gộp các lần gọi đồng thời) */
  refresh(): Promise<void> {
    if (!this.syncing) {
      this.syncing = this.doRefresh().finally(() => {
        this.syncing = null
      })
    }
    return this.syncing
  }

  private async doRefresh(): Promise<void> {
    const d = db.get()
    if (d.session.mode === 'admin') {
      // Admin: chỉ làm mới cấu hình; mật khẩu sai sẽ bị server từ chối ở từng thao tác
      await this.refreshConfig()
      await this.refreshGoogleAccountsCache()
      return
    }
    void this.refreshConfig()
    if (d.session.mode !== 'license' || !d.remote.key || !d.remote.token) return
    const pending = d.remote.pending
    const r = await this.rpc<RemoteLicenseInfo>('lic_validate', {
      p_key: d.remote.key,
      p_hwid: this.hwid,
      p_token: d.remote.token,
      p_pending: pending,
    })
    if (r.ok) {
      this.storeInfo(r.data)
      db.update((x) => (x.remote.pending = Math.max(0, x.remote.pending - pending)))
      void this.refreshGoogleAccountsCache()
    } else if (SESSION_ENDING.includes(r.code)) {
      this.endSession(r.error)
    } else if (r.code === 'NETWORK') {
      db.update(
        (x) =>
          (x.remote.warning = this.offlineTooLong()
            ? 'Mất kết nối server bản quyền quá 6 giờ — chức năng tạm khóa cho đến khi có Internet.'
            : 'Đang mất kết nối server bản quyền — bạn vẫn dùng được tạm thời, lượt dùng sẽ đồng bộ khi có mạng.'),
      )
    }
  }

  private async syncIfStale(): Promise<void> {
    const t = db.get().remote.syncedAt
    if (!t || Date.now() - t > SYNC_EVERY) await this.refresh()
  }

  // ---------------- Phiên người dùng ----------------

  async activateKey(input: string): Promise<Result<SessionInfo>> {
    const key = normalizeKey(input)
    if (!key) return fail('INVALID_KEY', 'Mã kích hoạt không đúng định dạng MRTHIEN-XXXX-XXXX-XXXX.')
    const d = db.get()
    const current = d.session.mode === 'license' ? d.remote : null
    const r = await this.rpc<RemoteLicenseInfo & { token: string }>('lic_activate', {
      p_key: key,
      p_hwid: this.hwid,
      p_current_key: current?.key ?? null,
      p_current_token: current?.token ?? null,
    })
    if (!r.ok) {
      db.log('auth', `Kích hoạt online thất bại: ${r.error}`)
      return r
    }
    this.storeInfo(r.data)
    db.update((x) => {
      x.session = { mode: 'license', username: null }
      x.remote.pending = 0
      x.remote.adminSecret = null
    })
    db.log('auth', `Kích hoạt online ${r.data.planName} bằng mã ${key}`)
    void this.refreshConfig()
    void this.refreshGoogleAccountsCache()
    return ok(this.getSession())
  }

  async adminLogin(_username: string, password: string, code?: string): Promise<Result<SessionInfo>> {
    const args: Record<string, unknown> = { p_secret: password, p_hwid: this.hwid }
    if (code && code.trim()) args.p_totp = code.trim()
    const r = await this.rpc<{ token?: string; twoFactorEnabled?: boolean } | true>('adm_login', args)
    if (!r.ok) return r
    // Server cũ trả `true`; server mới trả token phiên Admin (adm1....) sống 12 giờ sau khi qua 2FA
    const token = r.data === true ? password : r.data.token
    if (!token) return fail('SYSTEM', 'Server không trả về phiên đăng nhập Admin.')
    db.update((d) => {
      d.session = { mode: 'admin', username: 'Admin server' }
      d.remote = { ...d.remote, key: null, token: null, info: null, pending: 0, adminSecret: token, warning: null, syncedAt: Date.now() }
    })
    db.log('auth', 'Admin server đăng nhập')
    void this.refreshConfig()
    void this.refreshGoogleAccountsCache()
    return ok(this.getSession())
  }

  async logout(): Promise<SessionInfo> {
    const s = db.get().session
    const r = db.get().remote
    if (s.mode === 'admin' && r.adminSecret?.startsWith('adm1.')) {
      // Hủy phiên Admin trên server để token không còn dùng được sau khi đăng xuất
      await this.rpc('adm_logout', { p_secret: r.adminSecret, p_hwid: this.hwid })
    } else if (s.mode === 'license' && r.key && r.token) {
      // Gửi nốt lượt dùng còn nợ rồi hủy phiên trên server
      if (r.pending > 0) await this.rpc('lic_validate', { p_key: r.key, p_hwid: this.hwid, p_token: r.token, p_pending: r.pending })
      await this.rpc('lic_logout', { p_key: r.key, p_hwid: this.hwid, p_token: r.token })
    }
    this.endSession(null)
    return this.getSession()
  }

  async ensureActive(): Promise<Result<SessionInfo>> {
    if (db.get().session.mode) await this.syncIfStale()
    const s = this.getSession()
    if (!s.loggedIn) return fail('NOT_LOGGED_IN', s.warning ?? 'Vui lòng đăng nhập / kích hoạt license.')
    if (s.mode === 'license' && this.offlineTooLong()) {
      return fail('NETWORK', 'Không kết nối được server bản quyền quá 6 giờ. Vui lòng kết nối Internet để tiếp tục.')
    }
    if (s.expired) return fail('EXPIRED', 'Gói cước đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.')
    return ok(s)
  }

  async consumeUse(reason: string): Promise<Result<SessionInfo>> {
    const d = db.get()
    if (d.session.mode === 'admin') return this.ensureActive()
    if (d.session.mode !== 'license' || !d.remote.key || !d.remote.token) {
      return fail('NOT_LOGGED_IN', 'Vui lòng đăng nhập / kích hoạt license.')
    }
    // Còn lượt nợ do mất mạng: đồng bộ trước để server tính đúng giới hạn
    if (d.remote.pending > 0) await this.refresh()
    const cur = db.get().remote
    if (!cur.key || !cur.token) return fail('NOT_LOGGED_IN', cur.warning ?? 'Vui lòng đăng nhập lại.')
    const r = await this.rpc<RemoteLicenseInfo>('lic_consume', {
      p_key: cur.key,
      p_hwid: this.hwid,
      p_token: cur.token,
      p_reason: reason,
    })
    if (r.ok) {
      this.storeInfo(r.data)
      return ok(this.getSession())
    }
    if (SESSION_ENDING.includes(r.code)) {
      this.endSession(r.error)
      return r
    }
    if (r.code !== 'NETWORK') return r
    // Mất mạng: cho dùng tạm trong thời gian ân hạn, ghi nợ lượt dùng
    const s = this.getSession()
    if (this.offlineTooLong()) {
      return fail('NETWORK', 'Không kết nối được server bản quyền quá 6 giờ. Vui lòng kết nối Internet để tiếp tục.')
    }
    if (s.expired) return fail('EXPIRED', 'Gói cước đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.')
    if (s.dailyLimit !== null && s.usedToday >= s.dailyLimit) {
      return fail('LIMIT_REACHED', `Bạn đã dùng hết ${s.dailyLimit} lượt hôm nay. Lượt dùng sẽ được làm mới lúc 00:00.`)
    }
    db.update((x) => {
      x.remote.pending += 1
      x.remote.warning = 'Đang mất kết nối server bản quyền — lượt dùng sẽ được đồng bộ khi có mạng.'
    })
    db.log('system', `Trừ 1 lượt (chờ đồng bộ): ${reason}`)
    return ok(this.getSession())
  }

  // ---------------- Cấu hình ----------------

  getPlans(): PlanConfig[] {
    return db.get().remote.config?.plans ?? db.get().settings.plans
  }

  /** Cài đặt cục bộ (đường dẫn Chrome...) + cấu hình do Admin quản lý trên server */
  getSettings(): AppSettings {
    const local = db.get().settings
    const c = db.get().remote.config
    if (!c) return local
    return {
      ...local,
      plans: c.plans,
      zaloPhone: c.zaloPhone,
      payment: c.payment,
      allowUserAddTools: c.allowUserAddTools,
      chromeConsumesUse: c.chromeConsumesUse,
      defaultFlowUrl: c.defaultFlowUrl,
    }
  }

  // ---------------- Quản trị ----------------

  requireAdmin(): Result<SessionInfo> {
    const s = this.getSession()
    if (!s.loggedIn || s.role !== 'admin' || !this.adminSecret()) return fail('FORBIDDEN', 'Chức năng chỉ dành cho Admin.')
    return ok(s)
  }

  private mapRow(k: ServerKeyRow): KeyRecord {
    return { ...k }
  }

  async listKeys(): Promise<Result<KeyRecord[]>> {
    const r = await this.rpc<ServerKeyRow[]>('adm_list', this.adminArgs())
    return r.ok ? ok(r.data.map((k) => this.mapRow(k))) : r
  }

  /** Thực hiện thao tác admin rồi trả về danh sách mới */
  private async mutate(fn: string, extra: Record<string, unknown>): Promise<Result<KeyRecord[]>> {
    const r = await this.rpc<unknown>(fn, this.adminArgs(extra))
    if (!r.ok) return r
    return this.listKeys()
  }

  async generateKeys(planId: PlanId, count: number, boundHwid: string, note: string): Promise<Result<KeyRecord[]>> {
    const r = await this.rpc<ServerKeyRow[]>(
      'adm_generate',
      this.adminArgs({ p_plan: planId, p_count: Math.floor(count), p_bound_hwid: boundHwid, p_note: note }),
    )
    return r.ok ? ok(r.data.map((k) => this.mapRow(k))) : r
  }

  extendKey(key: string, days: number) {
    return this.mutate('adm_extend', { p_key: key, p_days: Math.floor(days) })
  }
  setBanned(key: string, banned: boolean) {
    return this.mutate('adm_set_banned', { p_key: key, p_banned: banned })
  }
  resetHwid(key: string) {
    return this.mutate('adm_reset_hwid', { p_key: key })
  }
  deleteKey(key: string) {
    return this.mutate('adm_delete', { p_key: key })
  }

  async resetUsage(key?: string): Promise<Result<true>> {
    if (!key) return fail('BAD_INPUT', 'Chế độ online: hãy reset lượt dùng cho từng mã trong danh sách Key.')
    const r = await this.rpc<true>('adm_reset_usage', this.adminArgs({ p_key: key }))
    return r.ok ? ok(true) : r
  }

  async inspectKey(input: string): Promise<Result<InspectKeyResult>> {
    const key = normalizeKey(input)
    if (!key) return fail('INVALID_KEY', 'Sai định dạng mã.')
    const list = await this.listKeys()
    if (!list.ok) return list
    const k = list.data.find((x) => x.key === key)
    if (!k) return fail('INVALID_KEY', 'Mã không tồn tại trên server (mã giả hoặc đã bị xóa).')
    const plan = this.getPlans().find((p) => p.id === k.planId)
    return ok({
      key,
      planId: k.planId,
      planName: plan?.name ?? k.planId,
      bound: !!k.boundHwid,
      signature: 'valid',
      validHere: (!k.boundHwid || k.boundHwid === this.hwid) && (!k.hwid || k.hwid === this.hwid),
      status: k.status,
    })
  }

  async updatePlans(plans: PlanConfig[]): Promise<Result<PlanConfig[]>> {
    const r = await this.rpc<RemoteConfig>(
      'adm_update_plans',
      this.adminArgs({
        p_plans: plans.map((p) => ({ id: p.id, name: p.name, price: p.price, dailyLimit: p.dailyLimit, audience: p.audience })),
      }),
    )
    if (!r.ok) return r
    db.update((d) => (d.remote.config = r.data))
    return ok(r.data.plans)
  }

  async updateSettings(patch: Partial<Omit<AppSettings, 'plans'>>): Promise<Result<AppSettings>> {
    const r = await this.rpc<RemoteConfig>(
      'adm_update_config',
      this.adminArgs({
        p_cfg: {
          zaloPhone: patch.zaloPhone,
          payment: patch.payment,
          allowUserAddTools: patch.allowUserAddTools,
          chromeConsumesUse: patch.chromeConsumesUse,
          defaultFlowUrl: patch.defaultFlowUrl,
        },
      }),
    )
    if (!r.ok) return r
    db.update((d) => (d.remote.config = r.data))
    return ok(this.getSettings())
  }

  // ---------------- Tài khoản Google tự động đăng nhập ----------------

  async listGoogleAccounts(): Promise<Result<GoogleAccount[]>> {
    const r = await this.rpc<GoogleAccount[]>('adm_google_accounts_list', this.adminArgs())
    if (!r.ok) return r
    db.update((d) => (d.remote.googleAccounts = r.data))
    return ok(r.data)
  }

  async saveGoogleAccounts(accounts: GoogleAccount[]): Promise<Result<GoogleAccount[]>> {
    const r = await this.rpc<GoogleAccount[]>(
      'adm_google_accounts_set',
      this.adminArgs({
        p_accounts: accounts.map((a) => ({
          id: a.id,
          email: a.email,
          password: a.password,
          totpSecret: a.totpSecret,
          toolUsername: a.toolUsername ?? '',
          toolPassword: a.toolPassword ?? '',
          note: a.note,
          enabled: a.enabled,
          createdAt: a.createdAt,
        })),
      }),
    )
    if (!r.ok) return r
    db.update((d) => (d.remote.googleAccounts = r.data))
    return ok(r.data)
  }

  async changeAdminPassword(_username: string, oldPass: string, newPass: string): Promise<Result<true>> {
    const r = await this.rpc<true>('adm_change_secret', this.adminArgs({ p_new: newPass, p_old: oldPass }))
    return r.ok ? ok(true) : r
  }

  async totpStatus(): Promise<Result<TotpStatus>> {
    const r = await this.rpc<TotpStatus>('adm_totp_status', this.adminArgs())
    return r.ok ? ok(r.data) : r
  }

  async totpSetup(): Promise<Result<TotpSetup>> {
    const r = await this.rpc<{ secret: string }>('adm_totp_setup', this.adminArgs())
    if (!r.ok) return r
    const secret = r.data.secret
    return ok({ secret, otpauthUrl: otpauthUrl(secret, 'Admin') })
  }

  async totpEnable(code: string): Promise<Result<string[]>> {
    const r = await this.rpc<string[]>('adm_totp_enable', this.adminArgs({ p_code: code }))
    return r.ok ? ok(r.data) : r
  }

  async totpDisable(code: string): Promise<Result<true>> {
    const r = await this.rpc<true>('adm_totp_disable', this.adminArgs({ p_code: code }))
    return r.ok ? ok(true) : r
  }

  // ---------------- Kho tool tập trung ----------------

  /** Danh sách tool theo quyền hiện tại (Admin thấy tất cả, khách thấy theo gói) */
  async catalog(): Promise<Result<CatalogTool[]>> {
    const d = db.get()
    if (this.adminSecret() && (d.session.mode === 'admin' || d.remote.info?.role === 'admin')) {
      const r = await this.rpc<CatalogTool[]>('adm_tools_list', this.adminArgs())
      return r.ok ? ok(r.data) : r
    }
    if (d.session.mode !== 'license' || !d.remote.key || !d.remote.token) {
      return fail('NOT_LOGGED_IN', 'Vui lòng đăng nhập / kích hoạt license.')
    }
    const r = await this.rpc<CatalogTool[]>('lic_tools_list', { p_key: d.remote.key, p_hwid: this.hwid, p_token: d.remote.token })
    if (!r.ok && SESSION_ENDING.includes(r.code)) this.endSession(r.error)
    return r.ok ? ok(r.data) : r
  }

  async catalogUpsert(tool: Record<string, unknown>): Promise<Result<CatalogTool[]>> {
    const r = await this.rpc<CatalogTool[]>('adm_tool_upsert', this.adminArgs({ p_tool: tool }))
    return r.ok ? ok(r.data) : r
  }

  /** Key tool của khách đang đăng nhập (cấp mới nếu chưa có) */
  async toolKeyGet(toolId: string): Promise<Result<ToolKeyGrant | null>> {
    const d = db.get()
    if (d.session.mode !== 'license' || !d.remote.key || !d.remote.token) return ok(null)
    const r = await this.rpc<ToolKeyGrant | null>('lic_tool_key_get', {
      p_key: d.remote.key,
      p_hwid: this.hwid,
      p_token: d.remote.token,
      p_tool: toolId,
    })
    if (!r.ok && SESSION_ENDING.includes(r.code)) this.endSession(r.error)
    return r.ok ? ok(r.data) : r
  }

  async toolKeysList(toolId: string): Promise<Result<ToolKeyRecord[]>> {
    const r = await this.rpc<ToolKeyRecord[]>('adm_tool_keys_list', this.adminArgs({ p_tool: toolId }))
    return r.ok ? ok(r.data) : r
  }

  async toolKeysAdd(toolId: string, values: string, note: string): Promise<Result<ToolKeyRecord[]>> {
    const r = await this.rpc<ToolKeyRecord[]>('adm_tool_keys_add', this.adminArgs({ p_tool: toolId, p_values: values, p_note: note }))
    return r.ok ? ok(r.data) : r
  }

  async toolKeyAction(id: string, action: 'release' | 'delete'): Promise<Result<ToolKeyRecord[]>> {
    const r = await this.rpc<ToolKeyRecord[]>('adm_tool_key_action', this.adminArgs({ p_id: id, p_action: action }))
    return r.ok ? ok(r.data) : r
  }

  async toolKeysReclaim(toolId: string): Promise<Result<ToolKeyRecord[]>> {
    const r = await this.rpc<ToolKeyRecord[]>('adm_tool_keys_reclaim', this.adminArgs({ p_tool: toolId }))
    return r.ok ? ok(r.data) : r
  }

  async catalogDelete(id: string): Promise<Result<CatalogTool[]>> {
    const r = await this.rpc<CatalogTool[]>('adm_tool_delete', this.adminArgs({ p_id: id }))
    return r.ok ? ok(r.data) : r
  }

  async logs(): Promise<Result<LogEntry[]>> {
    const r = await this.rpc<ServerLog[]>('adm_logs', this.adminArgs({ p_limit: 300 }))
    if (!r.ok) return r
    return ok(
      r.data.map((l) => {
        const [type, label] = ACTION_LABEL[l.action] ?? ['system', l.action]
        return {
          ts: l.ts,
          type,
          message: [label, l.key, l.detail, l.hwid ? `· máy ${l.hwid.slice(0, 9)}…` : ''].filter(Boolean).join(' '),
        }
      }),
    )
  }
}
