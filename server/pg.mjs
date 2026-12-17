// Khởi tạo PostgreSQL nhúng (PGlite) giả lập môi trường Supabase để chạy thử / test
import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'

const here = path.dirname(fileURLToPath(import.meta.url))
export const SCHEMA = fs.readFileSync(path.join(here, 'supabase', 'schema.sql'), 'utf8')

export async function openDb(dataDir) {
  const db = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { pgcrypto } })
  // Supabase có sẵn 2 role này; PGlite thì phải tạo
  await db.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    end $$;`)
  await db.exec(SCHEMA)
  return db
}

const castOf = (v) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'object'
      ? '::jsonb'
      : typeof v === 'number'
        ? '::int'
        : typeof v === 'boolean'
          ? '::boolean'
          : '::text'

/** Gọi hàm RPC giống PostgREST: tham số đặt tên, chỉ cho phép hàm lic_* / adm_* công khai */
export async function rpc(db, fn, args = {}) {
  if (!/^(lic|adm)_[a-z_]+$/.test(fn) || fn === 'lic_setup_admin') throw new Error(`Không có hàm ${fn}`)
  const names = Object.keys(args)
  if (!names.every((n) => /^p_[a-z_]+$/.test(n))) throw new Error('Tham số không hợp lệ')
  const params = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : (args[n] ?? null)))
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}${castOf(args[n])}`).join(', ')}) as r`
  const res = await db.query(sql, params)
  return res.rows[0].r
}
