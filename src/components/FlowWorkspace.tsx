import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Columns2,
  Fullscreen,
  Home,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Power,
  RotateCw,
  Square,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChromeProfile, FlowLayoutRect, FlowLoginState, FlowNavAction, FlowViewState } from '../../shared/types'
import { cx } from '../lib/format'
import { useOverlayCount } from '../lib/overlay'
import { useApp } from '../lib/store'

export type FlowLayoutMode = 'tabs' | 'grid'

interface Props {
  profiles: ChromeProfile[]
  flows: Record<string, FlowViewState>
  /** Trạng thái tự động đăng nhập Google theo từng khung Flow */
  logins: Record<string, FlowLoginState>
  order: string[]
  active: string | null
  setActive: (id: string) => void
  mode: FlowLayoutMode
  setMode: (m: FlowLayoutMode) => void
  onClose: (id: string) => void
  onCloseAll: () => void
  /** Nội dung hiển thị khi chưa mở khung nào */
  empty: ReactNode
}

/** Số cột lưới theo số khung */
const gridCols = (n: number) => (n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4)

export default function FlowWorkspace({ profiles, flows, logins, order, active, setActive, mode, setMode, onClose, onCloseAll, empty }: Props) {
  const overlays = useOverlayCount()
  const { flowFocus, setFlowFocus } = useApp()
  const [maxId, setMaxId] = useState<string | null>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? 'Profile'

  // Khung đang hiển thị
  const visible = order.filter((id) => flows[id])
  const shown = maxId && flows[maxId] ? [maxId] : mode === 'tabs' ? (active && flows[active] ? [active] : visible.slice(0, 1)) : visible

  useEffect(() => {
    if (maxId && !flows[maxId]) setMaxId(null)
  }, [flows, maxId])

  // Đóng hết khung thì trả lại giao diện đầy đủ
  useEffect(() => {
    if (flowFocus && !visible.length) setFlowFocus(false)
  }, [flowFocus, visible.length, setFlowFocus])

  // Đo vị trí các khung và gửi cho main process đặt WebContentsView đè lên
  useEffect(() => {
    let last = ''
    const tick = () => {
      let rects: FlowLayoutRect[] = []
      if (overlays === 0 && document.visibilityState === 'visible' && areaRef.current) {
        rects = [...areaRef.current.querySelectorAll<HTMLElement>('[data-flow-body]')].map((el) => {
          const r = el.getBoundingClientRect()
          return { id: el.dataset.flowBody!, x: r.left, y: r.top, width: r.width, height: r.height }
        })
      }
      const key = JSON.stringify(rects.map((r) => [r.id, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]))
      if (key !== last) {
        last = key
        window.api.flow.layout(rects)
      }
    }
    tick()
    const t = setInterval(tick, 80)
    window.addEventListener('resize', tick)
    return () => {
      clearInterval(t)
      window.removeEventListener('resize', tick)
      window.api.flow.layout([])
    }
  }, [overlays])

  if (!visible.length) return <>{empty}</>

  const cols = shown.length > 1 ? gridCols(shown.length) : 1

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Thanh tab + chế độ xem (ẩn khi ở chế độ chỉ hiển thị khung Flow) */}
      {!flowFocus && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-line bg-base-card/60">
        <div className="flex p-0.5 rounded-lg bg-base border border-line shrink-0">
          {(
            [
              ['tabs', 'Từng tab', Columns2],
              ['grid', 'Xếp lưới', LayoutGrid],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => {
                setMode(id)
                setMaxId(null)
              }}
              className={cx(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap',
                mode === id && !maxId ? 'bg-brand text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
        <div className="flex-1 flex items-center gap-1 overflow-x-auto min-w-0">
          {visible.map((id) => {
            const st = flows[id]
            const on = shown.includes(id)
            return (
              <div
                key={id}
                className={cx(
                  'group flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border text-xs whitespace-nowrap cursor-pointer',
                  on ? 'border-brand/60 bg-brand/10 text-ink' : 'border-line text-ink-muted hover:text-ink hover:border-brand/30',
                )}
                onClick={() => {
                  setActive(id)
                  if (mode === 'grid') setMaxId(maxId === id ? null : maxId ? id : null)
                }}
                title={name(id)}
              >
                {st.loading ? (
                  <Loader2 size={11} className="animate-spin text-brand" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-ok" />
                )}
                <span className="max-w-[140px] truncate font-medium">{name(id)}</span>
                <button
                  className="p-0.5 rounded text-ink-muted hover:text-danger hover:bg-danger/10"
                  title="Đóng khung"
                  onClick={(e) => {
                    e.stopPropagation()
                    onClose(id)
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}
        </div>
        <button
          className="btn-ghost btn-sm shrink-0"
          onClick={() => setFlowFocus(true)}
          title="Chỉ hiển thị khung Flow (ẩn thanh bên + thanh trên của app)"
        >
          <Fullscreen size={13} /> Toàn màn hình
        </button>
        <button className="btn-danger btn-sm shrink-0" onClick={onCloseAll} title="Đóng tất cả khung Flow">
          <Power size={13} /> Đóng tất cả
        </button>
      </div>
      )}

      {/* Vùng hiển thị các khung */}
      <div
        ref={areaRef}
        className={cx('flex-1 min-h-0 grid bg-base', !flowFocus && 'gap-2 p-2')}
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridAutoRows: 'minmax(0, 1fr)',
        }}
      >
        {shown.map((id) => (
          <FlowPane
            key={id}
            id={id}
            name={name(id)}
            st={flows[id]}
            login={logins[id]}
            focus={flowFocus}
            maximized={maxId === id}
            canMaximize={mode === 'grid' && visible.length > 1}
            onMaximize={() => setMaxId(maxId === id ? null : id)}
            onClose={() => onClose(id)}
          />
        ))}
      </div>
    </div>
  )
}

function FlowPane({
  id,
  name,
  st,
  login,
  focus,
  maximized,
  canMaximize,
  onMaximize,
  onClose,
}: {
  id: string
  name: string
  st: FlowViewState
  login?: FlowLoginState
  /** Chế độ chỉ hiển thị khung Flow: ẩn thanh điều hướng, khung phủ kín */
  focus: boolean
  maximized: boolean
  canMaximize: boolean
  onMaximize: () => void
  onClose: () => void
}) {
  const nav = (a: FlowNavAction, url?: string) => void window.api.flow.nav(id, a, url)
  const Btn = ({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode }) => (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="p-1 rounded-md text-ink-muted hover:text-ink hover:bg-base-soft disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  )

  return (
    <div
      className={cx(
        'flex flex-col min-h-0 min-w-0 bg-base-card overflow-hidden',
        focus ? 'rounded-none' : 'rounded-xl border border-line',
      )}
    >
      {!focus && (
        <div className="flex items-center gap-1 px-2 h-9 border-b border-line shrink-0">
        <Btn title="Quay lại" onClick={() => nav('back')} disabled={!st.canGoBack}>
          <ArrowLeft size={14} />
        </Btn>
        <Btn title="Tiến tới" onClick={() => nav('forward')} disabled={!st.canGoForward}>
          <ArrowRight size={14} />
        </Btn>
        {st.loading ? (
          <Btn title="Dừng tải" onClick={() => nav('stop')}>
            <Square size={13} />
          </Btn>
        ) : (
          <Btn title="Tải lại" onClick={() => nav('reload')}>
            <RotateCw size={13} />
          </Btn>
        )}
        <Btn title="Về trang Flow của profile" onClick={() => nav('home')}>
          <Home size={13} />
        </Btn>
        <span className="ml-1 flex-1 min-w-0 text-xs font-bold text-brand whitespace-nowrap truncate">{name}</span>
        {st.loading && <Loader2 size={13} className="animate-spin text-brand shrink-0" />}
        <Btn title="Thu nhỏ trang" onClick={() => nav('zoomOut')}>
          <Minus size={13} />
        </Btn>
        <button
          title="Đặt lại thu phóng"
          onClick={() => nav('zoomReset')}
          className="text-[10px] font-mono text-ink-muted hover:text-ink w-9 text-center"
        >
          {Math.round(st.zoom * 100)}%
        </button>
        <Btn title="Phóng to trang" onClick={() => nav('zoomIn')}>
          <Plus size={13} />
        </Btn>
        {canMaximize && (
          <Btn title={maximized ? 'Thu về lưới' : 'Phóng to khung này'} onClick={onMaximize}>
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </Btn>
        )}
        <Btn title="Đóng khung" onClick={onClose}>
          <X size={14} />
        </Btn>
        </div>
      )}
      {/* Trạng thái tự động đăng nhập Google (nằm trên WebContentsView nên luôn nhìn thấy) */}
      {login && login.state !== 'skipped' && (
        <div
          className={cx(
            'flex items-center gap-2 px-3 py-1.5 text-[11px] border-b shrink-0',
            login.state === 'running' && 'border-brand/30 bg-brand/10 text-brand',
            login.state === 'success' && 'border-ok/30 bg-ok/10 text-ok',
            login.state === 'error' && 'border-danger/30 bg-danger/10 text-danger',
          )}
        >
          {login.state === 'running' && <Loader2 size={12} className="animate-spin shrink-0" />}
          {login.state === 'success' && <CheckCircle2 size={12} className="shrink-0" />}
          {login.state === 'error' && <AlertTriangle size={12} className="shrink-0" />}
          <span className="truncate">
            {login.state === 'running' &&
              (login.kind === 'tool' ? 'Đang tự động đăng nhập công cụ' : 'Đang tự động đăng nhập Google')}
            {login.state === 'success' &&
              (login.kind === 'tool' ? 'Đã tự động đăng nhập công cụ' : 'Đã tự động đăng nhập Google')}
            {login.state === 'error' &&
              (login.kind === 'tool' ? 'Tự động đăng nhập công cụ thất bại' : 'Tự động đăng nhập Google thất bại')}
            {login.email ? ` (${login.email})` : ''}
            {login.message && login.state !== 'running' ? ` — ${login.message}` : '…'}
          </span>
        </div>
      )}
      {/* WebContentsView của main process được đặt đè đúng lên vùng này */}
      <div data-flow-body={id} className="flex-1 min-h-0 grid place-items-center text-xs text-ink-muted">
        {st.crashed ? (
          <button className="btn-ghost btn-sm" onClick={() => nav('reload')}>
            <RotateCw size={13} /> Trang bị lỗi — Tải lại
          </button>
        ) : (
          <span className="flex items-center gap-2">
            <Loader2 size={14} className="animate-spin text-brand" /> Đang tải Google Flow…
          </span>
        )}
      </div>
    </div>
  )
}
