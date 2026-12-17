/// <reference types="vite/client" />
import type { StudioApi } from '../electron/preload'

declare global {
  interface Window {
    api: StudioApi
  }
}

export {}
