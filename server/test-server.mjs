// Kiểm thử toàn bộ hàm license trên PostgreSQL nhúng:  npm run server:test
import { openDb, rpc } from './pg.mjs'

const db = await openDb()
const results = []
const check = (name, cond, extra) => {
  results.push({ name, ok: !!cond })
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`)
}

const ADMIN = 'MatKhauAdmin@2026'
const HW_ADMIN = 'AAAA-0000-AAAA-0000-AAAA-0000-AAAA-0000'
const HW_A = '1111-2222-3333-4444-5555-6666-7777-8888'
const HW_B = '9999-8888-7777-6666-5555-4444-3333-2222'

// Đặt mật khẩu admin
let threw = false
try { await db.query('select public.lic_setup_admin($1)', ['THAY_MAT_KHAU_ADMIN_O_DAY']) } catch { threw = true }
check('setup rejects placeholder password', threw)
await db.query('select public.lic_setup_admin($1)', [ADMIN])

// App không gọi được hàm nội bộ / setup
let blocked = false
try { await rpc(db, 'lic_setup_admin', { p_new: 'x' }) } catch { blocked = true }
check('rpc gateway blocks lic_setup_admin', blocked)
const priv = await db.query(`select has_function_privilege('anon', 'public._adm_auth(text,text)', 'execute') as a,
  has_function_privilege('anon', 'public.lic_setup_admin(text)', 'execute') as b,
  has_function_privilege('anon', 'public.lic_activate(text,text,text,text)', 'execute') as c,
  has_table_privilege('anon', 'public.lic_keys', 'select') as d`)
check('anon cannot execute internal funcs', !priv.rows[0].a && !priv.rows[0].b, priv.rows[0])
check('anon can execute public RPC', priv.rows[0].c)
check('anon cannot select lic_keys', !priv.rows[0].d)

const cfg = await rpc(db, 'lic_public_config')
check('public config has 6 plans', cfg.ok && cfg.data.plans.length === 6, cfg)

// Admin
check('admin wrong password rejected', !(await rpc(db, 'adm_login', { p_secret: 'sai', p_hwid: HW_ADMIN })).ok)
check('admin login ok', (await rpc(db, 'adm_login', { p_secret: ADMIN, p_hwid: HW_ADMIN })).ok)
const A = (fn, extra = {}) => rpc(db, fn, { p_secret: ADMIN, p_hwid: HW_ADMIN, ...extra })

const g = await A('adm_generate', { p_plan: 'trial', p_count: 3, p_bound_hwid: '', p_note: 'Khach A' })
check('generate 3 trial keys', g.ok && g.data.length === 3, g)
const [k1, k2, k3] = g.data.map((x) => x.key)
check('key format', g.data.every((x) => /^MRTHIEN-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(x.key)))
const gb = await A('adm_generate', { p_plan: 'basic', p_count: 1, p_bound_hwid: HW_B.toLowerCase(), p_note: 'Khach B' })
check('generate bound key', gb.ok && gb.data[0].boundHwid === HW_B, gb)
const kb = gb.data[0].key
const gs = await A('adm_generate', { p_plan: 'standard', p_count: 1 })
const ks = gs.data[0].key
const gl = await A('adm_generate', { p_plan: 'lifetime', p_count: 1 })
const kl = gl.data[0].key
check('bad bound hwid rejected', !(await A('adm_generate', { p_plan: 'basic', p_count: 1, p_bound_hwid: 'ABC' })).ok)

// Kích hoạt
check('invalid key rejected', (await rpc(db, 'lic_activate', { p_key: 'MRTHIEN-0000-0000-0000', p_hwid: HW_A })).code === 'INVALID_KEY')
const a1 = await rpc(db, 'lic_activate', { p_key: k1.toLowerCase().replace(/-/g, ''), p_hwid: HW_A })
check('activate trial (lowercase, no dashes)', a1.ok && a1.data.planId === 'trial' && a1.data.dailyLimit === 15 && a1.data.totalDays === 7 && !!a1.data.token, a1)
let tok = a1.data.token

const aB = await rpc(db, 'lic_activate', { p_key: k1, p_hwid: HW_B })
check('same key on other machine -> HWID_MISMATCH', aB.code === 'HWID_MISMATCH', aB)
const bOther = await rpc(db, 'lic_activate', { p_key: kb, p_hwid: HW_A })
check('bound key on wrong machine -> HWID_MISMATCH', bOther.code === 'HWID_MISMATCH', bOther)

// Lượt dùng
for (let i = 0; i < 15; i++) await rpc(db, 'lic_consume', { p_key: k1, p_hwid: HW_A, p_token: tok, p_reason: 't' })
const c16 = await rpc(db, 'lic_consume', { p_key: k1, p_hwid: HW_A, p_token: tok, p_reason: 't' })
check('limit reached at 15', c16.code === 'LIMIT_REACHED', c16)
check('spoofed hwid on consume rejected', (await rpc(db, 'lic_consume', { p_key: k1, p_hwid: HW_B, p_token: tok })).code === 'HWID_MISMATCH')
check('wrong token rejected', (await rpc(db, 'lic_consume', { p_key: k1, p_hwid: HW_A, p_token: 'x' })).code === 'SESSION_REPLACED')

// Admin reset lượt
await A('adm_reset_usage', { p_key: k1 })
const v0 = await rpc(db, 'lic_validate', { p_key: k1, p_hwid: HW_A, p_token: tok, p_pending: 0 })
check('admin reset usage', v0.ok && v0.data.usedToday === 0, v0)
const vp = await rpc(db, 'lic_validate', { p_key: k1, p_hwid: HW_A, p_token: tok, p_pending: 3 })
check('pending offline uses synced', vp.ok && vp.data.usedToday === 3, vp)

// Đăng nhập lại cùng máy -> phiên mới, phiên cũ bị đá
const re = await rpc(db, 'lic_activate', { p_key: k1, p_hwid: HW_A })
check('relogin same machine issues new token', re.ok && re.data.token && re.data.token !== tok, re)
check('old session kicked', (await rpc(db, 'lic_validate', { p_key: k1, p_hwid: HW_A, p_token: tok })).code === 'SESSION_REPLACED')
tok = re.data.token
check('re-enter current key while logged in -> KEY_USED',
  (await rpc(db, 'lic_activate', { p_key: k1, p_hwid: HW_A, p_current_key: k1, p_current_token: tok })).code === 'KEY_USED')

// Gia hạn cộng dồn: trial(7) + trial(7) = 14, lượt dùng hôm nay được chuyển sang
const r2 = await rpc(db, 'lic_activate', { p_key: k2, p_hwid: HW_A, p_current_key: k1, p_current_token: tok })
check('stack trial + trial = 14 days', r2.ok && r2.data.totalDays === 14 && r2.data.key === k2, r2)
check('usage carried over to new key', r2.ok && r2.data.usedToday === 3, r2.data?.usedToday)
check('old key now replaced', (await rpc(db, 'lic_activate', { p_key: k1, p_hwid: HW_A })).code === 'KEY_USED')
tok = r2.data.token
// Nâng gói: + standard(90) = 104 ngày, gói standard
const r3 = await rpc(db, 'lic_activate', { p_key: ks, p_hwid: HW_A, p_current_key: k2, p_current_token: tok })
check('stack + standard = 104 days, plan standard', r3.ok && r3.data.totalDays === 104 && r3.data.planId === 'standard' && r3.data.dailyLimit === 100, r3)
tok = r3.data.token
// Gói thấp hơn cộng dồn vẫn giữ gói cao
const r4 = await rpc(db, 'lic_activate', { p_key: k3, p_hwid: HW_A, p_current_key: ks, p_current_token: tok })
check('lower plan keeps higher plan', r4.ok && r4.data.planId === 'standard' && r4.data.totalDays === 111, r4)
tok = r4.data.token

// Admin: gia hạn, khóa, reset HWID
const ex = await A('adm_extend', { p_key: k3, p_days: 10 })
const v1 = await rpc(db, 'lic_validate', { p_key: k3, p_hwid: HW_A, p_token: tok })
check('admin extend +10 days', ex.ok && v1.ok && Math.round((v1.data.expiresAt - v1.data.serverTime) / 86400000) === 121, v1)
await A('adm_set_banned', { p_key: k3, p_banned: true })
check('banned key blocked', (await rpc(db, 'lic_validate', { p_key: k3, p_hwid: HW_A, p_token: tok })).code === 'BANNED')
await A('adm_set_banned', { p_key: k3, p_banned: false })
check('unban requires re-login (session cleared)', (await rpc(db, 'lic_validate', { p_key: k3, p_hwid: HW_A, p_token: tok })).code === 'SESSION_REPLACED')
await A('adm_reset_hwid', { p_key: k3 })
const moved = await rpc(db, 'lic_activate', { p_key: k3, p_hwid: HW_B })
check('after reset HWID, key moves to new machine', moved.ok && moved.data.planId === 'standard', moved)
check('old machine now mismatched', (await rpc(db, 'lic_activate', { p_key: k3, p_hwid: HW_A })).code === 'HWID_MISMATCH')

// Hết hạn
await db.query(`update public.lic_keys set expires_at = now() - interval '1 minute' where key = $1`, [k3])
check('expired key cannot consume', (await rpc(db, 'lic_consume', { p_key: k3, p_hwid: HW_B, p_token: moved.data.token })).code === 'EXPIRED')

// Master key vĩnh viễn = quyền admin trên đúng máy
const lf = await rpc(db, 'lic_activate', { p_key: kl, p_hwid: HW_ADMIN })
check('lifetime key -> admin unlimited', lf.ok && lf.data.role === 'admin' && lf.data.dailyLimit === null && lf.data.expiresAt === null, lf)
check('master key works as admin secret on its machine', (await rpc(db, 'adm_login', { p_secret: kl, p_hwid: HW_ADMIN })).ok)
check('master key rejected as admin on other machine', !(await rpc(db, 'adm_login', { p_secret: kl, p_hwid: HW_A })).ok)

// Danh sách & cấu hình
const list = await A('adm_list')
const st = Object.fromEntries(list.data.map((k) => [k.key, k.status]))
check('list statuses', st[k1] === 'replaced' && st[k2] === 'replaced' && st[ks] === 'replaced' && st[k3] === 'expired' && st[kb] === 'unused' && st[kl] === 'active', st)
const up = await A('adm_update_plans', { p_plans: [{ id: 'trial', price: 25000, dailyLimit: 20 }, { id: 'basic', dailyLimit: null }] })
check('update plans', up.ok && up.data.plans[0].price === 25000 && up.data.plans[0].dailyLimit === 20 && up.data.plans[1].dailyLimit === null, up.data?.plans?.slice(0, 2))
const uc = await A('adm_update_config', { p_cfg: { zaloPhone: '0900 000 111', payment: { bankName: 'ACB' }, allowUserAddTools: false } })
check('update config', uc.ok && uc.data.zaloPhone === '0900000111' && uc.data.payment.bankName === 'ACB' && uc.data.payment.accountName && uc.data.allowUserAddTools === false, uc.data)
check('change secret too short rejected', !(await A('adm_change_secret', { p_new: 'short' })).ok)
check('change secret', (await A('adm_change_secret', { p_new: 'MatKhauMoi@2027' })).ok)
check('old secret no longer works', !(await rpc(db, 'adm_login', { p_secret: ADMIN, p_hwid: HW_ADMIN })).ok)
const logs = await rpc(db, 'adm_logs', { p_secret: 'MatKhauMoi@2027', p_hwid: HW_ADMIN, p_limit: 50 })
check('logs available', logs.ok && logs.data.length > 10)
await A('adm_delete', { p_key: kb })

// ---------- Xác thực 2 lớp (2FA/TOTP) ----------
{
  const crypto = await import('node:crypto')
  const SEC = 'MatKhauMoi@2027'
  const b32decode = (s) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    let buf = 0
    let bits = 0
    const out = []
    for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
      buf = (buf << 5) | alphabet.indexOf(ch)
      bits += 5
      if (bits >= 8) {
        bits -= 8
        out.push((buf >> bits) & 255)
        buf &= (1 << bits) - 1
      }
    }
    return Buffer.from(out)
  }
  const totp = (secret, st) => {
    const msg = Buffer.alloc(8)
    msg.writeBigUInt64BE(BigInt(st))
    const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest()
    const off = h[h.length - 1] & 15
    const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
    return String(bin % 1000000).padStart(6, '0')
  }
  const step = () => Math.floor(Date.now() / 1000 / 30)
  const T = (fn, extra = {}) => rpc(db, fn, { p_secret: SEC, p_hwid: HW_ADMIN, ...extra })

  const priv2 = await db.query(`select has_function_privilege('anon', 'public._totp_code(text,bigint)', 'execute') as a,
    has_function_privilege('anon', 'public._adm_verify_2fa(text,text)', 'execute') as b,
    has_function_privilege('anon', 'public._totp_b32(text)', 'execute') as c,
    has_function_privilege('anon', 'public.adm_totp_status(text,text)', 'execute') as d`)
  check('2fa: internal helpers hidden, totp RPC exposed', !priv2.rows[0].a && !priv2.rows[0].b && !priv2.rows[0].c && priv2.rows[0].d, priv2.rows[0])

  const st0 = await T('adm_totp_status')
  check('2fa: initially disabled', st0.ok && st0.data.enabled === false && st0.data.recoveryLeft === 0, st0)
  const setup = await T('adm_totp_setup')
  check('2fa: setup returns base32 secret', setup.ok && /^[A-Z2-7]{32}$/.test(setup.data.secret), setup)
  const secret = setup.data.secret
  const validNow = totp(secret, step())
  const wrong = validNow === '000000' ? '111111' : '000000'
  check('2fa: enable rejects wrong code', !(await T('adm_totp_enable', { p_code: wrong })).ok)
  const en = await T('adm_totp_enable', { p_code: validNow })
  check('2fa: enable returns 8 recovery codes', en.ok && Array.isArray(en.data) && en.data.length === 8 && en.data.every((c) => /^[A-Z2-7]{4}-[A-Z2-7]{4}$/.test(c)), en)

  const need = await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN })
  check('2fa: password only -> TWO_FACTOR_REQUIRED', !need.ok && need.code === 'TWO_FACTOR_REQUIRED', need)
  check('2fa: login wrong code rejected', !(await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN, p_totp: wrong })).ok)
  const codeNext = totp(secret, step() + 1)
  const login2 = await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN, p_totp: codeNext })
  check('2fa: login with TOTP issues session token', login2.ok && /^adm1\./.test(login2.data.token) && login2.data.twoFactorEnabled === true, login2)
  const token = login2.data.token
  const st1 = await rpc(db, 'adm_totp_status', { p_secret: token, p_hwid: HW_ADMIN })
  check('2fa: status enabled + 8 recovery left', st1.ok && st1.data.enabled === true && st1.data.recoveryLeft === 8, st1)
  check('2fa: raw password rejected on admin RPC while enabled', (await rpc(db, 'adm_list', { p_secret: SEC, p_hwid: HW_ADMIN })).code === 'TWO_FACTOR_REQUIRED')
  check('2fa: session token works on admin RPC', (await rpc(db, 'adm_list', { p_secret: token, p_hwid: HW_ADMIN })).ok)
  check('2fa: session token tied to machine', !(await rpc(db, 'adm_list', { p_secret: token, p_hwid: HW_A })).ok)
  check('2fa: TOTP code cannot be replayed', !(await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN, p_totp: codeNext })).ok)
  check('2fa: change secret with token requires old password', !(await rpc(db, 'adm_change_secret', { p_secret: token, p_hwid: HW_ADMIN, p_new: 'AnotherPass@2027', p_old: 'sai' })).ok)

  // Phiên phụ (cấp lại từ token) rồi đăng xuất: token của phiên phụ mất hiệu lực, phiên chính vẫn dùng được
  const login3 = await rpc(db, 'adm_login', { p_secret: token, p_hwid: HW_ADMIN })
  check('2fa: session token can open another session', login3.ok && /^adm1\./.test(login3.data.token) && login3.data.token !== token, login3)
  const outRes = await rpc(db, 'adm_logout', { p_secret: login3.data.token, p_hwid: HW_ADMIN })
  check('2fa: admin logout ok', outRes.ok && outRes.data === true, outRes)
  check('2fa: logged-out token rejected', (await rpc(db, 'adm_list', { p_secret: login3.data.token, p_hwid: HW_ADMIN })).code === 'FORBIDDEN')
  check('2fa: other session still valid after logout', (await rpc(db, 'adm_list', { p_secret: token, p_hwid: HW_ADMIN })).ok)

  const rec1 = en.data[0]
  const loginRec = await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN, p_totp: rec1 })
  check('2fa: recovery code login ok', loginRec.ok, loginRec)
  check('2fa: recovery code single-use', !(await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN, p_totp: rec1 })).ok)
  const st2 = await rpc(db, 'adm_totp_status', { p_secret: token, p_hwid: HW_ADMIN })
  check('2fa: recovery count decremented', st2.ok && st2.data.enabled === true && st2.data.recoveryLeft === 7, st2)

  const mk = await rpc(db, 'adm_login', { p_secret: kl, p_hwid: HW_ADMIN })
  check('2fa: Master Key still works as break-glass (no 2FA)', mk.ok, mk)
  check('2fa: Master Key admin RPC works while 2FA on', (await rpc(db, 'adm_list', { p_secret: kl, p_hwid: HW_ADMIN })).ok)

  const dis = await rpc(db, 'adm_totp_disable', { p_secret: token, p_hwid: HW_ADMIN, p_code: en.data[1] })
  check('2fa: disable with recovery code', dis.ok, dis)
  const st3 = await T('adm_totp_status')
  check('2fa: status disabled after disable', st3.ok && st3.data.enabled === false && st3.data.recoveryLeft === 0, st3)
  check('2fa: password login works again after disable', (await rpc(db, 'adm_login', { p_secret: SEC, p_hwid: HW_ADMIN })).ok)
}

// Chống dò mật khẩu admin
const HW_X = 'DEAD-BEEF-DEAD-BEEF-DEAD-BEEF-DEAD-BEEF'
for (let i = 0; i < 10; i++) await rpc(db, 'adm_login', { p_secret: 'doan' + i, p_hwid: HW_X })
const locked = await rpc(db, 'adm_login', { p_secret: 'MatKhauMoi@2027', p_hwid: HW_X })
check('lockout after 10 wrong attempts', !locked.ok && locked.error.includes('15 phút'), locked)

// ---------- Kho tool tập trung ----------
{
  const SEC = 'MatKhauMoi@2027'
  const T = (fn, extra = {}) => rpc(db, fn, { p_secret: SEC, p_hwid: HW_ADMIN, ...extra })
  const sha = 'a'.repeat(64)
  const bad = await T('adm_tool_upsert', { p_tool: { name: 'X', fileUrl: 'http://x', sha256: sha } })
  check('tool: reject non-https url', !bad.ok, bad)
  const t1 = await T('adm_tool_upsert', { p_tool: { name: 'Tool Free', fileUrl: 'https://e.com/a.exe', fileName: 'a.exe', fileSize: 10, sha256: sha, kind: 'exe' } })
  const t2 = await T('adm_tool_upsert', { p_tool: { name: 'Tool Pro', fileUrl: 'https://e.com/b.zip', fileName: 'b.zip', sha256: 'b'.repeat(64), kind: 'zip', entry: 'b/run.exe', minPlan: 'pro_year' } })
  check('tool: admin add 2', t1.ok && t2.ok && t2.data.length === 2, t2)
  const zipNoEntry = await T('adm_tool_upsert', { p_tool: { name: 'Z', fileUrl: 'https://e.com/z.zip', sha256: sha, kind: 'zip' } })
  check('tool: zip requires entry', !zipNoEntry.ok)
  const pro = t2.data.find((x) => x.name === 'Tool Pro')
  const up = await T('adm_tool_upsert', { p_tool: { ...pro, sha256: 'c'.repeat(64) } })
  check('tool: version bumps when file changes', up.ok && up.data.find((x) => x.id === pro.id).version === 2, up.data)
  check('tool: anon cannot list as admin with wrong secret', !(await rpc(db, 'adm_tools_list', { p_secret: 'sai', p_hwid: HW_ADMIN })).ok)

  // Khách gói thấp: thấy cả 2 nhưng tool Pro bị khóa và không có link tải
  const kk = (await T('adm_generate', { p_plan: 'basic', p_count: 1, p_bound_hwid: '', p_note: 'tool test' })).data[0].key
  const HW_T = 'AAAA-1111-AAAA-1111-AAAA-1111-AAAA-1111'
  const act = await rpc(db, 'lic_activate', { p_key: kk, p_hwid: HW_T })
  const tl = await rpc(db, 'lic_tools_list', { p_key: kk, p_hwid: HW_T, p_token: act.data.token })
  const free = tl.data?.find((x) => x.name === 'Tool Free')
  const locked = tl.data?.find((x) => x.name === 'Tool Pro')
  check('tool: basic user sees free tool with url', tl.ok && free.allowed && free.fileUrl === 'https://e.com/a.exe', tl)
  check('tool: pro tool locked, url hidden', locked && !locked.allowed && locked.fileUrl === null && locked.minPlanName, locked)
  check('tool: wrong token rejected', !(await rpc(db, 'lic_tools_list', { p_key: kk, p_hwid: HW_T, p_token: 'x' })).ok)
  await T('adm_tool_upsert', { p_tool: { ...free, enabled: false } })
  const tl2 = await rpc(db, 'lic_tools_list', { p_key: kk, p_hwid: HW_T, p_token: act.data.token })
  check('tool: disabled tool hidden from users', tl2.ok && !tl2.data.some((x) => x.name === 'Tool Free'), tl2.data)
  const del = await T('adm_tool_delete', { p_id: pro.id })
  check('tool: delete', del.ok && del.data.length === 1, del)
  let direct = null
  await db.exec('set role anon')
  try { await db.query('select * from public.lic_tools') } catch (e) { direct = e.message }
  await db.exec('reset role')
  check('tool: anon cannot read lic_tools directly', /permission denied/.test(direct ?? ''), direct)
}

// ---------- Kho key tool ----------
{
  const SEC = 'MatKhauMoi@2027'
  const T = (fn, extra = {}) => rpc(db, fn, { p_secret: SEC, p_hwid: HW_ADMIN, ...extra })
  const tl = await T('adm_tool_upsert', { p_tool: { name: 'Tool Key', fileUrl: 'https://e.com/k.exe', fileName: 'k.exe', sha256: 'd'.repeat(64), useKeys: true, keyHint: 'Dán vào ô License' } })
  const tool = tl.data.find((x) => x.name === 'Tool Key')
  check('toolkey: tool flags', tool.useKeys === true && tool.keyHint === 'Dán vào ô License' && tool.keysTotal === 0, tool)
  const add = await T('adm_tool_keys_add', { p_tool: tool.id, p_values: 'AAA-111\nBBB-222\n\nAAA-111\n  ', p_note: 'lô 1' })
  check('toolkey: add 2 unique', add.ok && add.data.length === 2, add)
  const gen = (await T('adm_generate', { p_plan: 'basic', p_count: 3, p_bound_hwid: '', p_note: 'khach key' })).data.map((x) => x.key)
  const HWS = ['B1B1-0000-B1B1-0000-B1B1-0000-B1B1-0001', 'B1B1-0000-B1B1-0000-B1B1-0000-B1B1-0002', 'B1B1-0000-B1B1-0000-B1B1-0000-B1B1-0003']
  const sess = []
  for (let i = 0; i < 3; i++) sess.push((await rpc(db, 'lic_activate', { p_key: gen[i], p_hwid: HWS[i] })).data.token)
  const G = (i) => rpc(db, 'lic_tool_key_get', { p_key: gen[i], p_hwid: HWS[i], p_token: sess[i], p_tool: tool.id })
  const g0 = await G(0), g0b = await G(0), g1 = await G(1), g2 = await G(2)
  check('toolkey: customer A gets key, same on repeat', g0.ok && g0.data.value && g0b.data.value === g0.data.value && g0.data.hint === 'Dán vào ô License', [g0, g0b])
  check('toolkey: customer B gets a different key', g1.ok && g1.data.value !== g0.data.value, g1)
  check('toolkey: pool empty -> NO_KEY', !g2.ok && g2.code === 'NO_KEY', g2)
  check('toolkey: wrong token rejected', !(await rpc(db, 'lic_tool_key_get', { p_key: gen[0], p_hwid: HWS[0], p_token: 'x', p_tool: tool.id })).ok)
  const st = (await T('adm_tools_list')).data.find((x) => x.id === tool.id)
  check('toolkey: stats', st.keysTotal === 2 && st.keysFree === 0, st)
  // Khách A bị khóa -> Admin thu hồi -> khách C nhận key
  await T('adm_set_banned', { p_key: gen[0], p_banned: true }).catch(() => null)
  const banned = await T('adm_tool_keys_list', { p_tool: tool.id })
  const rec = banned.data.find((x) => x.assignedKey === gen[0])
  check('toolkey: banned customer key reclaimable', rec && rec.reclaimable === true, banned.data)
  const rc = await T('adm_tool_keys_reclaim', { p_tool: tool.id })
  check('toolkey: reclaim frees key', rc.ok && rc.data.filter((x) => !x.assignedKey).length === 1, rc.data)
  const g2b = await G(2)
  check('toolkey: customer C now gets reclaimed key', g2b.ok && g2b.data.value === g0.data.value, g2b)
  const rel = await T('adm_tool_key_action', { p_id: rc.data.find((x) => x.assignedKey === gen[1]).id, p_action: 'release' })
  check('toolkey: manual release', rel.ok && rel.data.filter((x) => !x.assignedKey).length === 1)
  const del = await T('adm_tool_key_action', { p_id: rel.data[0].id, p_action: 'delete' })
  check('toolkey: delete key', del.ok && del.data.length === 1, del)
  const off = await T('adm_tool_upsert', { p_tool: { ...tool, useKeys: false } })
  const g3 = await G(2)
  check('toolkey: tool without keys returns null', off.ok && g3.ok && g3.data === null, g3)
  let direct = null
  await db.exec('set role anon')
  try { await db.query('select * from public.lic_tool_keys') } catch (e) { direct = e.message }
  await db.exec('reset role')
  check('toolkey: anon cannot read keys table', /permission denied/.test(direct ?? ''), direct)
}

// Tài khoản Google tự động đăng nhập
{
  const SEC = 'MatKhauMoi@2027'
  const A2 = (fn, extra = {}) => rpc(db, fn, { p_secret: SEC, p_hwid: HW_ADMIN, ...extra })
  const gl0 = await A2('adm_google_accounts_list')
  check('google: initially empty list', gl0.ok && Array.isArray(gl0.data) && gl0.data.length === 0, gl0)
  check('google: wrong admin secret cannot set', !(await rpc(db, 'adm_google_accounts_set', { p_secret: 'sai', p_hwid: HW_ADMIN, p_accounts: [] })).ok)
  check('google: non-array rejected', (await A2('adm_google_accounts_set', { p_accounts: { bad: true } })).code === 'BAD_INPUT')
  const set1 = await A2('adm_google_accounts_set', { p_accounts: [
    { id: 'a1', email: 'acc1@gmail.com', password: 'pw1', totpSecret: 'jbsw y3dp ehpk 3pxp', toolUsername: 'congcu1', toolPassword: 'mk-cong-cu', note: 'tk 1', enabled: true, createdAt: 1700000000000 },
    { id: 'a2', email: 'acc2@gmail.com', password: 'pw2', totpSecret: '', note: '', enabled: true, createdAt: 1700000000001 },
    { id: 'a3', email: 'acc3@gmail.com', password: 'pw3', totpSecret: '', note: 'tắt', enabled: false, createdAt: 1700000000002 },
  ] })
  check('google: admin saves accounts, TOTP normalized', set1.ok && set1.data.length === 3 && set1.data[0].totpSecret === 'JBSWY3DPEHPK3PXP' && set1.data[2].enabled === false, set1)
  check('google: tool login fields preserved', set1.ok && set1.data[0].toolUsername === 'congcu1' && set1.data[0].toolPassword === 'mk-cong-cu' && set1.data[1].toolUsername === '' && set1.data[1].toolPassword === '', set1.data && set1.data[0])
  check('google: duplicate email rejected', (await A2('adm_google_accounts_set', { p_accounts: [
    { email: 'dup@gmail.com', password: '1', enabled: true }, { email: 'DUP@gmail.com', password: '2', enabled: true },
  ] })).code === 'BAD_INPUT')
  check('google: invalid email rejected', (await A2('adm_google_accounts_set', { p_accounts: [{ email: 'khong-phai-email', password: '1', enabled: true }] })).code === 'BAD_INPUT')
  check('google: missing password rejected', (await A2('adm_google_accounts_set', { p_accounts: [{ email: 'a@gmail.com', password: '', enabled: true }] })).code === 'BAD_INPUT')
  check('google: bad TOTP rejected', (await A2('adm_google_accounts_set', { p_accounts: [{ email: 'a@gmail.com', password: '1', totpSecret: '123', enabled: true }] })).code === 'BAD_INPUT')
  const gl1 = await A2('adm_google_accounts_list')
  check('google: list returns saved accounts', gl1.ok && gl1.data.length === 3 && gl1.data[0].id === 'a1', gl1)
  const accKeys = (await A2('adm_generate', { p_plan: 'basic', p_count: 1 })).data.map((x) => x.key)
  const HW_G = 'C0C0-0000-C0C0-0000-C0C0-0000-C0C0-0001'
  const act = await rpc(db, 'lic_activate', { p_key: accKeys[0], p_hwid: HW_G })
  check('google: activated customer key', act.ok, act)
  const lg = await rpc(db, 'lic_google_accounts', { p_key: accKeys[0], p_hwid: HW_G, p_token: act.data.token })
  check('google: customer gets only enabled accounts', lg.ok && lg.data.length === 2 && lg.data.every((a) => a.enabled === true && a.password) && !lg.data.some((a) => a.email === 'acc3@gmail.com'), lg)
  check('google: customer gets tool login fields', lg.ok && lg.data.some((a) => a.email === 'acc1@gmail.com' && a.toolUsername === 'congcu1' && a.toolPassword === 'mk-cong-cu'), lg)
  check('google: customer wrong token rejected', (await rpc(db, 'lic_google_accounts', { p_key: accKeys[0], p_hwid: HW_G, p_token: 'x' })).code === 'SESSION_REPLACED')
  check('google: anon cannot call admin list', !(await rpc(db, 'adm_google_accounts_list', { p_secret: 'sai', p_hwid: HW_ADMIN })).ok)
  let gpriv = null
  await db.exec('set role anon')
  try { await db.query("select public._google_accounts_clean('[]'::jsonb)") } catch (e) { gpriv = e.message }
  await db.exec('reset role')
  check('google: internal clean helper hidden', /permission denied/.test(gpriv ?? ''), gpriv)
}

const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed}/${results.length} PASS`)
process.exit(failed ? 1 : 0)
