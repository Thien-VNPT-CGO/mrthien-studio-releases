# Chuẩn bị logo & icon ứng dụng
#  - Nếu truyền -Source: copy file logo đó vào src/assets/logo.png
#  - Nếu chưa có src/assets/logo.png: tạo logo tạm (huy hiệu cam)
#  - Sinh build/icon.png (256x256) và build/icon.ico cho electron-builder
param(
  [string]$Source = ""
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$logo = Join-Path $root "src\assets\logo.png"
$buildDir = Join-Path $root "build"
New-Item -ItemType Directory -Force (Split-Path $logo) | Out-Null
New-Item -ItemType Directory -Force $buildDir | Out-Null

if ($Source -ne "") {
  if (-not (Test-Path -LiteralPath $Source)) { throw "Khong tim thay file logo: $Source" }
  $img = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Source).Path)
  $img.Save($logo, [System.Drawing.Imaging.ImageFormat]::Png)
  $img.Dispose()
  Write-Host "Da chep logo vao $logo"
}

if (-not (Test-Path -LiteralPath $logo)) {
  $size = 512
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = "AntiAlias"
  $g.TextRenderingHint = "AntiAliasGridFit"
  $g.Clear([System.Drawing.Color]::Transparent)
  $rect = New-Object System.Drawing.Rectangle 16, 16, ($size - 32), ($size - 32)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 255, 133, 51)), ([System.Drawing.Color]::FromArgb(255, 214, 72, 0)), 45
  $g.FillEllipse($brush, $rect)
  $inner = New-Object System.Drawing.Rectangle 52, 52, ($size - 104), ($size - 104)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 13, 13, 16))), $inner)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 255, 107, 0)), 6
  $g.DrawEllipse($pen, $inner)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = "Center"; $fmt.LineAlignment = "Center"
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $orange = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 255, 107, 0))
  $g.DrawString("MT", (New-Object System.Drawing.Font "Segoe UI", 150, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)), $white, (New-Object System.Drawing.RectangleF 0, 120, $size, 200), $fmt)
  $g.DrawString("STUDIO AI", (New-Object System.Drawing.Font "Segoe UI", 44, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)), $orange, (New-Object System.Drawing.RectangleF 0, 300, $size, 70), $fmt)
  $g.Dispose()
  $bmp.Save($logo, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "Da tao logo tam tai $logo (thay bang logo that khi co)"
}

# --- icon.png 256x256 (giu ti le, can giua) ---
$src = [System.Drawing.Image]::FromFile($logo)
$ico = New-Object System.Drawing.Bitmap 256, 256
$g = [System.Drawing.Graphics]::FromImage($ico)
$g.InterpolationMode = "HighQualityBicubic"
$g.SmoothingMode = "AntiAlias"
$g.Clear([System.Drawing.Color]::Transparent)
$scale = [Math]::Min(256 / $src.Width, 256 / $src.Height)
$w = [int]($src.Width * $scale); $h = [int]($src.Height * $scale)
$g.DrawImage($src, [int]((256 - $w) / 2), [int]((256 - $h) / 2), $w, $h)
$g.Dispose(); $src.Dispose()
$iconPng = Join-Path $buildDir "icon.png"
$ico.Save($iconPng, [System.Drawing.Imaging.ImageFormat]::Png)
$ico.Dispose()

# --- icon.ico (chua 1 anh PNG 256x256) ---
$png = [System.IO.File]::ReadAllBytes($iconPng)
$fs = [System.IO.File]::Create((Join-Path $buildDir "icon.ico"))
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]1)
$bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0); $bw.Write([Byte]0)
$bw.Write([UInt16]1); $bw.Write([UInt16]32)
$bw.Write([UInt32]$png.Length); $bw.Write([UInt32]22)
$bw.Write($png)
$bw.Close()
Write-Host "Da tao build/icon.png va build/icon.ico"
