/**
 * Google Flow nhúng ngay trong cửa sổ app (không mở Chrome ngoài).
 *
 * Mỗi profile = 1 WebContentsView dùng session riêng "persist:flow-<id>"
 * => cookie / đăng nhập Google độc lập giữa các profile, và được giữ lại sau khi tắt app.
 *
 * Renderer đo vị trí các khung (div) trên giao diện rồi gửi lên qua layout();
 * main đặt WebContentsView đè đúng vị trí đó. Khung nào không có trong layout thì bị ẩn
 * (vẫn chạy nền, không mất tiến trình tạo video).
 */
import { app, session, shell, WebContentsView, type BrowserWindow, type Session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { FlowLayoutRect, FlowNavAction, FlowViewState, Result } from '../../shared/types'
import { db } from '../database/db'
import { chromeLogin } from './chrome-login.service'
import { googleLogin } from './google-login.service'
import { toolLogin } from './tool-login.service'

const fail = <T>(code: 'NOT_FOUND' | 'BAD_INPUT', error: string): Result<T> => ({ ok: false, code, error })

/** User-Agent giống Chrome thật (bỏ chữ Electron/tên app) để Google cho đăng nhập & dùng Flow */
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`

const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
  'notifications',
  'media',
  'pointerLock',
  'window-management',
])

const ZOOM_STEPS = [0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25]
/** Thu phóng mặc định của khung Flow (vừa đủ thấy toàn bộ giao diện công cụ) */
const DEFAULT_ZOOM = 0.8

/**
 * Ẩn các "rìa" của Google Flow khi đang xem công cụ (thanh trên, thanh bên, thanh chat,
 * dòng miễn trừ, thanh tài khoản Google) — chỉ giữ lại đúng khung công cụ phủ kín.
 * Chỉ chèn khi URL là trang công cụ (/shared/tool/... hoặc /project/.../tool/...).
 */
const FLOW_TOOL_CSS = `
flow-applet-view-header,
flow-applet-view-footer,
flow-project-nav-list,
.applet-chat-sidebar,
.boqOnegoogleliteOgbOneGoogleBar,
flow-footer-disclaimer,
.flow-footer-disclaimer {
  display: none !important;
}
mat-sidenav.project-sidenav,
mat-sidenav.mat-drawer {
  display: none !important;
}
html, body {
  overflow: hidden !important;
}
main.aisandbox-content {
  overflow: hidden !important;
  scrollbar-gutter: auto !important;
  scrollbar-width: none !important;
}
mat-sidenav-content,
mat-sidenav-container,
.sidenav-content-body,
.applet-view-main-container,
.applet-view-content,
.applet-view-page,
.iframe-container,
.flow-project-shell,
flow-applet-view-page {
  padding: 0 !important;
  margin: 0 !important;
  gap: 0 !important;
  max-width: none !important;
}
.applet-view-main-container iframe,
.iframe-container iframe {
  display: block !important;
  width: 100% !important;
  height: 100% !important;
  margin: 0 !important;
  flex: 1 1 auto !important;
  border-radius: 0 !important;
}
`

interface Entry {
  view: WebContentsView
  zoom: number
  visible: boolean
  /** Khóa CSS đã chèn (để gỡ khi rời trang công cụ) */
  cssKey: string | null
  /** Hàng đợi tuần tự việc chèn/gỡ CSS */
  styleChain: Promise<void>
}

type StateListener = (s: FlowViewState) => void
type ClosedListener = (id: string) => void

class FlowViewService {
  private win: BrowserWindow | null = null
  private views = new Map<string, Entry>()
  private sessions = new Set<string>()
  private onState: StateListener = () => undefined
  private onClosed: ClosedListener = () => undefined

  attach(win: BrowserWindow, onState: StateListener, onClosed: ClosedListener): void {
    this.win = win
    this.onState = onState
    this.onClosed = onClosed
  }

  partition(id: string): string {
    return `persist:flow-${id}`
  }

  private setupSession(id: string): Session {
    const ses = session.fromPartition(this.partition(id))
    if (this.sessions.has(id)) return ses
    this.sessions.add(id)
    ses.setUserAgent(CHROME_UA, 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7')
    ses.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED_PERMISSIONS.has(perm)))
    ses.setPermissionCheckHandler((_wc, perm) => ALLOWED_PERMISSIONS.has(perm))
    // Tải video/ảnh về: lưu thẳng vào thư mục Downloads (không hỏi), báo về giao diện
    ses.on('will-download', (_e, item) => {
      const dir = app.getPath('downloads')
      let target = path.join(dir, item.getFilename())
      const ext = path.extname(target)
      const base = target.slice(0, target.length - ext.length)
      for (let i = 1; fs.existsSync(target); i++) target = `${base} (${i})${ext}`
      item.setSavePath(target)
      item.once('done', (_ev, st) => {
        if (st === 'completed') db.log('chrome', `Flow tải về: ${path.basename(target)}`)
        this.emit(id, { download: st === 'completed' ? target : null })
      })
    })
    return ses
  }

  isOpen(id: string): boolean {
    return this.views.has(id)
  }

  openIds(): string[] {
    return [...this.views.keys()]
  }

  /** Xếp hàng chèn/gỡ CSS chỉ giữ lại khung công cụ tuỳ theo trang hiện tại */
  private applyToolStyle(entry: Entry): Promise<void> {
    entry.styleChain = entry.styleChain.then(() => this.syncToolStyle(entry)).catch(() => undefined)
    return entry.styleChain
  }

  private async syncToolStyle(entry: Entry): Promise<void> {
    const wc = entry.view.webContents
    if (wc.isDestroyed()) return
    const old = entry.cssKey
    entry.cssKey = null
    if (old) await wc.removeInsertedCSS(old).catch(() => undefined)
    if (wc.isDestroyed()) return
    const url = wc.getURL()
    if (!/^https?:\/\/flow\.google\.com\//i.test(url) || !/\/tool\//i.test(url)) return
    try {
      entry.cssKey = await wc.insertCSS(FLOW_TOOL_CSS)
    } catch {
      entry.cssKey = null
    }
  }

  /** Mở (hoặc trả về) khung Flow của profile */
  open(id: string): Result<FlowViewState> {
    const profile = db.get().chromeProfiles.find((p) => p.id === id)
    if (!profile) return fail('NOT_FOUND', 'Không tìm thấy profile.')
    if (!this.win) return fail('BAD_INPUT', 'Cửa sổ chưa sẵn sàng.')
    const existing = this.views.get(id)
    if (existing) return { ok: true, data: this.state(id, existing) }

    const view = new WebContentsView({
      webPreferences: {
        session: this.setupSession(id),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false, // Flow vẫn chạy khi khung bị ẩn
        spellcheck: false,
      },
    })
    view.setBackgroundColor('#0D0D10')
    view.setVisible(false)
    const entry: Entry = { view, zoom: DEFAULT_ZOOM, visible: false, cssKey: null, styleChain: Promise.resolve() }
    this.views.set(id, entry)
    this.win.contentView.addChildView(view)

    const wc = view.webContents
    // Chặn phím tắt mở DevTools / xem mã nguồn trang (tránh lộ URL Flow)
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const k = input.key.toLowerCase()
      const mod = input.control || input.meta
      if (k === 'f12' || (mod && input.shift && ['i', 'j', 'c'].includes(k)) || (mod && k === 'u')) event.preventDefault()
    })
    const push = () => this.emit(id)
    wc.on('did-start-loading', push)
    wc.on('did-stop-loading', push)
    wc.on('did-navigate', push)
    wc.on('did-navigate-in-page', push)
    wc.on('page-title-updated', push)
    wc.on('render-process-gone', () => this.emit(id, { crashed: true }))
    // Không mở cửa sổ/trình duyệt ngoài: link mở tab mới => mở ngay trong khung này
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void wc.loadURL(url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      if (!/^https?:\/\//i.test(url)) e.preventDefault()
    })
    // Giữ zoom riêng của khung khi trang đổi + ẩn các rìa Google Flow khi vào trang công cụ
    wc.on('dom-ready', () => void this.applyToolStyle(entry))
    wc.on('did-navigate-in-page', () => void this.applyToolStyle(entry))
    wc.on('did-finish-load', () => {
      wc.setZoomFactor(entry.zoom)
      void this.applyToolStyle(entry)
    })
    wc.setZoomFactor(entry.zoom)

    // Chưa có phiên Google (hoặc phiên hết hạn): chọn ngẫu nhiên tài khoản Admin đã lưu để tự đăng nhập
    const flowUrl = profile.url || db.get().settings.defaultFlowUrl
    googleLogin.start(id, wc, flowUrl)
    // Tự đăng nhập màn hình "XÁC THỰC TRUY CẬP" của công cụ nằm trong iframe Flow
    toolLogin.start(id, wc)
    void wc.loadURL(flowUrl).catch(() => undefined)
    db.update(() => (profile.lastOpenedAt = Date.now()))
    db.log('chrome', `Mở Flow nhúng "${profile.name}"`)
    return { ok: true, data: this.state(id, entry) }
  }

  close(id: string): void {
    googleLogin.cancel(id)
    toolLogin.cancel(id)
    const e = this.views.get(id)
    if (!e) return
    this.views.delete(id)
    try {
      this.win?.contentView.removeChildView(e.view)
    } catch {
      /* cửa sổ đã đóng */
    }
    if (!e.view.webContents.isDestroyed()) e.view.webContents.close()
    this.onClosed(id)
  }

  closeAll(): void {
    for (const id of [...this.views.keys()]) this.close(id)
  }

  /** Đặt vị trí các khung đang hiển thị; khung không có trong danh sách sẽ bị ẩn */
  layout(rects: FlowLayoutRect[]): void {
    const shown = new Set<string>()
    for (const r of rects) {
      const e = this.views.get(r.id)
      if (!e || r.width < 20 || r.height < 20) continue
      shown.add(r.id)
      e.view.setBounds({
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      })
      if (!e.visible) {
        e.view.setVisible(true)
        e.visible = true
      }
    }
    for (const [id, e] of this.views) {
      if (!shown.has(id) && e.visible) {
        e.view.setVisible(false)
        e.visible = false
      }
    }
  }

  nav(id: string, action: FlowNavAction, url?: string): Result<FlowViewState> {
    const e = this.views.get(id)
    if (!e) return fail('NOT_FOUND', 'Khung Flow chưa mở.')
    const wc = e.view.webContents
    const nh = wc.navigationHistory
    switch (action) {
      case 'back':
        if (nh.canGoBack()) nh.goBack()
        break
      case 'forward':
        if (nh.canGoForward()) nh.goForward()
        break
      case 'reload':
        wc.reload()
        break
      case 'stop':
        wc.stop()
        break
      case 'home': {
        const p = db.get().chromeProfiles.find((x) => x.id === id)
        void wc.loadURL(p?.url || db.get().settings.defaultFlowUrl).catch(() => undefined)
        break
      }
      case 'load':
        if (!url || !/^https?:\/\//i.test(url)) return fail('BAD_INPUT', 'Địa chỉ phải bắt đầu bằng http:// hoặc https://')
        void wc.loadURL(url).catch(() => undefined)
        break
      case 'zoomIn':
      case 'zoomOut':
      case 'zoomReset': {
        const i = ZOOM_STEPS.findIndex((z) => z >= e.zoom - 0.001)
        e.zoom =
          action === 'zoomReset'
            ? DEFAULT_ZOOM
            : ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? 6 : i) + (action === 'zoomIn' ? 1 : -1)))]
        wc.setZoomFactor(e.zoom)
        break
      }
      case 'devtools':
        wc.openDevTools({ mode: 'detach' })
        break
      case 'external':
        void shell.openExternal(wc.getURL())
        break
    }
    const st = this.state(id, e)
    this.onState(st)
    return { ok: true, data: st }
  }

  list(): FlowViewState[] {
    return [...this.views.entries()].map(([id, e]) => this.state(id, e))
  }

  /** Xóa toàn bộ dữ liệu đăng nhập của profile (khi xóa profile) */
  async clearData(id: string): Promise<void> {
    this.close(id)
    try {
      const ses = session.fromPartition(this.partition(id))
      await ses.clearStorageData()
      await ses.clearCache()
    } catch {
      /* bỏ qua */
    }
    this.sessions.delete(id)
    chromeLogin.clear(id)
    const dir = path.join(app.getPath('userData'), 'Partitions', `flow-${id}`)
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    } catch {
      /* file đang bị giữ: dọn lần sau */
    }
  }

  private state(id: string, e: Entry, extra: Partial<FlowViewState> = {}): FlowViewState {
    const wc = e.view.webContents
    const dead = wc.isDestroyed()
    return {
      id,
      url: dead ? '' : wc.getURL(),
      title: dead ? '' : wc.getTitle(),
      loading: dead ? false : wc.isLoading(),
      canGoBack: dead ? false : wc.navigationHistory.canGoBack(),
      canGoForward: dead ? false : wc.navigationHistory.canGoForward(),
      zoom: e.zoom,
      crashed: false,
      download: null,
      ...extra,
    }
  }

  private emit(id: string, extra: Partial<FlowViewState> = {}): void {
    const e = this.views.get(id)
    if (e) this.onState(this.state(id, e, extra))
  }
}

export const flowViews = new FlowViewService()
