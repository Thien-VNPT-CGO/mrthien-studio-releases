/**
 * Nhúng cửa sổ của tool .exe vào cửa sổ Studio (chỉ Windows).
 *
 * Electron không tự nhúng được cửa sổ của chương trình khác, nên dùng Win32:
 *   1. EnumWindows + đường dẫn .exe để tìm cửa sổ cấp cao nhất của tiến trình tool.
 *   2. Đổi style sang WS_CHILD rồi SetParent vào HWND của cửa sổ Studio.
 *   3. Đặt vị trí theo vùng giao diện gửi lên (giống khung Flow nhúng).
 *
 * Nếu không tìm thấy cửa sổ trong thời gian chờ, tool vẫn chạy ở cửa sổ riêng và
 * giao diện nhận trạng thái "failed" để báo cho khách. Khi app đóng, các cửa sổ
 * đang nhúng được tách ra trước để tool không bị hủy theo cửa sổ cha.
 */
import { BrowserWindow } from 'electron'
import path from 'node:path'
import * as koffi from 'koffi'
import type { EmbedLayoutRect, ToolEmbedState } from '../../shared/types'

const GWL_STYLE = -16

const WS_CHILD = 0x40000000
const WS_VISIBLE = 0x10000000
const WS_POPUP = 0x80000000
const WS_CAPTION = 0x00c00000
const WS_THICKFRAME = 0x00040000
const WS_SYSMENU = 0x00080000
const WS_MINIMIZEBOX = 0x00020000
const WS_MAXIMIZEBOX = 0x00010000

const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020
const SWP_SHOWWINDOW = 0x0040

const SW_HIDE = 0
const SW_SHOW = 5

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

/** Các cửa sổ phụ không phải giao diện chính của tool */
const IGNORED_CLASSES = new Set([
  'GDI+ Hook Window Class',
  'tooltips_class32',
  'IME',
  'MSCTFIME UI',
  'Default IME',
  'Chrome_WidgetWin_0',
  'SysShadow',
  'ForegroundStaging',
])

interface NativeRect {
  left: number
  top: number
  right: number
  bottom: number
}

interface Win32 {
  findWindow(exePath: string, pid: number): bigint | null
  hostHandle(win: BrowserWindow): bigint
  style(hwnd: bigint): number
  setStyle(hwnd: bigint, style: number): void
  parent(hwnd: bigint): bigint | null
  setParent(hwnd: bigint, parent: bigint | null): bigint | null
  setPos(hwnd: bigint, x: number, y: number, width: number, height: number, flags: number): void
  show(hwnd: bigint, cmd: number): void
  raise(hwnd: bigint): void
  isWindow(hwnd: bigint): boolean
  clientSize(hwnd: bigint): { width: number; height: number }
  windowRect(hwnd: bigint): { left: number; top: number; width: number; height: number }
}

let win32: Win32 | null = null
let win32Failed = false

const toHwnd = (value: unknown): bigint => (typeof value === 'bigint' ? value : BigInt(value as number))

function loadWin32(): Win32 | null {
  if (process.platform !== 'win32' || win32Failed) return null
  if (win32) return win32

  try {
    const user32 = koffi.load('user32.dll')
    const kernel32 = koffi.load('kernel32.dll')

    koffi.struct('MrthienEmbedRect', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
    const ProcessEntry = koffi.struct('MrthienProcessEntry32W', {
      dwSize: 'uint32',
      cntUsage: 'uint32',
      th32ProcessID: 'uint32',
      th32DefaultHeapID: 'uintptr_t',
      th32ModuleID: 'uint32',
      cntThreads: 'uint32',
      th32ParentProcessID: 'uint32',
      pcPriClassBase: 'int32',
      dwFlags: 'uint32',
      szExeFile: koffi.array('uint16', 260),
    })
    const processEntrySize = koffi.sizeof(ProcessEntry)
    const EnumProc = koffi.proto('bool MrthienEmbedEnumProc(void *hwnd, intptr_t lParam)')

    const EnumWindows = user32.func('bool EnumWindows(MrthienEmbedEnumProc *cb, intptr_t lParam)')
    const GetWindowThreadProcessId = user32.func('uint32 GetWindowThreadProcessId(void *hwnd, _Out_ uint32 *pid)')
    const IsWindow = user32.func('bool IsWindow(void *hwnd)')
    const IsWindowVisible = user32.func('bool IsWindowVisible(void *hwnd)')
    const GetWindowTextW = user32.func('int GetWindowTextW(void *hwnd, _Out_ uint16 *buf, int max)')
    const GetClassNameW = user32.func('int GetClassNameW(void *hwnd, _Out_ uint16 *buf, int max)')
    const GetWindowLongW = user32.func('int32 GetWindowLongW(void *hwnd, int index)')
    const SetWindowLongW = user32.func('int32 SetWindowLongW(void *hwnd, int index, int32 value)')
    const GetParent = user32.func('void *GetParent(void *hwnd)')
    const SetParent = user32.func('void *SetParent(void *hwnd, void *parent)')
    const SetWindowPos = user32.func('bool SetWindowPos(void *hwnd, void *after, int x, int y, int cx, int cy, uint32 flags)')
    const ShowWindow = user32.func('bool ShowWindow(void *hwnd, int cmd)')
    const GetWindowRect = user32.func('bool GetWindowRect(void *hwnd, _Out_ MrthienEmbedRect *rect)')
    const GetClientRect = user32.func('bool GetClientRect(void *hwnd, _Out_ MrthienEmbedRect *rect)')

    const OpenProcess = kernel32.func('void *OpenProcess(uint32 access, bool inherit, uint32 pid)')
    const QueryFullProcessImageNameW = kernel32.func(
      'bool QueryFullProcessImageNameW(void *proc, uint32 flags, _Out_ uint16 *buf, _Inout_ uint32 *size)',
    )
    const CloseHandle = kernel32.func('bool CloseHandle(void *handle)')
    const CreateToolhelp32Snapshot = kernel32.func('void *CreateToolhelp32Snapshot(uint32 flags, uint32 pid)')
    const Process32FirstW = kernel32.func('bool Process32FirstW(void *snap, _Inout_ MrthienProcessEntry32W *pe)')
    const Process32NextW = kernel32.func('bool Process32NextW(void *snap, _Inout_ MrthienProcessEntry32W *pe)')

    const readText = (hwnd: bigint, fn: (h: bigint, buf: Uint16Array, max: number) => number): string => {
      const buf = new Uint16Array(512)
      const n = fn(hwnd, buf, buf.length)
      return n > 0 ? Buffer.from(buf.buffer, 0, n * 2).toString('utf16le') : ''
    }

    const readRect = (hwnd: bigint, fn: (h: bigint, rect: NativeRect) => boolean): NativeRect => {
      const rect: NativeRect = { left: 0, top: 0, right: 0, bottom: 0 }
      fn(hwnd, rect)
      return rect
    }

    const processImagePath = (pid: number): string | null => {
      const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
      if (!handle) return null
      try {
        const buf = new Uint16Array(1024)
        const size = [buf.length]
        if (!QueryFullProcessImageNameW(handle, 0, buf, size)) return null
        return Buffer.from(buf.buffer, 0, size[0] * 2).toString('utf16le')
      } finally {
        CloseHandle(handle)
      }
    }

    const getDescendants = (rootPid: number): Set<number> => {
      const set = new Set<number>([rootPid])
      const snap = CreateToolhelp32Snapshot(2, 0)
      if (!snap || BigInt.asIntN(64, snap) === -1n) return set
      try {
        const parents = new Map<number, number>()
        const pe: { dwSize: number; th32ProcessID?: number; th32ParentProcessID?: number } = { dwSize: processEntrySize }
        if (Process32FirstW(snap, pe)) {
          do {
            if (pe.th32ProcessID !== undefined) parents.set(pe.th32ProcessID, pe.th32ParentProcessID ?? 0)
          } while (Process32NextW(snap, pe))
        }
        let changed = true
        while (changed) {
          changed = false
          for (const [child, parent] of parents) {
            if (!set.has(child) && set.has(parent)) {
              set.add(child)
              changed = true
            }
          }
        }
      } finally {
        CloseHandle(snap)
      }
      return set
    }

    win32 = {
      findWindow(exePath: string, pid: number): bigint | null {
        const dir = exePath ? path.dirname(exePath).toLowerCase() + path.sep : ''
        const selfPid = process.pid
        const tree = getDescendants(pid)
        const found: Array<{ hwnd: bigint; area: number }> = []

        const cb = koffi.register((rawHwnd: bigint) => {
          const hwnd = toHwnd(rawHwnd)
          if (!IsWindowVisible(hwnd)) return true
          if (!readText(hwnd, GetWindowTextW)) return true
          if (IGNORED_CLASSES.has(readText(hwnd, GetClassNameW))) return true

          const pidOut = [0]
          GetWindowThreadProcessId(hwnd, pidOut)
          const windowPid = pidOut[0]
          if (!windowPid || windowPid === selfPid) return true

          // Cùng tiến trình / tiến trình con (vd. .bat chạy app) hoặc file .exe nằm cùng thư mục tool
          let match = tree.has(windowPid)
          if (!match && dir) {
            const exe = processImagePath(windowPid)
            match = !!exe && exe.toLowerCase().startsWith(dir)
          }
          if (!match) return true

          const r = readRect(hwnd, GetWindowRect)
          found.push({ hwnd, area: Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top) })
          return true
        }, koffi.pointer(EnumProc))

        try {
          EnumWindows(cb, 0)
        } finally {
          koffi.unregister(cb)
        }

        // Cửa sổ chính thường lớn nhất (bỏ qua splash screen nhỏ)
        found.sort((a, b) => b.area - a.area)
        return found[0]?.hwnd ?? null
      },

      hostHandle(win: BrowserWindow): bigint {
        const buf = win.getNativeWindowHandle()
        return buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
      },

      style(hwnd: bigint): number {
        return GetWindowLongW(hwnd, GWL_STYLE)
      },

      setStyle(hwnd: bigint, style: number): void {
        SetWindowLongW(hwnd, GWL_STYLE, style)
      },

      parent(hwnd: bigint): bigint | null {
        const p = GetParent(hwnd)
        return p === null ? null : toHwnd(p)
      },

      setParent(hwnd: bigint, parent: bigint | null): bigint | null {
        const p = SetParent(hwnd, parent)
        return p === null ? null : toHwnd(p)
      },

      setPos(hwnd: bigint, x: number, y: number, width: number, height: number, flags: number): void {
        SetWindowPos(hwnd, null, Math.round(x), Math.round(y), Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), flags)
      },

      show(hwnd: bigint, cmd: number): void {
        ShowWindow(hwnd, cmd)
      },

      raise(hwnd: bigint): void {
        SetWindowPos(hwnd, null, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
      },

      isWindow(hwnd: bigint): boolean {
        return IsWindow(hwnd)
      },

      clientSize(hwnd: bigint): { width: number; height: number } {
        const r = readRect(hwnd, GetClientRect)
        return { width: Math.max(0, r.right - r.left), height: Math.max(0, r.bottom - r.top) }
      },

      windowRect(hwnd: bigint): { left: number; top: number; width: number; height: number } {
        const r = readRect(hwnd, GetWindowRect)
        return { left: r.left, top: r.top, width: Math.max(0, r.right - r.left), height: Math.max(0, r.bottom - r.top) }
      },
    }

    return win32
  } catch (e) {
    win32Failed = true
    console.error('[embed] Không nạp được Win32 (koffi):', (e as Error).message)
    return null
  }
}

interface Entry {
  id: string
  name: string
  pid: number
  exePath: string
  hwnd: bigint | null
  /** Style gốc để trả lại khi tách cửa sổ */
  style: number
  /** Vị trí gốc trên màn hình để trả lại khi tách cửa sổ */
  rect: { left: number; top: number; width: number; height: number } | null
  state: ToolEmbedState['state']
  message?: string
  /** Vùng giao diện muốn đặt cửa sổ tool (px CSS) */
  rectCss: EmbedLayoutRect | null
  applied: { x: number; y: number; width: number; height: number } | null
  hidden: boolean
  deadline: number
  timer: NodeJS.Timeout | null
}

type StateListener = (state: ToolEmbedState) => void
type ClosedListener = (id: string) => void

class EmbedService {
  private win: BrowserWindow | null = null
  private entries = new Map<string, Entry>()
  private onState: StateListener = () => undefined
  private onClosed: ClosedListener = () => undefined

  attach(win: BrowserWindow, onState: StateListener, onClosed: ClosedListener): void {
    this.win = win
    this.onState = onState
    this.onClosed = onClosed
  }

  /** Bắt đầu tìm & nhúng cửa sổ của tool vừa chạy */
  begin(opts: { id: string; name: string; pid: number; exePath: string }): void {
    this.forget(opts.id)
    const entry: Entry = {
      ...opts,
      hwnd: null,
      style: 0,
      rect: null,
      state: 'finding',
      rectCss: null,
      applied: null,
      hidden: false,
      deadline: Date.now() + 25_000,
      timer: null,
    }
    this.entries.set(entry.id, entry)
    this.emit(entry)
    entry.timer = setInterval(() => this.tick(entry.id), 400)
    // Lần dò đầu để sau khi IPC trả kết quả về giao diện, tránh lọt trạng thái
    setImmediate(() => this.tick(entry.id))
  }

  list(): ToolEmbedState[] {
    return [...this.entries.values()].map((e) => this.stateOf(e))
  }

  /** Cập nhật vị trí các cửa sổ đang nhúng; cửa sổ không có trong danh sách sẽ bị ẩn */
  layout(rects: EmbedLayoutRect[]): void {
    const map = new Map(rects.map((r) => [r.id, r]))
    const native = loadWin32()
    for (const entry of this.entries.values()) {
      const r = map.get(entry.id)
      entry.rectCss = r && r.width > 20 && r.height > 20 ? r : null
      if (entry.hwnd && native) this.applyRect(entry, native)
    }
  }

  /** Tách cửa sổ tool ra khỏi Studio, trả về cửa sổ riêng (tool vẫn chạy) */
  detach(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    if (entry.timer) clearInterval(entry.timer)
    this.restore(entry)
    this.onClosed(id)
  }

  /** Quên tool (dùng khi tiến trình đã thoát hoặc bị tắt) */
  forget(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.timer) clearInterval(entry.timer)
    this.entries.delete(id)
    // Nếu tiến trình cha thoát nhưng cửa sổ tool vẫn còn (tool tự tách tiến trình), trả nó về cửa sổ riêng
    if (entry.hwnd) this.restore(entry)
    this.onClosed(id)
  }

  /** Tách toàn bộ trước khi đóng cửa sổ Studio để tool không bị hủy theo */
  detachAll(): void {
    for (const id of [...this.entries.keys()]) this.detach(id)
  }

  // ------------------------------------------------------------------ nội bộ

  private tick(id: string): void {
    const entry = this.entries.get(id)
    if (!entry || entry.state === 'failed') return
    const native = loadWin32()
    if (!native) {
      this.fail(entry, 'Không nhúng được cửa sổ tool trên hệ điều hành này.')
      return
    }

    // Tool tạo lại cửa sổ mới => tìm lại
    if (entry.hwnd && !native.isWindow(entry.hwnd)) {
      entry.hwnd = null
      entry.state = 'finding'
      entry.applied = null
      entry.deadline = Date.now() + 10_000
      this.emit(entry)
    }

    if (!entry.hwnd) {
      const hwnd = native.findWindow(entry.exePath, entry.pid)
      if (!hwnd) {
        if (Date.now() > entry.deadline) {
          this.fail(entry, 'Không tìm thấy cửa sổ của tool để nhúng vào Studio.')
        }
        return
      }
      this.embed(entry, native, hwnd)
      return
    }

    this.applyRect(entry, native)
    if (!entry.hidden) native.raise(entry.hwnd)
  }

  private embed(entry: Entry, native: Win32, hwnd: bigint): void {
    const win = this.win
    if (!win) {
      this.fail(entry, 'Cửa sổ Studio chưa sẵn sàng.')
      return
    }

    try {
      const host = native.hostHandle(win)
      entry.style = native.style(hwnd)
      entry.rect = native.windowRect(hwnd)

      // Bỏ khung cửa sổ, chuyển thành cửa sổ con của Studio
      const style =
        (entry.style & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) |
        WS_CHILD |
        WS_VISIBLE
      native.setStyle(hwnd, style)
      native.setParent(hwnd, host)

      if (native.parent(hwnd) !== host) {
        // Thường do tool chạy với quyền cao hơn Studio (UIPI)
        native.setStyle(hwnd, entry.style)
        this.fail(entry, 'Không nhúng được cửa sổ tool. Hãy chạy tool và Studio cùng quyền (không chạy Admin).')
        return
      }

      entry.hwnd = hwnd
      entry.state = 'embedded'
      entry.message = undefined
      entry.applied = null
      entry.hidden = false
      this.applyRect(entry, native)
      this.emit(entry)
    } catch (e) {
      try {
        if (entry.style) native.setStyle(hwnd, entry.style)
      } catch {
        /* bỏ qua */
      }
      this.fail(entry, `Không nhúng được cửa sổ tool: ${(e as Error).message}`)
    }
  }

  private applyRect(entry: Entry, native: Win32): void {
    if (!entry.hwnd) return

    if (!entry.rectCss) {
      if (!entry.hidden) {
        native.show(entry.hwnd, SW_HIDE)
        entry.hidden = true
      }
      return
    }

    const rect = this.toPhysical(entry.rectCss)
    const same =
      entry.applied &&
      entry.applied.x === rect.x &&
      entry.applied.y === rect.y &&
      entry.applied.width === rect.width &&
      entry.applied.height === rect.height

    if (!same) {
      native.setPos(entry.hwnd, rect.x, rect.y, rect.width, rect.height, SWP_NOACTIVATE | SWP_SHOWWINDOW)
      entry.applied = rect
    }
    if (entry.hidden) {
      native.show(entry.hwnd, SW_SHOW)
      entry.hidden = false
    }
  }

  /** Đổi px CSS (giao diện) sang px vật lý của vùng khách của cửa sổ Studio */
  private toPhysical(rect: EmbedLayoutRect): { x: number; y: number; width: number; height: number } {
    const win = this.win
    const native = loadWin32()
    let scale = 1
    try {
      if (win && native) {
        const client = native.clientSize(native.hostHandle(win))
        const content = win.getContentBounds()
        if (client.width > 0 && content.width > 0) scale = client.width / content.width
        scale *= win.webContents.getZoomFactor()
      }
    } catch {
      /* dùng tỉ lệ 1 */
    }
    return {
      x: Math.round(rect.x * scale),
      y: Math.round(rect.y * scale),
      width: Math.max(1, Math.round(rect.width * scale)),
      height: Math.max(1, Math.round(rect.height * scale)),
    }
  }

  private restore(entry: Entry): void {
    const native = loadWin32()
    if (!native || !entry.hwnd || !native.isWindow(entry.hwnd)) return
    try {
      native.setParent(entry.hwnd, null)
      if (entry.style) native.setStyle(entry.hwnd, entry.style)
      const r = entry.rect
      if (r) native.setPos(entry.hwnd, r.left, r.top, r.width, r.height, SWP_FRAMECHANGED | SWP_SHOWWINDOW)
      native.show(entry.hwnd, SW_SHOW)
    } catch {
      /* cửa sổ đã bị hủy */
    }
  }

  private fail(entry: Entry, message: string): void {
    if (entry.timer) clearInterval(entry.timer)
    entry.timer = null
    // Giữ lại mục ở trạng thái "failed" để giao diện hỏi lại được (embed:list) và báo lỗi
    entry.state = 'failed'
    entry.message = message
    this.emit(entry)
  }

  private stateOf(entry: Entry): ToolEmbedState {
    return { id: entry.id, name: entry.name, pid: entry.pid, state: entry.state, message: entry.message }
  }

  private emit(entry: Entry): void {
    this.onState(this.stateOf(entry))
  }
}

export const embedTools = new EmbedService()
