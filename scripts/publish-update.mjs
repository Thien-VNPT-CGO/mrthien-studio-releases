#!/usr/bin/env node
/**
 * Phát hành bản cập nhật cho chức năng tự cập nhật.
 *
 * Cách dùng (sau khi đã tăng "version" trong package.json và chạy `npm run build`):
 *
 *   $env:GITHUB_TOKEN = "github_pat_..."      # token của BẠN, quyền Contents: Read and write trên repo phát hành
 *   npm run release -- --notes="Sửa lỗi mở Chrome, thêm tool mới"
 *   npm run release -- --notes="..." --mandatory     # bắt buộc mọi máy cập nhật lên bản này
 *   npm run release -- --min=1.0.3                    # chỉ đổi phiên bản tối thiểu
 *
 * Kho phát hành lấy từ "updateUrl" trong license-server.json:
 *   https://github.com/<owner>/<repo>/releases/latest/download
 *
 * Tuỳ chọn --out=<thư mục>: không đẩy lên GitHub mà chép file vào thư mục đó
 * (dùng khi tự host trên web server riêng, hoặc để thử).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/)
    return m ? [m[1], m[2] ?? true] : [a, true]
  }),
)

const die = (msg) => {
  console.error(`\n✖ ${msg}\n`)
  process.exit(1)
}
const semverRe = /^\d+\.\d+\.\d+$/

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const version = pkg.version
const relDir = path.join(ROOT, 'release', version)
if (!fs.existsSync(relDir)) die(`Không thấy thư mục ${relDir}. Hãy chạy "npm run build" trước.`)

const latestYml = path.join(relDir, 'latest.yml')
if (!fs.existsSync(latestYml)) die('Không thấy latest.yml — kiểm tra mục "publish" trong electron-builder.json rồi build lại.')
const yml = fs.readFileSync(latestYml, 'utf8')
const ymlVersion = yml.match(/^version:\s*(.+)$/m)?.[1]?.trim()
if (ymlVersion !== version) die(`latest.yml ghi version ${ymlVersion}, package.json là ${version}. Hãy build lại.`)
const exeName = yml.match(/^path:\s*(.+)$/m)?.[1]?.trim()
const exe = exeName && path.join(relDir, exeName)
if (!exe || !fs.existsSync(exe)) die(`Không thấy bộ cài ${exeName}.`)
const blockmap = `${exe}.blockmap`

let cfg = {}
try {
  cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'license-server.json'), 'utf8'))
} catch {
  /* không có file cấu hình */
}
const updateUrl = String(args.url ?? cfg.updateUrl ?? '').replace(/\/+$/, '')

// ---------- policy.json (phiên bản tối thiểu bắt buộc) ----------
async function currentPolicy() {
  if (!updateUrl) return {}
  try {
    const r = await fetch(`${updateUrl}/policy.json?t=${Date.now()}`, { redirect: 'follow' })
    return r.ok ? await r.json() : {}
  } catch {
    return {}
  }
}

const prev = await currentPolicy()
let minVersion = typeof prev.minVersion === 'string' ? prev.minVersion : '0.0.0'
if (args.mandatory) minVersion = version
if (typeof args.min === 'string') {
  if (!semverRe.test(args.min)) die('--min phải có dạng x.y.z')
  minVersion = args.min
}
const notes = typeof args.notes === 'string' ? args.notes.replace(/\\n/g, '\n') : `Phiên bản ${version}`
const policy = { minVersion, notes, version, publishedAt: new Date().toISOString() }

const files = [
  { name: path.basename(exe), file: exe },
  ...(fs.existsSync(blockmap) ? [{ name: path.basename(blockmap), file: blockmap }] : []),
  { name: 'policy.json', data: Buffer.from(JSON.stringify(policy, null, 2)) },
  // latest.yml luôn đưa lên CUỐI để máy khách không thấy bản mới khi bộ cài chưa lên xong
  { name: 'latest.yml', file: latestYml },
]

console.log(`\nPhát hành v${version}`)
console.log(`  Bộ cài       : ${path.basename(exe)} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)`)
console.log(`  Bắt buộc từ  : ${minVersion}${args.mandatory ? '  (BẮT BUỘC cập nhật lên bản này)' : ''}`)
console.log(`  Ghi chú      : ${notes}\n`)

// ---------- Chế độ thư mục ----------
if (typeof args.out === 'string') {
  const out = path.resolve(args.out)
  fs.mkdirSync(out, { recursive: true })
  for (const f of files) {
    if (f.file) fs.copyFileSync(f.file, path.join(out, f.name))
    else fs.writeFileSync(path.join(out, f.name), f.data)
    console.log(`  ✔ ${f.name}`)
  }
  console.log(`\nĐã chép vào ${out}\n`)
  process.exit(0)
}

// ---------- GitHub Releases ----------
const gh = updateUrl.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download$/)
const repo = typeof args.repo === 'string' ? args.repo : gh ? `${gh[1]}/${gh[2]}` : null
if (!repo) {
  die('Chưa có "updateUrl" dạng https://github.com/<owner>/<repo>/releases/latest/download trong license-server.json (hoặc dùng --repo=owner/repo).')
}
const token = process.env.GITHUB_TOKEN
if (!token) die('Thiếu biến môi trường GITHUB_TOKEN (Fine-grained token, quyền Contents: Read and write trên repo phát hành).')

const api = async (method, url, body, headers = {}) => {
  const r = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
  })
  const text = await r.text()
  const json = text ? JSON.parse(text) : null
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status}: ${json?.message ?? text}`)
  return json
}

try {
  await api('GET', `/repos/${repo}`)
} catch (e) {
  die(`Không truy cập được kho phát hành ${repo}: ${e.message}\nKiểm tra "updateUrl" trong license-server.json (đúng owner/repo) và quyền của GITHUB_TOKEN.`)
}

const tag = `v${version}`
try {
  await api('GET', `/repos/${repo}/releases/tags/${tag}`)
  die(`Release ${tag} đã tồn tại trên ${repo}. Hãy tăng "version" trong package.json rồi build lại.`)
} catch (e) {
  if (!/→ 404/.test(e.message)) die(e.message)
}

// Tạo dạng nháp, đưa đủ file lên rồi mới công bố => máy khách không bao giờ thấy bản thiếu file
const rel = await api('POST', `/repos/${repo}/releases`, { tag_name: tag, name: tag, body: notes, draft: true })
try {
  for (const f of files) {
    const data = f.file ? fs.readFileSync(f.file) : f.data
    process.stdout.write(`  ↑ ${f.name} ... `)
    await api('POST', `https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(f.name)}`, data, {
      'Content-Type': f.name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    })
    console.log('xong')
  }
  await api('PATCH', `/repos/${repo}/releases/${rel.id}`, { draft: false, make_latest: 'true' })
} catch (e) {
  console.error(`\n✖ ${e.message}\nBản nháp ${tag} vẫn còn trên GitHub — xóa nó rồi chạy lại.`)
  process.exit(1)
}
console.log(`\n✔ Đã phát hành ${tag}: https://github.com/${repo}/releases/tag/${tag}`)
console.log('  Máy khách sẽ tự tải trong lần kiểm tra tiếp theo (khi mở app hoặc mỗi 4 giờ).\n')
