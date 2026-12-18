// Kiểu dữ liệu dùng chung giữa Electron (main) và React (renderer)

export type PlanId = 'trial' | 'basic' | 'standard' | 'advanced' | 'pro_year' | 'lifetime'

export const PLAN_ORDER: PlanId[] = ['trial', 'basic', 'standard', 'advanced', 'pro_year', 'lifetime']

export interface PlanConfig {
  id: PlanId
  name: string
  /** Số ngày sử dụng; null = vĩnh viễn */
  durationDays: number | null
  durationLabel: string
  /** Giá VNĐ */
  price: number
  /** Lượt dùng / ngày; null = không giới hạn */
  dailyLimit: number | null
  audience: string
}

export type Role = 'admin' | 'user'

export interface SessionInfo {
  loggedIn: boolean
  role: Role | null
  mode: 'admin' | 'license' | null
  username: string | null
  licenseKey: string | null
  planId: PlanId | null
  planName: string | null
  activatedAt: number | null
  expiresAt: number | null
  daysLeft: number | null
  totalDays: number | null
  dailyLimit: number | null
  usedToday: number
  remainingToday: number | null
  expired: boolean
  /** Cảnh báo hệ thống (ví dụ phát hiện chỉnh lùi đồng hồ, mất kết nối server) */
  warning: string | null
  hwid: string
  /** offline = mã ký số tại máy; online = xác thực qua server license */
  licenseMode: 'offline' | 'online'
  /** Lần đồng bộ server thành công gần nhất (chế độ online) */
  lastSyncAt: number | null
}

export type ToolCategory = 'AI Video' | 'AI Ảnh' | 'Automation' | 'Khác'
export const TOOL_CATEGORIES: ToolCategory[] = ['AI Video', 'AI Ảnh', 'Automation', 'Khác']

export interface ToolItem {
  id: string
  name: string
  description: string
  category: ToolCategory
  exePath: string
  args: string
  /** data URL (png) */
  icon: string | null
  createdAt: number
  lastRunAt: number | null
  runCount: number
}

export type ToolInput = Omit<ToolItem, 'id' | 'createdAt' | 'lastRunAt' | 'runCount'>

export interface ChromeProfile {
  id: string
  name: string
  email: string
  url: string
  note: string
  createdAt: number
  lastOpenedAt: number | null
}

export type ChromeProfileInput = Pick<ChromeProfile, 'name' | 'email' | 'url' | 'note'>

/** Tài khoản Google lưu để tự động đăng nhập Google Flow */
export interface GoogleAccount {
  id: string
  email: string
  password: string
  /** Khóa bí mật TOTP (Base32) — điền nếu tài khoản Google có bật xác thực 2 lớp */
  totpSecret: string
  /** Tên đăng nhập của công cụ bên trong Google Flow (để trống = dùng email Google) */
  toolUsername?: string
  /** Mật khẩu của công cụ bên trong Google Flow (để trống = dùng mật khẩu Google) */
  toolPassword?: string
  note: string
  enabled: boolean
  createdAt: number
  /** Thống kê sử dụng trên máy này (main process điền khi tự động đăng nhập) */
  lastUsedAt?: number | null
  useCount?: number
  lastStatus?: string | null
}

export type GoogleAccountInput = Pick<
  GoogleAccount,
  'email' | 'password' | 'totpSecret' | 'toolUsername' | 'toolPassword' | 'note' | 'enabled'
>

/** Trạng thái tự động đăng nhập Google / công cụ bên trong của một khung Flow */
export interface FlowLoginState {
  id: string
  /** Loại đăng nhập: Google (mặc định) hoặc công cụ bên trong Flow */
  kind?: 'google' | 'tool'
  state: 'running' | 'success' | 'error' | 'skipped'
  email?: string
  message?: string
}

export type KeyStatus = 'unused' | 'active' | 'expired' | 'banned' | 'replaced'

export interface KeyRecord {
  key: string
  planId: PlanId
  createdAt: number
  /** HWID khách được gắn sẵn khi tạo mã (nếu có) */
  boundHwid: string | null
  note: string
  status: KeyStatus
  hwid: string | null
  activatedAt: number | null
  expiresAt: number | null
  extraDays: number
  /** Các trường chỉ có ở chế độ online */
  lastSeenAt?: number | null
  usedToday?: number
  replacedBy?: string | null
  effectivePlan?: PlanId
  online?: boolean
}

export interface InspectKeyResult {
  key: string
  planId: PlanId
  planName: string
  bound: boolean
  signature: 'valid' | 'invalid' | 'unknown'
  validHere: boolean
  status?: KeyStatus
}

export interface PaymentInfo {
  bankName: string
  accountNumber: string
  accountName: string
  transferNote: string
}

export interface AppSettings {
  chromePath: string
  zaloPhone: string
  payment: PaymentInfo
  allowUserAddTools: boolean
  chromeConsumesUse: boolean
  defaultFlowUrl: string
  plans: PlanConfig[]
}

export interface LogEntry {
  ts: number
  type: 'auth' | 'tool' | 'chrome' | 'admin' | 'system'
  message: string
}

export interface RunningState {
  tools: Record<string, number>
  chrome: Record<string, number>
}

export interface BatchOpenOptions {
  ids: string[]
  delayMs: number
  layout: 'grid' | 'default'
}

export type ErrorCode =
  | 'UPDATE_REQUIRED'
  | 'INVALID_KEY'
  | 'HWID_MISMATCH'
  | 'BANNED'
  | 'KEY_USED'
  | 'EXPIRED'
  | 'LIMIT_REACHED'
  | 'NOT_LOGGED_IN'
  | 'FORBIDDEN'
  | 'CLOCK_TAMPER'
  | 'NOT_FOUND'
  | 'BAD_INPUT'
  | 'SESSION_REPLACED'
  | 'NETWORK'
  | 'NO_KEY'
  | 'TWO_FACTOR_REQUIRED'
  | 'SYSTEM'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code: ErrorCode }

/** Trạng thái xác thực 2 lớp (TOTP) của tài khoản Admin */
export interface TotpStatus {
  enabled: boolean
  /** Số mã khôi phục còn lại */
  recoveryLeft: number
}

/** Thông tin thiết lập 2FA (hiển thị QR / nhập tay vào ứng dụng Authenticator) */
export interface TotpSetup {
  /** Khóa bí mật Base32 */
  secret: string
  /** URI otpauth://totp/... */
  otpauthUrl: string
}

export interface DialogFilter {
  name: string
  extensions: string[]
}

/** Trạng thái tự cập nhật */
export interface UpdateStatus {
  /** Có cấu hình nguồn cập nhật và đang chạy bản đã đóng gói */
  enabled: boolean
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'error'
  currentVersion: string
  /** Phiên bản mới nhất trên server (nếu biết) */
  version: string | null
  /** % tải xuống */
  percent: number
  notes: string | null
  /** Bản đang dùng thấp hơn phiên bản tối thiểu => phải cập nhật mới dùng tiếp */
  mandatory: boolean
  error: string | null
  checkedAt: number | null
}

/** Vị trí 1 khung Flow nhúng trên giao diện (px CSS, tính từ góc trái-trên cửa sổ) */
export interface FlowLayoutRect {
  id: string
  x: number
  y: number
  width: number
  height: number
}

/** Trạng thái nhúng cửa sổ tool .exe vào Studio */
export interface ToolEmbedState {
  /** Id dùng với launcher: id tool tự thêm, hoặc "cat:<id>" với tool trong kho */
  id: string
  name: string
  pid: number
  state: 'finding' | 'embedded' | 'failed'
  message?: string
}

/** Vị trí vùng hiển thị tool nhúng (px CSS, tính từ góc trái-trên cửa sổ) */
export interface EmbedLayoutRect {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export type FlowNavAction =
  | 'back'
  | 'forward'
  | 'reload'
  | 'stop'
  | 'home'
  | 'load'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'devtools'
  | 'external'

export interface FlowViewState {
  id: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  zoom: number
  crashed: boolean
  /** Đường dẫn file vừa tải xong (nếu có) */
  download: string | null
}

/** Tool trong kho tập trung (Admin đăng, lưu trên server) */
export interface CatalogTool {
  id: string
  name: string
  description: string
  category: string
  icon: string | null
  minPlan: PlanId | null
  minPlanName: string | null
  fileName: string
  fileSize: number
  sha256: string
  kind: 'exe' | 'zip'
  /** File .exe cần chạy bên trong .zip */
  entry: string
  args: string
  version: number
  enabled: boolean
  sort: number
  updatedAt: number
  /** Gói của người dùng hiện tại được phép dùng */
  allowed: boolean
  /** Link tải (chỉ có khi allowed) */
  fileUrl: string | null
  /** Tool cần key riêng cho từng khách (cấp từ Kho key tool) */
  useKeys: boolean
  /** Hướng dẫn nhập key hiện cho khách */
  keyHint: string
  /** Chỉ có ở danh sách Admin */
  keysTotal?: number
  keysFree?: number
}

/** Key tool trong kho (Admin xem) */
export interface ToolKeyRecord {
  id: string
  value: string
  note: string
  assignedKey: string | null
  assignedAt: number | null
  createdAt: number
  customerNote: string | null
  /** Khách đã hết hạn / bị khóa: có thể thu hồi */
  reclaimable: boolean
}

/** Key tool cấp cho khách */
export interface ToolKeyGrant {
  value: string
  hint: string
  tool: string
}

export type CatalogInstallStatus = 'not_installed' | 'installed' | 'outdated' | 'downloading' | 'locked'

export interface CatalogToolState extends CatalogTool {
  status: CatalogInstallStatus
  installedVersion: number | null
  /** % tải xuống khi đang tải */
  progress: number
  running: boolean
}

/** Dữ liệu Admin gửi khi thêm / sửa tool trong kho */
export interface CatalogToolInput {
  id?: string
  name: string
  description: string
  category: string
  icon: string | null
  minPlan: PlanId | null
  args: string
  enabled: boolean
  sort: number
  /** File trên máy Admin để đẩy lên (bỏ trống khi sửa mà không đổi file) */
  filePath?: string
  /** File .exe cần chạy bên trong .zip */
  entry?: string
  useKeys: boolean
  keyHint: string
}

export interface CatalogProgress {
  id: string
  phase: 'hash' | 'upload' | 'download' | 'extract' | 'done' | 'error'
  percent: number
  message?: string
}
