/**
 * Lấy mã phần cứng (HWID) của máy Windows:
 * UUID Mainboard + ProcessorId CPU + Serial ổ cứng hệ thống -> SHA-256.
 */
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import os from 'node:os'

const PS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  '$u=(Get-CimInstance Win32_ComputerSystemProduct).UUID',
  '$c=(Get-CimInstance Win32_Processor | Select-Object -First 1).ProcessorId',
  '$d=(Get-CimInstance Win32_DiskDrive | Sort-Object Index | Select-Object -First 1).SerialNumber',
  '$b=(Get-CimInstance Win32_BaseBoard).SerialNumber',
  'Write-Output ("{0}|{1}|{2}|{3}" -f $u,$c,$d,$b)',
].join('; ')

function runPowerShell(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 15000 },
      (err, stdout) => (err ? reject(err) : resolve(stdout.toString())),
    )
  })
}

function clean(v: string | undefined): string {
  const s = (v ?? '').trim()
  // Một số máy trả về giá trị rác mặc định của nhà sản xuất
  if (!s || /^(0+|f+|none|default string|to be filled by o\.e\.m\.)$/i.test(s.replace(/-/g, ''))) return ''
  return s.toUpperCase()
}

/** Định dạng: 32 ký tự hex chia nhóm 4 -> XXXX-XXXX-...-XXXX */
export function formatHwid(hex: string): string {
  return hex
    .slice(0, 32)
    .toUpperCase()
    .match(/.{1,4}/g)!
    .join('-')
}

export function normalizeHwid(input: string): string {
  return input.replace(/[^0-9a-f]/gi, '').toUpperCase()
}

let cached: string | null = null

export async function getHwid(): Promise<string> {
  if (cached) return cached
  let parts: string[] = []
  if (process.platform === 'win32') {
    try {
      const out = await runPowerShell(PS_SCRIPT)
      parts = out.trim().split('|').map(clean)
    } catch {
      parts = []
    }
  }
  if (parts.filter(Boolean).length < 2) {
    // Dự phòng khi WMI không khả dụng: thông tin hệ điều hành ổn định
    const nets = Object.values(os.networkInterfaces())
      .flat()
      .filter((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00')
      .map((n) => n!.mac)
      .sort()
    parts.push(os.hostname(), os.cpus()[0]?.model ?? '', os.arch(), nets[0] ?? '')
  }
  const hex = crypto.createHash('sha256').update(`MRTHIEN-HWID|${parts.join('|')}`).digest('hex')
  cached = formatHwid(hex)
  return cached
}
