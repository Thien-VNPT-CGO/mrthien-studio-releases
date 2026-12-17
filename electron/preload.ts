/**
 * Cầu nối bảo mật: chỉ lộ đúng các hàm cần thiết ra window.api (contextIsolation).
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AppSettings,
  BatchOpenOptions,
  ChromeProfile,
  ChromeProfileInput,
  DialogFilter,
  FlowLoginState,
  GoogleAccount,
  InspectKeyResult,
  KeyRecord,
  LogEntry,
  PlanConfig,
  PlanId,
  Result,
  SessionInfo,
  ToolInput,
  ToolItem,
  UpdateStatus,
  FlowLayoutRect,
  FlowNavAction,
  FlowViewState,
  CatalogProgress,
  CatalogToolInput,
  CatalogToolState,
  EmbedLayoutRect,
  ToolEmbedState,
  ToolKeyGrant,
  ToolKeyRecord,
  TotpSetup,
  TotpStatus,
} from '../shared/types'

const call = <T>(channel: string, ...args: unknown[]): Promise<Result<T>> => ipcRenderer.invoke(channel, ...args)

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  win: {
    minimize: () => call<void>('win:minimize'),
    toggleMaximize: () => call<boolean>('win:toggleMaximize'),
    close: () => call<void>('win:close'),
    onMaximized: (cb: (v: boolean) => void) => on('win:maximized', cb),
  },
  app: {
    info: () =>
      call<{ version: string; dataDir: string; licenseMode: 'offline' | 'online'; serverUrl: string | null }>('app:info'),
    copy: (text: string) => call<void>('app:copy', text),
    openExternal: (url: string) => call<boolean>('app:openExternal', url),
    openDataDir: () => call<boolean>('app:openDataDir'),
    pickFile: (title: string, filters: DialogFilter[]) => call<string | null>('app:pickFile', title, filters),
    readImage: (filePath: string) => call<string>('app:readImage', filePath),
    settings: () => call<AppSettings>('settings:get'),
  },
  update: {
    status: () => call<UpdateStatus>('update:status'),
    check: () => call<UpdateStatus>('update:check'),
    install: () => call<true>('update:install'),
    onChanged: (cb: (s: UpdateStatus) => void) => on('update:changed', cb),
  },
  auth: {
    session: () => call<SessionInfo>('auth:session'),
    refresh: () => call<SessionInfo>('auth:refresh'),
    activate: (key: string) => call<SessionInfo>('auth:activate', key),
    adminLogin: (u: string, p: string, code?: string) => call<SessionInfo>('auth:adminLogin', u, p, code ?? ''),
    logout: () => call<SessionInfo>('auth:logout'),
    onChanged: (cb: (s: SessionInfo) => void) => on('session:changed', cb),
  },
  tools: {
    list: () => call<{ tools: ToolItem[]; running: Record<string, number> }>('tools:list'),
    add: (input: ToolInput) => call<ToolItem[]>('tools:add', input),
    update: (id: string, input: ToolInput) => call<ToolItem[]>('tools:update', id, input),
    remove: (id: string) => call<ToolItem[]>('tools:remove', id),
    extractIcon: (exePath: string) => call<string | null>('tools:extractIcon', exePath),
    launch: (id: string, embed?: boolean) => call<{ pid: number; embedId: string | null }>('tools:launch', id, embed ?? false),
    stop: (id: string) => call<true>('tools:stop', id),
    onStatus: (cb: (s: { id: string; pid: number | null }) => void) => on('tools:status', cb),
  },
  chrome: {
    list: () =>
      call<{ profiles: ChromeProfile[]; running: Record<string, number>; chromePath: string | null }>('chrome:list'),
    detect: () => call<string>('chrome:detect'),
    setPath: (p: string) => call<string>('chrome:setPath', p),
    create: (input: ChromeProfileInput) => call<ChromeProfile[]>('chrome:create', input),
    createMany: (prefix: string, count: number) => call<ChromeProfile[]>('chrome:createMany', prefix, count),
    update: (id: string, input: ChromeProfileInput) => call<ChromeProfile[]>('chrome:update', id, input),
    remove: (id: string) => call<ChromeProfile[]>('chrome:remove', id),
    open: (id: string) => call<number>('chrome:open', id),
    openBatch: (opts: BatchOpenOptions) => call<{ opened: number; errors: string[] }>('chrome:openBatch', opts),
    cancelBatch: () => call<void>('chrome:cancelBatch'),
    close: (id: string) => call<true>('chrome:close', id),
    closeAll: () => call<true>('chrome:closeAll'),
    onStatus: (cb: (s: { id: string; pid: number | null }) => void) => on('chrome:status', cb),
    onBatchProgress: (cb: (p: { done: number; total: number; name: string }) => void) =>
      on('chrome:batchProgress', cb),
  },
  catalog: {
    list: () => call<CatalogToolState[]>('catalog:list'),
    install: (id: string) => call<true>('catalog:install', id),
    launch: (id: string, embed?: boolean) =>
      call<{ pid: number; key: ToolKeyGrant | null; embedId: string | null }>('catalog:launch', id, embed ?? false),
    key: (id: string) => call<ToolKeyGrant | null>('catalog:key', id),
    stop: (id: string) => call<true>('catalog:stop', id),
    onProgress: (cb: (p: CatalogProgress) => void) => on('catalog:progress', cb),
  },
  embed: {
    /** Gửi vị trí vùng hiển thị tool nhúng (gọi liên tục khi giao diện đổi kích thước) */
    layout: (rects: EmbedLayoutRect[]) => ipcRenderer.send('embed:layout', rects),
    /** Đưa cửa sổ của tool đang chạy (kể cả chạy từ lần mở Studio trước) vào Studio */
    attach: (id: string) => call<ToolEmbedState>('embed:attach', id),
    detach: (id: string) => call<boolean>('embed:detach', id),
    stop: (id: string) => call<boolean>('embed:stop', id),
    list: () => call<ToolEmbedState[]>('embed:list'),
    onState: (cb: (s: ToolEmbedState) => void) => on('embed:state', cb),
    onClosed: (cb: (id: string) => void) => on('embed:closed', cb),
  },
  flow: {
    list: () => call<FlowViewState[]>('flow:list'),
    open: (id: string) => call<FlowViewState>('flow:open', id),
    close: (id: string) => call<void>('flow:close', id),
    closeAll: () => call<void>('flow:closeAll'),
    nav: (id: string, action: FlowNavAction, url?: string) => call<FlowViewState>('flow:nav', id, action, url),
    /** Gửi vị trí các khung (gọi liên tục khi giao diện đổi kích thước) */
    layout: (rects: FlowLayoutRect[]) => ipcRenderer.send('flow:layout', rects),
    onState: (cb: (s: FlowViewState) => void) => on('flow:state', cb),
    onClosed: (cb: (id: string) => void) => on('flow:closed', cb),
    /** Trạng thái tự động đăng nhập Google của khung Flow */
    onLogin: (cb: (s: FlowLoginState) => void) => on('flow:login', cb),
  },
  admin: {
    generateKeys: (planId: PlanId, count: number, hwid: string, note: string) =>
      call<KeyRecord[]>('admin:generateKeys', planId, count, hwid, note),
    listKeys: () => call<KeyRecord[]>('admin:listKeys'),
    catalogList: () => call<CatalogToolState[]>('admin:catalogList'),
    catalogSave: (input: CatalogToolInput) => call<CatalogToolState[]>('admin:catalogSave', input),
    catalogDelete: (id: string) => call<CatalogToolState[]>('admin:catalogDelete', id),
    catalogZipEntries: (file: string) => call<string[]>('admin:catalogZipEntries', file),
    toolKeys: (toolId: string) => call<ToolKeyRecord[]>('admin:toolKeys', toolId),
    toolKeysAdd: (toolId: string, values: string, note: string) => call<ToolKeyRecord[]>('admin:toolKeysAdd', toolId, values, note),
    toolKeyAction: (id: string, action: 'release' | 'delete') => call<ToolKeyRecord[]>('admin:toolKeyAction', id, action),
    toolKeysReclaim: (toolId: string) => call<ToolKeyRecord[]>('admin:toolKeysReclaim', toolId),
    githubStatus: () => call<{ hasToken: boolean; repo: string | null }>('admin:githubStatus'),
    githubSetToken: (token: string | null) => call<{ hasToken: boolean; repo: string | null }>('admin:githubSetToken', token),
    extendKey: (key: string, days: number) => call<KeyRecord[]>('admin:extendKey', key, days),
    setBanned: (key: string, banned: boolean) => call<KeyRecord[]>('admin:setBanned', key, banned),
    resetHwid: (key: string) => call<KeyRecord[]>('admin:resetHwid', key),
    deleteKey: (key: string) => call<KeyRecord[]>('admin:deleteKey', key),
    inspectKey: (key: string) => call<InspectKeyResult>('admin:inspectKey', key),
    updatePlans: (plans: PlanConfig[]) => call<PlanConfig[]>('admin:updatePlans', plans),
    updateSettings: (patch: Partial<Omit<AppSettings, 'plans'>>) => call<AppSettings>('admin:updateSettings', patch),
    changePassword: (u: string, oldP: string, newP: string) => call<true>('admin:changePassword', u, oldP, newP),
    totpStatus: () => call<TotpStatus>('admin:totpStatus'),
    totpSetup: () => call<TotpSetup>('admin:totpSetup'),
    totpEnable: (code: string) => call<string[]>('admin:totpEnable', code),
    totpDisable: (code: string) => call<true>('admin:totpDisable', code),
    resetUsage: (key?: string) => call<true>('admin:resetUsage', key),
    googleAccounts: () => call<GoogleAccount[]>('admin:googleAccounts'),
    googleAccountsSave: (accounts: GoogleAccount[]) => call<GoogleAccount[]>('admin:googleAccountsSave', accounts),
    logs: () => call<LogEntry[]>('admin:logs'),
    exportKeys: (keys: string[]) => call<boolean>('admin:exportKeys', keys),
  },
}

export type StudioApi = typeof api

contextBridge.exposeInMainWorld('api', api)
