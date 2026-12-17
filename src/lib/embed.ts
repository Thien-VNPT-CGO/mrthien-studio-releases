/**
 * Trạng thái tool đang nhúng trong Studio, dùng chung giữa App và các trang.
 * Cửa sổ tool là cửa sổ gốc của Windows nên vùng hiển thị do component
 * EmbeddedToolView đo và gửi xuống main process.
 */
import { useEffect, useState } from 'react'
import type { ToolEmbedState } from '../../shared/types'

let current: ToolEmbedState | null = null
const listeners = new Set<(state: ToolEmbedState | null) => void>()

export type EmbeddedUpdater =
  | ToolEmbedState
  | null
  | ((current: ToolEmbedState | null) => ToolEmbedState | null)

export function setEmbeddedTool(next: EmbeddedUpdater): void {
  current = typeof next === 'function' ? next(current) : next
  for (const listener of listeners) listener(current)
}

export function useEmbeddedTool(): [ToolEmbedState | null, (next: EmbeddedUpdater) => void] {
  const [state, setState] = useState(current)
  useEffect(() => {
    listeners.add(setState)
    setState(current)
    return () => void listeners.delete(setState)
  }, [])
  return [state, setEmbeddedTool]
}
