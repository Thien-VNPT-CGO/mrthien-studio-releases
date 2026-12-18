/**
 * Entry point Electron: tạo cửa sổ, đăng ký IPC, kiểm tra quyền ở phía main.
 * Mọi kiểm tra license/lượt dùng đều nằm ở main process => renderer không thể vượt qua.
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, Tray, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AppSettings,
  BatchOpenOptions,
  CatalogTool,
  CatalogToolInput,
  ToolKeyGrant,
  ChromeProfileInput,
  DialogFilter,
  EmbedLayoutRect,
  ToolEmbedState,
  ErrorCode,
  FlowLayoutRect,
  FlowNavAction,
  FlowViewState,
  GoogleAccount,
  PlanConfig,
  PlanId,
  Result,
  SessionInfo,
  ToolInput,
} from '../shared/types'
import { db } from './database/db'
import { chrome } from './services/chrome.service'
import { getHwid } from './services/hwid.service'
import { launcher } from './services/launcher.service'
import { updater } from './services/updater.service'
import { flowViews } from './services/flow-view.service'
import { googleLogin } from './services/google-login.service'
import { toolLogin } from './services/tool-login.service'
import { catalog, catalogRunId, listZipEntries } from './services/catalog.service'
import { embedTools } from './services/embed.service'
import { initLicense, lic } from './services/license.provider'

process.env.APP_ROOT = path.join(__dirname, '..')
const DEV_URL = process.env.VITE_DEV_SERVER_URL
const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

// Cho phép chỉ định thư mục dữ liệu riêng (chạy portable / thử nghiệm)
if (process.env.MRTHIEN_DATA_DIR) app.setPath('userData', path.resolve(process.env.MRTHIEN_DATA_DIR))

let win: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let trayHintShown = false

function iconPath(): string | undefined {
  const p = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(process.env.APP_ROOT!, 'build', 'icon.png')
  return fs.existsSync(p) ? p : undefined
}

function showMainWindow(): void {
  if (!win || win.isDestroyed()) {
    createWindow()
    return
  }
  if (!win.isVisible()) win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
}

/** Ẩn cửa sổ xuống khay hệ thống; tool đang nhúng vẫn tiếp tục chạy ngầm */
function hideToTray(): void {
  if (!win || win.isDestroyed() || !tray) return
  win.hide()
  if (!trayHintShown) {
    trayHintShown = true
    try {
      tray.displayBalloon({
        iconType: 'info',
        title: 'Studio vẫn chạy nền',
        content: 'Tool đang chạy tiếp trong khay hệ thống. Bấm đúp biểu tượng khay để mở lại Studio.',
      })
    } catch {
      /* bỏ qua */
    }
  }
}

function quitApp(): void {
  isQuitting = true
  app.quit()
}

async function createTray(): Promise<void> {
  if (tray) return
  try {
    const p = iconPath()
    let img = p ? nativeImage.createFromPath(p) : nativeImage.createEmpty()
    if (img.isEmpty()) {
      try {
        img = await app.getFileIcon(process.execPath, { size: 'small' })
      } catch {
        /* bỏ qua */
      }
    }
    if (img.isEmpty()) return
    tray = new Tray(img.resize({ width: 16, height: 16 }))
    tray.setToolTip('Mr.Thiên - Studio Đa Ngành AI')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Mở Studio', click: () => showMainWindow() },
        { label: 'Ẩn xuống khay', click: () => hideToTray() },
        { type: 'separator' },
        { label: 'Thoát hẳn Studio (tool vẫn chạy)', click: () => quitApp() },
      ]),
    )
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
  } catch (e) {
    tray = null
    console.error('[tray] Không tạo được biểu tượng khay:', (e as Error).message)
  }
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function broadcastSession(): void {
  const s = lic().getSession()
  // Hết quyền dùng (đăng xuất, bị khóa, hết hạn, bắt buộc cập nhật) => đóng các khung Flow nhúng
  if ((!s.loggedIn || s.expired || updater.blocked) && flowViews.openIds().length) flowViews.closeAll()
  send('session:changed', s)
}

const ok = <T>(data: T): Result<T> => ({ ok: true, data })
const fail = <T>(code: ErrorCode, error: string): Result<T> => ({ ok: false, code, error })

/** Phiên hiện tại có phải Admin không (khách dùng license key => role 'user') */
const isAdminSession = (): boolean => lic().getSession().role === 'admin'

/** Không gửi URL Flow về renderer cho khách (tránh copy link công cụ) */
const redactFlow = (st: FlowViewState): FlowViewState => (isAdminSession() ? st : { ...st, url: '' })

/** Đăng ký IPC với bắt lỗi tập trung */
function handle<A extends unknown[], R>(
  channel: string,
  fn: (...args: A) => Result<R> | Promise<Result<R>>,
): void {
  ipcMain.handle(channel, async (_e: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      return await fn(...(args as A))
    } catch (e) {
      db.log('system', `Lỗi ${channel}: ${(e as Error).message}`)
      return fail('SYSTEM', `Lỗi hệ thống: ${(e as Error).message}`)
    }
  })
}

const MSG_UPDATE_REQUIRED =
  'Phiên bản này đã ngừng hỗ trợ. Vui lòng cập nhật lên bản mới nhất để tiếp tục sử dụng.'

/** Kiểm tra quyền dùng: bắt buộc cập nhật > license */
function gateActive(): Promise<Result<SessionInfo>> {
  if (updater.blocked) return Promise.resolve(fail('UPDATE_REQUIRED', MSG_UPDATE_REQUIRED))
  return lic().ensureActive()
}

function gateConsume(reason: string): Promise<Result<SessionInfo>> {
  if (updater.blocked) return Promise.resolve(fail('UPDATE_REQUIRED', MSG_UPDATE_REQUIRED))
  return lic().consumeUse(reason)
}

async function canManageTools(): Promise<Result<SessionInfo>> {
  const s = await gateActive()
  if (!s.ok) return s
  if (s.data.role !== 'admin' && !lic().getSettings().allowUserAddTools) {
    return fail('FORBIDDEN', 'Tài khoản của bạn không có quyền thêm/sửa tool. Liên hệ Admin.')
  }
  return s
}

function registerIpc(): void {
  // ---------- Cửa sổ & tiện ích ----------
  handle('win:minimize', () => {
    if (tray) {
      hideToTray()
      return ok(undefined)
    }
    win?.minimize()
    return ok(undefined)
  })
  handle('win:toggleMaximize', () => {
    if (win?.isMaximized()) win.unmaximize()
    else win?.maximize()
    return ok(win?.isMaximized() ?? false)
  })
  handle('win:close', () => ok(win?.close()))
  handle('app:info', () =>
    ok({ version: app.getVersion(), dataDir: db.dataDir, licenseMode: lic().mode, serverUrl: lic().serverUrl }),
  )
  handle('app:copy', (text: string) => ok(clipboard.writeText(String(text))))
  handle('app:openExternal', async (url: string) => {
    if (!/^https:\/\//i.test(url)) return fail('BAD_INPUT', 'Chỉ mở được liên kết https.')
    await shell.openExternal(url)
    return ok(true)
  })
  handle('app:openDataDir', async () => {
    await shell.openPath(db.dataDir)
    return ok(true)
  })
  handle('app:pickFile', async (title: string, filters: DialogFilter[]) => {
    const r = await dialog.showOpenDialog(win!, { title, filters, properties: ['openFile'] })
    return ok(r.canceled ? null : r.filePaths[0])
  })
  handle('app:readImage', (filePath: string) => {
    const ext = path.extname(filePath).slice(1).toLowerCase()
    const mime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', svg: 'image/svg+xml' } as Record<string, string>)[ext]
    if (!mime) return fail('BAD_INPUT', 'Định dạng ảnh không hỗ trợ.')
    const buf = fs.readFileSync(filePath)
    if (buf.length > 2 * 1024 * 1024) return fail('BAD_INPUT', 'Ảnh tối đa 2MB.')
    return ok(`data:${mime};base64,${buf.toString('base64')}`)
  })
  handle('settings:get', () => ok(lic().getSettings()))

  // ---------- Tự cập nhật ----------
  handle('update:status', () => ok(updater.get()))
  handle('update:check', async () => ok(await updater.check()))
  handle('update:install', () =>
    updater.install() ? ok(true) : fail('BAD_INPUT', 'Bản cập nhật chưa tải xong.'),
  )

  // ---------- Xác thực ----------
  handle('auth:session', () => ok(lic().getSession()))
  handle('auth:refresh', async () => {
    await lic().refresh()
    broadcastSession()
    return ok(lic().getSession())
  })
  handle('auth:activate', async (key: string) => {
    const r = await lic().activateKey(String(key))
    broadcastSession()
    return r
  })
  handle('auth:adminLogin', async (u: string, p: string, code?: string | null) => {
    const r = await lic().adminLogin(String(u), String(p), code ? String(code) : undefined)
    broadcastSession()
    return r
  })
  handle('auth:logout', async () => {
    const s = await lic().logout()
    broadcastSession()
    return ok(s)
  })

  // ---------- Tool .exe ----------
  handle('tools:list', () => ok({ tools: launcher.list(), running: launcher.running() }))
  handle('tools:add', async (input: ToolInput) => {
    const c = await canManageTools()
    return c.ok ? launcher.add(input) : c
  })
  handle('tools:update', async (id: string, input: ToolInput) => {
    const c = await canManageTools()
    return c.ok ? launcher.update(id, input) : c
  })
  handle('tools:remove', async (id: string) => {
    const c = await canManageTools()
    return c.ok ? launcher.remove(id) : c
  })
  handle('tools:extractIcon', async (exePath: string) => ok(await launcher.extractIcon(exePath)))
  handle('tools:launch', async (id: string, embed?: boolean) => {
    const tool = launcher.list().find((t) => t.id === id)
    if (!tool) return fail('NOT_FOUND', 'Không tìm thấy tool.')
    if (!fs.existsSync(tool.exePath)) return fail('NOT_FOUND', `File không còn tồn tại: ${tool.exePath}`)
    if (launcher.running()[id]) return fail('BAD_INPUT', `"${tool.name}" đang chạy.`)
    // Trừ lượt trước (server kiểm tra hạn + giới hạn), sau đó mới chạy
    const used = await gateConsume(`Chạy tool "${tool.name}"`)
    broadcastSession()
    if (!used.ok) return used
    const run = launcher.launch(id)
    if (!run.ok) return run
    if (embed) embedTools.begin({ id, name: tool.name, pid: run.data, exePath: tool.exePath })
    return ok({ pid: run.data, embedId: embed ? id : null })
  })
  // ---------- Kho tool tập trung ----------
  const findCatalog = async (id: string): Promise<Result<CatalogTool>> => {
    const list = await lic().catalog()
    if (!list.ok) return list
    catalog.prune(list.data)
    const t = list.data.find((x) => x.id === id)
    return t ? ok(t) : fail('NOT_FOUND', 'Tool không còn trong kho (Admin đã gỡ).')
  }
  handle('catalog:list', async () => {
    if (lic().mode !== 'online') return ok([])
    const list = await lic().catalog()
    if (!list.ok) return list
    catalog.prune(list.data)
    return ok(catalog.states(list.data))
  })
  handle('catalog:install', async (id: string) => {
    const a = await gateActive()
    if (!a.ok) return a
    const t = await findCatalog(String(id))
    if (!t.ok) return t
    const r = await catalog.install(t.data)
    return r.ok ? ok(true) : r
  })
  handle('catalog:launch', async (id: string, embed?: boolean) => {
    const a = await gateActive()
    if (!a.ok) return a
    const t = await findCatalog(String(id))
    if (!t.ok) return t
    if (!t.data.allowed) {
      return fail('FORBIDDEN', `"${t.data.name}" chỉ dành cho ${t.data.minPlanName ?? 'gói cao hơn'}. Vui lòng nâng cấp gói.`)
    }
    if (launcher.running()[catalogRunId(t.data.id)]) return fail('BAD_INPUT', `"${t.data.name}" đang chạy.`)
    // Chưa tải / có bản mới => tải trước (chưa trừ lượt nếu tải lỗi)
    if (!catalog.isInstalled(t.data)) {
      const ins = await catalog.install(t.data)
      if (!ins.ok) return ins
    }
    // Tool cần key riêng: lấy key của khách trước khi trừ lượt (hết key thì không trừ)
    let key: ToolKeyGrant | null = null
    if (t.data.useKeys) {
      const k = await lic().toolKeyGet(t.data.id)
      if (!k.ok) return k
      key = k.data
    }
    const used = await gateConsume(`Chạy tool "${t.data.name}" (kho)`)
    broadcastSession()
    if (!used.ok) return used
    const run = catalog.launch(t.data)
    if (!run.ok) return run
    const runId = catalogRunId(t.data.id)
    if (embed) {
      const inst = db.get().managedTools[t.data.id]
      embedTools.begin({ id: runId, name: t.data.name, pid: run.data, exePath: inst?.exePath ?? '' })
    }
    return ok({ pid: run.data, key, embedId: embed ? runId : null })
  })
  handle('catalog:key', async (id: string) => {
    const a = await gateActive()
    if (!a.ok) return a
    return lic().toolKeyGet(String(id))
  })
  handle('catalog:stop', (id: string) => launcher.stop(catalogRunId(String(id))))

  handle('tools:stop', async (id: string) => launcher.stop(id))

  // ---------- Nhúng cửa sổ tool vào Studio ----------
  handle('embed:list', () => ok(embedTools.list()))
  handle('embed:attach', (id: string) => {
    const sid = String(id)
    const info = launcher.detail(sid)
    if (!info) return fail<ToolEmbedState>('NOT_FOUND', 'Tool không còn chạy để đưa vào Studio.')
    embedTools.begin({ id: sid, name: info.name, pid: info.pid, exePath: info.exePath })
    const st = embedTools.list().find((x) => x.id === sid)
    return st ? ok(st) : fail<ToolEmbedState>('SYSTEM', 'Không mở được khung nhúng tool.')
  })
  handle('embed:detach', (id: string) => {
    embedTools.detach(String(id))
    return ok(true)
  })
  handle('embed:stop', async (id: string) => {
    await launcher.stop(String(id))
    embedTools.forget(String(id))
    return ok(true)
  })
  ipcMain.on('embed:layout', (_e, rects: EmbedLayoutRect[]) => {
    if (Array.isArray(rects)) embedTools.layout(rects.slice(0, 16))
  })

  // ---------- Chrome Flow ----------
  const chromeCheck = (): Promise<Result<SessionInfo>> =>
    lic().getSettings().chromeConsumesUse ? gateConsume('Mở Chrome Flow') : gateActive()

  handle('chrome:list', () => ok({ profiles: chrome.list(), running: chrome.running(), chromePath: chrome.resolvePath() }))
  handle('chrome:detect', () => {
    const p = chrome.detect()
    if (!p) return fail('NOT_FOUND', 'Không tự tìm thấy Chrome. Vui lòng chọn thủ công.')
    return chrome.setPath(p)
  })
  handle('chrome:setPath', (p: string) => chrome.setPath(String(p)))
  handle('chrome:create', async (input: ChromeProfileInput) => {
    const c = await gateActive()
    return c.ok ? chrome.create(input) : c
  })
  handle('chrome:createMany', async (prefix: string, count: number) => {
    const c = await gateActive()
    return c.ok ? chrome.createMany(String(prefix), Number(count)) : c
  })
  handle('chrome:update', async (id: string, input: ChromeProfileInput) => {
    const c = await gateActive()
    return c.ok ? chrome.update(id, input) : c
  })
  handle('chrome:remove', async (id: string) => {
    await flowViews.clearData(String(id))
    return chrome.remove(id)
  })
  handle('chrome:open', async (id: string) => {
    if (!isAdminSession()) return fail('FORBIDDEN', 'Mở Chrome ngoài chỉ dành cho Admin. Hãy dùng Google Flow trong tool.')
    const c = await chromeCheck()
    if (!c.ok) return c
    const r = chrome.open(id)
    broadcastSession()
    return r
  })
  handle('chrome:openBatch', async (opts: BatchOpenOptions) => {
    if (!isAdminSession()) return fail('FORBIDDEN', 'Mở Chrome ngoài chỉ dành cho Admin.')
    const c = await gateActive()
    if (!c.ok) return c
    const r = await chrome.openBatch(opts, chromeCheck, (done, total, name) =>
      send('chrome:batchProgress', { done, total, name }),
    )
    broadcastSession()
    return r
  })
  // ---------- Flow nhúng trong app ----------
  handle('flow:list', () => ok(flowViews.list().map(redactFlow)))
  handle('flow:open', async (id: string) => {
    if (!flowViews.isOpen(String(id))) {
      const c = await chromeCheck()
      broadcastSession()
      if (!c.ok) return c
      // Online: đồng bộ danh sách tài khoản Google tự động đăng nhập từ server (không chặn việc mở khung)
      void lic().syncGoogleAccounts()
    }
    const r = flowViews.open(String(id))
    return r.ok ? ok(redactFlow(r.data)) : r
  })
  handle('flow:close', (id: string) => ok(flowViews.close(String(id))))
  handle('flow:closeAll', () => ok(flowViews.closeAll()))
  handle('flow:nav', (id: string, action: FlowNavAction, url?: string) => {
    if ((action === 'external' || action === 'load' || action === 'devtools') && !isAdminSession()) {
      return fail('FORBIDDEN', 'Chức năng này chỉ dành cho Admin.')
    }
    const r = flowViews.nav(String(id), action, url)
    return r.ok ? ok(redactFlow(r.data)) : r
  })
  ipcMain.on('flow:layout', (_e, rects: FlowLayoutRect[]) => {
    if (Array.isArray(rects)) flowViews.layout(rects.slice(0, 32))
  })

  handle('chrome:cancelBatch', () => ok(chrome.cancelBatch()))
  handle('chrome:close', async (id: string) => chrome.close(id))
  handle('chrome:closeAll', async () => chrome.closeAll())

  // ---------- Admin ----------
  const admin = <A extends unknown[], R>(channel: string, fn: (...args: A) => Result<R> | Promise<Result<R>>) =>
    handle(channel, (...args: A) => {
      const a = lic().requireAdmin()
      return a.ok ? fn(...args) : (a as unknown as Result<R>)
    })

  admin('admin:generateKeys', (planId: PlanId, count: number, hwid: string, note: string) =>
    lic().generateKeys(planId, Number(count), String(hwid ?? ''), String(note ?? '')),
  )
  admin('admin:listKeys', () => lic().listKeys())
  admin('admin:extendKey', async (key: string, days: number) => {
    const r = await lic().extendKey(String(key), Number(days))
    broadcastSession()
    return r
  })
  admin('admin:setBanned', async (key: string, banned: boolean) => {
    const r = await lic().setBanned(String(key), !!banned)
    broadcastSession()
    return r
  })
  admin('admin:resetHwid', (key: string) => lic().resetHwid(String(key)))
  admin('admin:deleteKey', (key: string) => lic().deleteKey(String(key)))
  admin('admin:inspectKey', (key: string) => lic().inspectKey(String(key)))
  admin('admin:updatePlans', async (plans: PlanConfig[]) => {
    const r = await lic().updatePlans(plans)
    broadcastSession()
    return r
  })
  admin('admin:updateSettings', (patch: Partial<Omit<AppSettings, 'plans'>>) => lic().updateSettings(patch))
  admin('admin:changePassword', async (u: string, oldP: string, newP: string) => {
    const r = await lic().changeAdminPassword(String(u), String(oldP), String(newP))
    broadcastSession()
    return r
  })
  admin('admin:totpStatus', () => lic().totpStatus())
  admin('admin:totpSetup', () => lic().totpSetup())
  admin('admin:totpEnable', (code: string) => lic().totpEnable(String(code ?? '')))
  admin('admin:totpDisable', async (code: string) => {
    const r = await lic().totpDisable(String(code ?? ''))
    broadcastSession()
    return r
  })
  admin('admin:resetUsage', async (key?: string) => {
    const r = await lic().resetUsage(key ? String(key) : undefined)
    broadcastSession()
    return r
  })
  admin('admin:logs', () => lic().logs())
  admin('admin:googleAccounts', () => lic().listGoogleAccounts())
  admin('admin:googleAccountsSave', (accounts: GoogleAccount[]) =>
    lic().saveGoogleAccounts(Array.isArray(accounts) ? accounts : []),
  )
  admin('admin:catalogList', async () => {
    const r = await lic().catalog()
    return r.ok ? ok(catalog.states(r.data)) : r
  })
  admin('admin:catalogSave', async (input: CatalogToolInput) => {
    if (!input?.name?.trim()) return fail('BAD_INPUT', 'Vui lòng nhập tên tool.')
    let fileFields: Record<string, unknown>
    if (input.filePath) {
      const up = await catalog.prepareUpload(input.id ?? 'new', input.filePath, input.entry)
      if (!up.ok) return up
      fileFields = { ...up.data, icon: input.icon ?? up.data.icon }
    } else {
      if (!input.id) return fail('BAD_INPUT', 'Hãy chọn file tool (.exe hoặc .zip).')
      const cur = await lic().catalog()
      if (!cur.ok) return cur
      const old = cur.data.find((x) => x.id === input.id)
      if (!old) return fail('NOT_FOUND', 'Không tìm thấy tool.')
      fileFields = {
        fileUrl: old.fileUrl,
        fileName: old.fileName,
        fileSize: old.fileSize,
        sha256: old.sha256,
        kind: old.kind,
        entry: old.entry,
        icon: input.icon ?? old.icon,
      }
    }
    const r = await lic().catalogUpsert({
      id: input.id,
      name: input.name.trim(),
      description: input.description ?? '',
      category: input.category ?? 'Khác',
      minPlan: input.minPlan ?? null,
      args: input.args ?? '',
      enabled: input.enabled !== false,
      sort: Number(input.sort) || 0,
      useKeys: !!input.useKeys,
      keyHint: input.keyHint ?? '',
      ...fileFields,
    })
    return r.ok ? ok(catalog.states(r.data)) : r
  })
  admin('admin:catalogDelete', async (id: string) => {
    const r = await lic().catalogDelete(String(id))
    return r.ok ? ok(catalog.states(r.data)) : r
  })
  admin('admin:catalogZipEntries', async (file: string) => {
    try {
      return ok(await listZipEntries(String(file)))
    } catch (e) {
      return fail('BAD_INPUT', `Không đọc được file .zip: ${(e as Error).message}`)
    }
  })
  admin('admin:toolKeys', (toolId: string) => lic().toolKeysList(String(toolId)))
  admin('admin:toolKeysAdd', (toolId: string, values: string, note: string) =>
    lic().toolKeysAdd(String(toolId), String(values ?? ''), String(note ?? '')),
  )
  admin('admin:toolKeyAction', (id: string, action: 'release' | 'delete') =>
    action === 'release' || action === 'delete' ? lic().toolKeyAction(String(id), action) : fail('BAD_INPUT', 'Thao tác không hợp lệ.'),
  )
  admin('admin:toolKeysReclaim', (toolId: string) => lic().toolKeysReclaim(String(toolId)))
  admin('admin:githubStatus', () => ok({ hasToken: catalog.hasGithubToken(), repo: catalog.githubRepo() }))
  admin('admin:githubSetToken', (token: string | null) => {
    catalog.setGithubToken(token ? String(token) : null)
    return ok({ hasToken: catalog.hasGithubToken(), repo: catalog.githubRepo() })
  })
  admin('admin:exportKeys', async (keys: string[]) => {
    const list = await lic().listKeys()
    if (!list.ok) return list
    const all = list.data.filter((k) => !keys?.length || keys.includes(k.key))
    const r = await dialog.showSaveDialog(win!, {
      title: 'Xuất danh sách mã',
      defaultPath: `MrThien-Keys-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (r.canceled || !r.filePath) return ok(false)
    const plans = lic().getSettings().plans
    const fmt = (t: number | null | undefined) => (t ? new Date(t).toLocaleString('vi-VN') : '')
    const rows = [
      ['Ma kich hoat', 'Goi', 'Trang thai', 'HWID gan san', 'HWID kich hoat', 'Ngay tao', 'Het han', 'Hoat dong gan nhat', 'Ghi chu'],
      ...all.map((k) => [
        k.key,
        plans.find((p) => p.id === k.planId)?.name ?? k.planId,
        k.status,
        k.boundHwid ?? '',
        k.hwid ?? '',
        fmt(k.createdAt),
        fmt(k.expiresAt),
        fmt(k.lastSeenAt),
        k.note,
      ]),
    ]
    const csv = rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    fs.writeFileSync(r.filePath, '\uFEFF' + csv, 'utf8')
    return ok(true)
  })
}

/** Reset lượt dùng lúc 00:00 và cập nhật đếm ngược mỗi phút */
function scheduleTimers(): void {
  const scheduleMidnight = () => {
    const now = new Date()
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2)
    setTimeout(() => {
      db.log('system', 'Làm mới lượt dùng trong ngày (00:00)')
      broadcastSession()
      scheduleMidnight()
    }, next.getTime() - now.getTime())
  }
  scheduleMidnight()
  setInterval(broadcastSession, 60_000)
  // Chế độ online: đồng bộ với server mỗi 5 phút (phát hiện khóa mã, đăng nhập nơi khác...)
  if (lic().mode === 'online') {
    setInterval(() => void lic().refresh().then(broadcastSession), 5 * 60_000)
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    show: false,
    backgroundColor: '#0D0D10',
    title: 'Mr.Thiên - Studio Đa Ngành AI',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.once('ready-to-show', () => win?.show())
  win.on('maximize', () => send('win:maximized', true))
  win.on('unmaximize', () => send('win:maximized', false))
  // Đóng cửa sổ (X) => ẩn xuống khay, Studio + tool đang chạy tiếp tục chạy nền
  win.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault()
      hideToTray()
      return
    }
    // Tách các cửa sổ tool đang nhúng trước khi hủy cửa sổ cha (nếu không Windows sẽ hủy chúng theo)
    embedTools.detachAll()
  })
  // Không cho trang điều hướng hay mở cửa sổ lạ
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return
    e.preventDefault()
  })

  if (DEV_URL) void win.loadURL(DEV_URL)
  else void win.loadFile(path.join(RENDERER_DIST, 'index.html'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(async () => {
    app.setAppUserModelId('vn.mrthien.studio.ai')
    db.init()
    const backend = initLicense()
    backend.setHwid(await getHwid())
    launcher.onStatus((id, pid) => {
      send('tools:status', { id, pid })
      // Tiến trình tool đã thoát => bỏ trạng thái nhúng
      if (!pid) embedTools.forget(id)
    })
    chrome.onStatus((id, pid) => send('chrome:status', { id, pid }))
    registerIpc()
    db.log('system', `Khởi động ứng dụng (bản quyền ${backend.mode === 'online' ? 'ONLINE' : 'OFFLINE'})`)
    createWindow()
    await createTray()
    updater.init((st) => send('update:changed', st))
    catalog.setProgressListener((p) => send('catalog:progress', p))
    flowViews.attach(
      win!,
      (st) => send('flow:state', redactFlow(st)),
      (id) => send('flow:closed', id),
    )
    googleLogin.onStatus((st) => send('flow:login', st))
    toolLogin.onStatus((st) => send('flow:login', st))
    embedTools.attach(
      win!,
      (st) => send('embed:state', st),
      (id) => send('embed:closed', id),
    )
    // Nạp lại các tool .exe còn chạy từ lần mở Studio trước
    launcher.restore()
    scheduleTimers()
    if (backend.mode === 'online') void backend.refresh().then(broadcastSession)
  })

  app.on('window-all-closed', () => {
    db.flush()
    if (isQuitting || !tray) app.quit()
  })
  app.on('before-quit', () => {
    isQuitting = true
    embedTools.detachAll()
    db.flush()
  })
  app.on('will-quit', () => {
    tray?.destroy()
    tray = null
  })
}
