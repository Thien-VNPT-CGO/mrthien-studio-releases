// Server license giả lập Supabase chạy tại máy (mặc định http://127.0.0.1:54321)
//   npm run server:dev -- --admin=MatKhauAdmin@2026
// Tham số: --admin=<mật khẩu admin>  --port=54321  --key=dev-anon-key  --data=<thư mục> | --data=memory
// Cho app kết nối:
//   $env:MRTHIEN_LICENSE_URL="http://127.0.0.1:54321"; $env:MRTHIEN_LICENSE_KEY="dev-anon-key"; npm run dev
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDb, rpc } from './pg.mjs'

const arg = (name, def) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`))
  return a ? a.slice(name.length + 3) : def
}
const here = path.dirname(fileURLToPath(import.meta.url))
const port = Number(arg('port', 54321))
const dataArg = arg('data', path.join(here, '.pgdata'))
const anonKey = arg('key', 'dev-anon-key')

const db = await openDb(dataArg === 'memory' ? undefined : dataArg)
const admin = arg('admin', '')
if (admin) {
  await db.query('select public.lic_setup_admin($1)', [admin])
  console.log('Đã đặt mật khẩu Admin server.')
}

http
  .createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    const m = req.url?.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)
    if (req.method !== 'POST' || !m) return send(404, { message: 'Not found' })
    if (req.headers.apikey !== anonKey) return send(401, { message: 'Invalid API key' })
    let body = ''
    for await (const c of req) body += c
    try {
      send(200, await rpc(db, m[1], body ? JSON.parse(body) : {}))
    } catch (e) {
      send(400, { message: e.message })
    }
  })
  .listen(port, '127.0.0.1', () => console.log(`License dev server: http://127.0.0.1:${port}  (apikey: ${anonKey})`))
