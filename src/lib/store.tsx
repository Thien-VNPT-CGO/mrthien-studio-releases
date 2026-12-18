import { createContext, useContext } from 'react'
import type { AppSettings, SessionInfo } from '../../shared/types'

export type PageId = 'tools' | 'chrome' | 'pricing' | 'admin'

export interface AppState {
  session: SessionInfo
  settings: AppSettings
  setSession: (s: SessionInfo) => void
  reloadSettings: () => Promise<void>
  go: (p: PageId) => void
  /** Hiện modal bảng giá (khi hết hạn / hết lượt) */
  showRenew: () => void
  /** Chế độ chỉ hiển thị khung Google Flow (ẩn thanh bên + thanh trên của app) */
  flowFocus: boolean
  setFlowFocus: (v: boolean) => void
}

export const AppCtx = createContext<AppState>(null as unknown as AppState)
export const useApp = () => useContext(AppCtx)
