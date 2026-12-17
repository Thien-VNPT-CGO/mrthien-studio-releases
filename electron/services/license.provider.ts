/**
 * Lớp chọn chế độ bản quyền.
 *  - Có cấu hình server (license-server.json) => ONLINE (RemoteLicenseService)
 *  - Không có => OFFLINE (LocalLicenseService, mã ký số tại máy)
 * main.ts chỉ làm việc với interface LicenseBackend, không cần biết đang ở chế độ nào.
 */
import type {
  AppSettings,
  CatalogTool,
  GoogleAccount,
  ToolKeyGrant,
  ToolKeyRecord,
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
import { db } from '../database/db'
import { decorateGoogleAccounts, sanitizeGoogleAccounts, validateGoogleAccounts } from './google-accounts.service'
import { license as local } from './license.service'
import { RemoteLicenseService } from './license.remote'
import { getServerConfig } from './server-config'

export interface LicenseBackend {
  readonly mode: 'offline' | 'online'
  readonly serverUrl: string | null
  setHwid(hwid: string): void
  /** Đồng bộ với server (online); offline không làm gì */
  refresh(): Promise<void>
  getSession(): SessionInfo
  getSettings(): AppSettings
  activateKey(key: string): Promise<Result<SessionInfo>>
  adminLogin(username: string, password: string, code?: string): Promise<Result<SessionInfo>>
  totpStatus(): Promise<Result<TotpStatus>>
  totpSetup(): Promise<Result<TotpSetup>>
  totpEnable(code: string): Promise<Result<string[]>>
  totpDisable(code: string): Promise<Result<true>>
  logout(): Promise<SessionInfo>
  ensureActive(): Promise<Result<SessionInfo>>
  consumeUse(reason: string): Promise<Result<SessionInfo>>
  requireAdmin(): Result<SessionInfo>
  generateKeys(planId: PlanId, count: number, boundHwid: string, note: string): Promise<Result<KeyRecord[]>>
  listKeys(): Promise<Result<KeyRecord[]>>
  extendKey(key: string, days: number): Promise<Result<KeyRecord[]>>
  setBanned(key: string, banned: boolean): Promise<Result<KeyRecord[]>>
  resetHwid(key: string): Promise<Result<KeyRecord[]>>
  deleteKey(key: string): Promise<Result<KeyRecord[]>>
  inspectKey(key: string): Promise<Result<InspectKeyResult>>
  updatePlans(plans: PlanConfig[]): Promise<Result<PlanConfig[]>>
  updateSettings(patch: Partial<Omit<AppSettings, 'plans'>>): Promise<Result<AppSettings>>
  changeAdminPassword(username: string, oldPass: string, newPass: string): Promise<Result<true>>
  resetUsage(key?: string): Promise<Result<true>>
  logs(): Promise<Result<LogEntry[]>>
  /** Kho tool tập trung (chỉ có ở chế độ online) */
  catalog(): Promise<Result<CatalogTool[]>>
  catalogUpsert(tool: Record<string, unknown>): Promise<Result<CatalogTool[]>>
  catalogDelete(id: string): Promise<Result<CatalogTool[]>>
  toolKeyGet(toolId: string): Promise<Result<ToolKeyGrant | null>>
  toolKeysList(toolId: string): Promise<Result<ToolKeyRecord[]>>
  toolKeysAdd(toolId: string, values: string, note: string): Promise<Result<ToolKeyRecord[]>>
  toolKeyAction(id: string, action: 'release' | 'delete'): Promise<Result<ToolKeyRecord[]>>
  toolKeysReclaim(toolId: string): Promise<Result<ToolKeyRecord[]>>
  /** Tài khoản Google dùng để tự động đăng nhập Google Flow (Admin quản lý) */
  listGoogleAccounts(): Promise<Result<GoogleAccount[]>>
  saveGoogleAccounts(accounts: GoogleAccount[]): Promise<Result<GoogleAccount[]>>
  /** Đồng bộ danh sách tài khoản Google (online); offline không làm gì */
  syncGoogleAccounts(): Promise<void>
  googleAccountsForLogin(): GoogleAccount[]
}

const fail = <T>(code: 'BAD_INPUT', error: string): Result<T> => ({ ok: false, code, error })
const ok = <T>(data: T): Result<T> => ({ ok: true, data })

const NEED_ONLINE = 'Kho tool tập trung cần bật server bản quyền online (license-server.json).'

class OfflineBackend implements LicenseBackend {
  readonly mode = 'offline' as const
  readonly serverUrl = null
  setHwid = (h: string) => local.setHwid(h)
  refresh = async () => undefined
  getSession = () => local.getSession()
  getSettings = () => db.get().settings
  activateKey = async (k: string) => local.activateKey(k)
  adminLogin = async (u: string, p: string, c?: string) => local.adminLogin(u, p, c)
  totpStatus = async () => local.totpStatus()
  totpSetup = async () => local.totpSetup()
  totpEnable = async (c: string) => local.totpEnable(c)
  totpDisable = async (c: string) => local.totpDisable(c)
  logout = async () => local.logout()
  ensureActive = async () => local.ensureActive()
  consumeUse = async (r: string) => local.consumeUse(r)
  requireAdmin = () => local.requireAdmin()
  generateKeys = async (p: PlanId, c: number, h: string, n: string) => local.generateKeys(p, c, h, n)
  listKeys = async (): Promise<Result<KeyRecord[]>> => ({ ok: true, data: local.listKeys() })
  extendKey = async (k: string, d: number) => local.extendKey(k, d)
  setBanned = async (k: string, b: boolean) => local.setBanned(k, b)
  resetHwid = async (k: string) => local.resetHwid(k)
  deleteKey = async (k: string) => local.deleteKey(k)
  inspectKey = async (k: string) => local.inspectKey(k)
  updatePlans = async (p: PlanConfig[]) => local.updatePlans(p)
  changeAdminPassword = async (u: string, o: string, n: string) => local.changeAdminPassword(u, o, n)
  logs = async (): Promise<Result<LogEntry[]>> => ({ ok: true, data: db.get().logs.slice(0, 300) })
  catalog = async (): Promise<Result<CatalogTool[]>> => ({ ok: true, data: [] })
  catalogUpsert = async (): Promise<Result<CatalogTool[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  catalogDelete = async (): Promise<Result<CatalogTool[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  toolKeyGet = async (): Promise<Result<ToolKeyGrant | null>> => ({ ok: true, data: null })
  toolKeysList = async (): Promise<Result<ToolKeyRecord[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  toolKeysAdd = async (): Promise<Result<ToolKeyRecord[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  toolKeyAction = async (): Promise<Result<ToolKeyRecord[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  toolKeysReclaim = async (): Promise<Result<ToolKeyRecord[]>> => ({ ok: false, code: 'BAD_INPUT', error: NEED_ONLINE })
  syncGoogleAccounts = async () => undefined
  listGoogleAccounts = async (): Promise<Result<GoogleAccount[]>> => ok(decorateGoogleAccounts(db.get().googleAccounts))
  saveGoogleAccounts = async (accounts: GoogleAccount[]): Promise<Result<GoogleAccount[]>> => {
    if (!Array.isArray(accounts)) return fail('BAD_INPUT', 'Danh sách tài khoản Google không hợp lệ.')
    const clean = sanitizeGoogleAccounts(accounts)
    const err = validateGoogleAccounts(clean)
    if (err) return fail('BAD_INPUT', err)
    db.update((d) => (d.googleAccounts = clean))
    db.log('admin', `Cập nhật tài khoản Google tự động đăng nhập (${clean.length})`)
    return ok(decorateGoogleAccounts(clean))
  }
  googleAccountsForLogin = () => db.get().googleAccounts.filter((a) => a.enabled && a.email && a.password)

  resetUsage = async (): Promise<Result<true>> => {
    local.resetUsageToday()
    return { ok: true, data: true }
  }

  updateSettings = async (patch: Partial<Omit<AppSettings, 'plans'>>): Promise<Result<AppSettings>> => {
    db.update((d) => {
      const s = d.settings
      if (typeof patch.zaloPhone === 'string') s.zaloPhone = patch.zaloPhone.replace(/[^0-9]/g, '') || s.zaloPhone
      if (patch.payment) s.payment = { ...s.payment, ...patch.payment }
      if (typeof patch.allowUserAddTools === 'boolean') s.allowUserAddTools = patch.allowUserAddTools
      if (typeof patch.chromeConsumesUse === 'boolean') s.chromeConsumesUse = patch.chromeConsumesUse
      if (typeof patch.defaultFlowUrl === 'string' && /^https?:\/\//.test(patch.defaultFlowUrl)) {
        s.defaultFlowUrl = patch.defaultFlowUrl
      }
    })
    db.log('admin', 'Cập nhật cài đặt hệ thống')
    return { ok: true, data: db.get().settings }
  }
}

class OnlineBackend implements LicenseBackend {
  readonly mode = 'online' as const
  constructor(private r: RemoteLicenseService) {}
  get serverUrl() {
    return this.r.serverUrl
  }
  setHwid = (h: string) => this.r.setHwid(h)
  refresh = () => this.r.refresh()
  getSession = () => this.r.getSession()
  getSettings = () => this.r.getSettings()
  activateKey = (k: string) => this.r.activateKey(k)
  adminLogin = (u: string, p: string, c?: string) => this.r.adminLogin(u, p, c)
  totpStatus = () => this.r.totpStatus()
  totpSetup = () => this.r.totpSetup()
  totpEnable = (c: string) => this.r.totpEnable(c)
  totpDisable = (c: string) => this.r.totpDisable(c)
  logout = () => this.r.logout()
  ensureActive = () => this.r.ensureActive()
  consumeUse = (reason: string) => this.r.consumeUse(reason)
  requireAdmin = () => this.r.requireAdmin()
  generateKeys = (p: PlanId, c: number, h: string, n: string) => this.r.generateKeys(p, c, h, n)
  listKeys = () => this.r.listKeys()
  extendKey = (k: string, d: number) => this.r.extendKey(k, d)
  setBanned = (k: string, b: boolean) => this.r.setBanned(k, b)
  resetHwid = (k: string) => this.r.resetHwid(k)
  deleteKey = (k: string) => this.r.deleteKey(k)
  inspectKey = (k: string) => this.r.inspectKey(k)
  updatePlans = (p: PlanConfig[]) => this.r.updatePlans(p)
  updateSettings = (p: Partial<Omit<AppSettings, 'plans'>>) => this.r.updateSettings(p)
  changeAdminPassword = (u: string, o: string, n: string) => this.r.changeAdminPassword(u, o, n)
  resetUsage = (k?: string) => this.r.resetUsage(k)
  logs = () => this.r.logs()
  catalog = () => this.r.catalog()
  catalogUpsert = (t: Record<string, unknown>) => this.r.catalogUpsert(t)
  catalogDelete = (id: string) => this.r.catalogDelete(id)
  toolKeyGet = (toolId: string) => this.r.toolKeyGet(toolId)
  toolKeysList = (toolId: string) => this.r.toolKeysList(toolId)
  toolKeysAdd = (toolId: string, values: string, note: string) => this.r.toolKeysAdd(toolId, values, note)
  toolKeyAction = (id: string, action: 'release' | 'delete') => this.r.toolKeyAction(id, action)
  toolKeysReclaim = (toolId: string) => this.r.toolKeysReclaim(toolId)
  syncGoogleAccounts = () => this.r.syncGoogleAccounts()
  listGoogleAccounts = async (): Promise<Result<GoogleAccount[]>> => {
    const r = await this.r.listGoogleAccounts()
    return r.ok ? ok(decorateGoogleAccounts(r.data)) : r
  }
  saveGoogleAccounts = async (accounts: GoogleAccount[]): Promise<Result<GoogleAccount[]>> => {
    if (!Array.isArray(accounts)) return fail('BAD_INPUT', 'Danh sách tài khoản Google không hợp lệ.')
    const clean = sanitizeGoogleAccounts(accounts)
    const err = validateGoogleAccounts(clean)
    if (err) return fail('BAD_INPUT', err)
    const r = await this.r.saveGoogleAccounts(clean)
    return r.ok ? ok(decorateGoogleAccounts(r.data)) : r
  }
  googleAccountsForLogin = () =>
    (db.get().remote.googleAccounts ?? []).filter((a) => a.enabled && a.email && a.password)
}

let backend: LicenseBackend | null = null

/** Gọi sau app.whenReady() */
export function initLicense(): LicenseBackend {
  const cfg = getServerConfig()
  backend = cfg ? new OnlineBackend(new RemoteLicenseService(cfg)) : new OfflineBackend()
  return backend
}

export function lic(): LicenseBackend {
  if (!backend) throw new Error('License chưa được khởi tạo')
  return backend
}
