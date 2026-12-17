/**
 * Đếm số lớp phủ HTML đang mở (modal, hộp xác nhận, màn hình bắt buộc cập nhật).
 * Khung Flow nhúng là view gốc của Electron nên luôn nằm TRÊN HTML; khi có lớp phủ
 * thì không gian Flow tạm ẩn các khung để lớp phủ không bị che.
 */
import { useEffect, useState } from 'react'

let count = 0
const listeners = new Set<(n: number) => void>()

function emit() {
  for (const l of listeners) l(count)
}

/** Đăng ký 1 lớp phủ khi `active` = true */
export function useOverlay(active: boolean): void {
  useEffect(() => {
    if (!active) return
    count++
    emit()
    return () => {
      count--
      emit()
    }
  }, [active])
}

/** Số lớp phủ đang mở */
export function useOverlayCount(): number {
  const [n, setN] = useState(count)
  useEffect(() => {
    listeners.add(setN)
    return () => void listeners.delete(setN)
  }, [])
  return n
}
