-- =====================================================================
--  004_admin_2fa.sql  ·  Xác thực 2 lớp (2FA / TOTP) cho tài khoản Admin
-- ---------------------------------------------------------------------
--  Dành cho project Supabase ĐÃ chạy schema.sql (và 002, 003 nếu có).
--  Cách dùng: Supabase Dashboard → SQL Editor → dán TOÀN BỘ file này → Run.
--  Chạy lại nhiều lần vẫn an toàn, không mất dữ liệu.
--
--  Sau khi chạy:
--   * Admin đăng nhập bằng mật khẩu server → nếu bật 2FA sẽ được hỏi mã 6 số.
--   * Bật / tắt 2FA trong app: Admin Dashboard → Tài khoản → Xác thực 2 lớp (2FA).
--   * Hàm adm_* vẫn dùng được bằng Master Key Vĩnh viễn (khóa khôi phục khi mất
--     thiết bị Authenticator).
--   * Phiên Admin dùng token "adm1...." sống 12 giờ, gắn với máy đăng nhập.
-- =====================================================================

-- 1. Cột cấu hình 2FA trong lic_config
alter table public.lic_config add column if not exists totp_secret text;
alter table public.lic_config add column if not exists totp_enabled boolean not null default false;
alter table public.lic_config add column if not exists totp_recovery jsonb not null default '[]'::jsonb;
alter table public.lic_config add column if not exists totp_last_step bigint;
insert into public.lic_config (id) values (1) on conflict (id) do nothing;

-- 2. Bảng phiên Admin (cấp sau khi mật khẩu + 2FA hợp lệ, sống 12 giờ)
create table if not exists public.lic_admin_sessions (
  token      text primary key,
  hwid       text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists lic_admin_sessions_hwid_idx on public.lic_admin_sessions (hwid);
alter table public.lic_admin_sessions  enable row level security;
revoke all on public.lic_admin_sessions from anon, authenticated;

-- 3. Hàm nội bộ: sinh / kiểm tra mã TOTP, mã khôi phục, phiên Admin
-- ------------------------- XÁC THỰC 2 LỚP (TOTP) -----------------------

-- Giải mã khóa bí mật TOTP dạng Base32 (RFC 4648) thành byte
create or replace function public._totp_b32(p_secret text) returns bytea
language plpgsql immutable as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  s text := upper(regexp_replace(coalesce(p_secret, ''), '[^A-Za-z2-7]', '', 'g'));
  out bytea := ''::bytea;
  buf bigint := 0;
  bits int := 0;
  i int;
  v int;
begin
  for i in 1..length(s) loop
    v := position(substr(s, i, 1) in alphabet) - 1;
    if v < 0 then continue; end if;
    buf := (buf << 5) | v;
    bits := bits + 5;
    if bits >= 8 then
      bits := bits - 8;
      out := out || set_byte('\x00'::bytea, 0, ((buf >> bits) & 255)::int);
      buf := buf & ((1::bigint << bits) - 1);
    end if;
  end loop;
  return out;
end $$;

-- Mã TOTP 6 số (HMAC-SHA1, chu kỳ 30 giây) theo RFC 6238
create or replace function public._totp_code(p_secret text, p_counter bigint) returns text
language plpgsql immutable set search_path = public, extensions as $$
declare
  k bytea := public._totp_b32(p_secret);
  msg bytea := '\x0000000000000000'::bytea;
  h bytea;
  off int;
  bin bigint;
  c bigint := p_counter;
  i int;
begin
  if octet_length(k) = 0 then return null; end if;
  for i in 0..7 loop
    msg := set_byte(msg, 7 - i, (c & 255)::int);
    c := c >> 8;
  end loop;
  h := hmac(msg, k, 'sha1');
  off := get_byte(h, 19) & 15;
  bin := ((get_byte(h, off) & 127)::bigint << 24)
       | (get_byte(h, off + 1)::bigint << 16)
       | (get_byte(h, off + 2)::bigint << 8)
       | get_byte(h, off + 3)::bigint;
  return lpad((bin % 1000000)::text, 6, '0');
end $$;

-- Sinh khóa bí mật TOTP mới (32 ký tự Base32 = 160 bit ngẫu nhiên)
create or replace function public._totp_new_secret() returns text
language plpgsql set search_path = public, extensions as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  b bytea := gen_random_bytes(32);
  s text := '';
  i int;
begin
  for i in 0..31 loop
    s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return s;
end $$;

create or replace function public._adm_fail(p_hwid text) returns void
language plpgsql set search_path = public as $$
begin
  insert into public.lic_admin_fail (hwid, fails, last_at) values (p_hwid, 1, now())
  on conflict (hwid) do update
    set fails = case when public.lic_admin_fail.last_at < now() - interval '15 minutes' then 1 else public.lic_admin_fail.fails + 1 end,
        last_at = now();
  perform public._lic_log(null, p_hwid, 'admin_fail', '');
end $$;

-- Kiểm tra mã 2FA (6 số TOTP, lệch tối đa 30 giây) hoặc mã khôi phục (dùng 1 lần)
create or replace function public._adm_verify_2fa(p_code text, p_hwid text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  c public.lic_config;
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  step bigint := floor(extract(epoch from now()) / 30)::bigint;
  i int;
  h text;
  newrec jsonb;
begin
  select * into c from public.lic_config where id = 1;
  if not found or c.totp_secret is null then return false; end if;
  if length(code) = 6 and code ~ '^[0-9]{6}$' then
    -- Chỉ nhận bước thời gian mới hơn lần dùng trước để chống dùng lại mã (replay)
    for i in -1..1 loop
      if step + i > coalesce(c.totp_last_step, -1) and public._totp_code(c.totp_secret, step + i) = code then
        update public.lic_config set totp_last_step = step + i where id = 1;
        return true;
      end if;
    end loop;
    return false;
  end if;
  h := encode(digest(code, 'sha256'), 'hex');
  if coalesce(c.totp_recovery, '[]'::jsonb) ? h then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into newrec
      from jsonb_array_elements_text(c.totp_recovery) x where x <> h;
    update public.lic_config set totp_recovery = newrec, updated_at = now() where id = 1;
    perform public._lic_log(null, upper(coalesce(p_hwid, '')), 'admin_totp_recovery', '');
    return true;
  end if;
  return false;
end $$;

-- Cấp phiên Admin mới (sau khi đã xác thực mật khẩu + 2FA)
create or replace function public._adm_new_session(p_hwid text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t text := 'adm1.' || encode(gen_random_bytes(24), 'hex');
begin
  delete from public.lic_admin_sessions where expires_at <= now();
  insert into public.lic_admin_sessions (token, hwid, expires_at) values (t, p_hwid, now() + interval '12 hours');
  return t;
end $$;

-- Xác thực Admin: phiên Admin (sau 2FA), mật khẩu Admin (bcrypt), hoặc Master Key Vĩnh viễn gắn đúng máy.
-- Khi 2FA đang bật, mật khẩu Admin một mình chưa đủ (trả về TWO_FACTOR_REQUIRED).
-- Master Key Vĩnh viễn là khóa khôi phục tối cao nên không cần 2FA.
create or replace function public._adm_auth(p_secret text, p_hwid text) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  f public.lic_admin_fail;
  h text;
  hw text := upper(coalesce(p_hwid, ''));
  on2fa boolean := false;
  pw_ok boolean := false;
begin
  select * into f from public.lic_admin_fail where hwid = hw;
  if found and f.fails >= 10 and f.last_at > now() - interval '15 minutes' then
    return public._lic_err('FORBIDDEN', 'Sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 15 phút.');
  end if;
  -- Phiên Admin (token 'adm1....') cấp sau khi đăng nhập qua 2FA
  if coalesce(p_secret, '') like 'adm1.%' then
    if exists (select 1 from public.lic_admin_sessions s where s.token = p_secret and s.hwid = hw and s.expires_at > now()) then
      delete from public.lic_admin_fail where hwid = hw;
      return null;
    end if;
    perform public._adm_fail(hw);
    return public._lic_err('FORBIDDEN', 'Phiên đăng nhập Admin đã hết hạn. Vui lòng đăng nhập lại.');
  end if;
  select admin_hash into h from public.lic_config where id = 1;
  pw_ok := h is not null and coalesce(p_secret, '') <> '' and h = crypt(p_secret, h);
  if pw_ok then
    select coalesce(totp_enabled, false) into on2fa from public.lic_config where id = 1;
    if on2fa then
      return public._lic_err('TWO_FACTOR_REQUIRED', 'Tài khoản Admin đang bật xác thực 2 lớp (2FA). Vui lòng nhập mã xác thực.');
    end if;
    delete from public.lic_admin_fail where hwid = hw;
    return null;
  end if;
  -- Master Key Vĩnh viễn gắn đúng máy: dùng như khóa khôi phục, không cần 2FA
  if exists (select 1 from public.lic_keys
             where key = public._lic_norm_key(p_secret)
               and coalesce(current_plan, plan_id) = 'lifetime'
               and not banned and replaced_by is null and hwid = hw) then
    delete from public.lic_admin_fail where hwid = hw;
    return null;
  end if;
  perform public._adm_fail(hw);
  return public._lic_err('FORBIDDEN', 'Sai mật khẩu Admin server.');
end $$;

-- 4. Hàm quản trị: đăng nhập (3 tham số, trả token phiên), đăng xuất
drop function if exists public.adm_login(text, text);
create or replace function public.adm_login(p_secret text, p_hwid text, p_totp text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  hw text := upper(coalesce(p_hwid, ''));
  e jsonb;
  en boolean;
  token text;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then
    if e->>'code' is distinct from 'TWO_FACTOR_REQUIRED' then return e; end if;
    if coalesce(p_totp, '') = '' then
      return public._lic_err('TWO_FACTOR_REQUIRED', 'Nhập mã xác thực 2 lớp (6 số) từ ứng dụng Authenticator.');
    end if;
    if not public._adm_verify_2fa(p_totp, p_hwid) then
      perform public._adm_fail(hw);
      return public._lic_err('FORBIDDEN', 'Mã xác thực 2FA không đúng hoặc đã hết hạn.');
    end if;
  end if;
  delete from public.lic_admin_fail where hwid = hw;
  select coalesce(totp_enabled, false) into en from public.lic_config where id = 1;
  token := public._adm_new_session(hw);
  perform public._lic_log(null, hw, 'admin_login', case when en then '2FA' else '' end);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('token', token, 'twoFactorEnabled', en));
end $$;

-- Đăng xuất Admin: hủy phiên Admin hiện tại (token 'adm1....') trên server
create or replace function public.adm_logout(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare hw text := upper(coalesce(p_hwid, ''));
begin
  if coalesce(p_secret, '') like 'adm1.%' then
    delete from public.lic_admin_sessions where token = p_secret and hwid = hw;
    perform public._lic_log(null, hw, 'admin_logout', '');
  end if;
  return jsonb_build_object('ok', true, 'data', true);
end $$;

-- 5. Đổi mật khẩu Admin (bắt buộc nhập mật khẩu hiện tại khi dùng phiên / Master Key)
drop function if exists public.adm_change_secret(text, text, text);
create or replace function public.adm_change_secret(p_secret text, p_hwid text, p_new text, p_old text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; h text; hw text := upper(coalesce(p_hwid, ''));
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  -- Bắt buộc nhập mật khẩu hiện tại (trừ khi p_secret chính là mật khẩu Admin)
  select admin_hash into h from public.lic_config where id = 1;
  if p_old is not null then
    if h is null or crypt(p_old, h) <> h then
      return public._lic_err('FORBIDDEN', 'Mật khẩu hiện tại không đúng.');
    end if;
  elsif not (h is not null and coalesce(p_secret, '') <> '' and crypt(p_secret, h) = h) then
    return public._lic_err('FORBIDDEN', 'Vui lòng nhập mật khẩu hiện tại để đổi mật khẩu.');
  end if;
  if length(coalesce(p_new, '')) < 10 then return public._lic_err('BAD_INPUT', 'Mật khẩu Admin server tối thiểu 10 ký tự.'); end if;
  update public.lic_config set admin_hash = crypt(p_new, gen_salt('bf', 10)), updated_at = now() where id = 1;
  -- Hủy các phiên Admin khác (giữ phiên đang dùng nếu p_secret là token)
  delete from public.lic_admin_sessions where token <> coalesce(p_secret, '');
  perform public._lic_log(null, hw, 'admin_change_secret', '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

-- 6. Quản lý 2FA
-- --------------------------- XÁC THỰC 2 LỚP (Administration) -----------

create or replace function public.adm_totp_status(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; c public.lic_config;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select * into c from public.lic_config where id = 1;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'enabled', coalesce(c.totp_enabled, false),
    'recoveryLeft', coalesce(jsonb_array_length(c.totp_recovery), 0)));
end $$;

-- Bước 1: tạo khóa bí mật (chưa bật) để Admin quét mã QR bằng ứng dụng Authenticator
create or replace function public.adm_totp_setup(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; en boolean; sec text;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select coalesce(totp_enabled, false) into en from public.lic_config where id = 1;
  if en then return public._lic_err('BAD_INPUT', '2FA đang bật. Hãy tắt 2FA trước khi tạo khóa mới.'); end if;
  sec := public._totp_new_secret();
  update public.lic_config set totp_secret = sec, totp_enabled = false, totp_recovery = '[]'::jsonb, totp_last_step = null, updated_at = now() where id = 1;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('secret', sec));
end $$;

-- Bước 2: xác nhận mã 6 số, bật 2FA và trả về 8 mã khôi phục (chỉ hiện 1 lần)
create or replace function public.adm_totp_enable(p_secret text, p_hwid text, p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  e jsonb;
  c public.lic_config;
  code text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  step bigint := floor(extract(epoch from now()) / 30)::bigint;
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  b bytea;
  codes text[] := '{}';
  hashes jsonb := '[]'::jsonb;
  i int;
  j int;
  s text;
  ok boolean := false;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select * into c from public.lic_config where id = 1;
  if coalesce(c.totp_enabled, false) then return public._lic_err('BAD_INPUT', '2FA đang bật.'); end if;
  if c.totp_secret is null then return public._lic_err('BAD_INPUT', 'Chưa tạo khóa 2FA. Hãy bấm Bật 2FA trước.'); end if;
  if length(code) <> 6 then return public._lic_err('BAD_INPUT', 'Mã xác thực phải gồm 6 chữ số.'); end if;
  for i in -1..1 loop
    if public._totp_code(c.totp_secret, step + i) = code then ok := true; end if;
  end loop;
  if not ok then
    return public._lic_err('BAD_INPUT', 'Mã xác thực không đúng. Kiểm tra lại đồng hồ máy và mã trên ứng dụng Authenticator.');
  end if;
  for j in 1..8 loop
    b := gen_random_bytes(8);
    s := '';
    for i in 0..7 loop
      s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    end loop;
    s := substr(s, 1, 4) || '-' || substr(s, 5, 4);
    codes := array_append(codes, s);
    hashes := hashes || to_jsonb(encode(digest(replace(s, '-', ''), 'sha256'), 'hex'));
  end loop;
  update public.lic_config set totp_enabled = true, totp_recovery = hashes, totp_last_step = null, updated_at = now() where id = 1;
  perform public._lic_log(null, upper(coalesce(p_hwid, '')), 'admin_totp_enable', '');
  return jsonb_build_object('ok', true, 'data', to_jsonb(codes));
end $$;

-- Tắt 2FA: luôn yêu cầu mã 2FA (hoặc mã khôi phục) còn hiệu lực
create or replace function public.adm_totp_disable(p_secret text, p_hwid text, p_code text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; en boolean;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select coalesce(totp_enabled, false) into en from public.lic_config where id = 1;
  if not en then return public._lic_err('BAD_INPUT', '2FA chưa được bật.'); end if;
  if coalesce(p_code, '') = '' then return public._lic_err('BAD_INPUT', 'Nhập mã xác thực 2FA để tắt.'); end if;
  if not public._adm_verify_2fa(p_code, p_hwid) then
    return public._lic_err('FORBIDDEN', 'Mã xác thực 2FA không đúng hoặc đã hết hạn.');
  end if;
  update public.lic_config set totp_enabled = false, totp_secret = null, totp_recovery = '[]'::jsonb, totp_last_step = null, updated_at = now() where id = 1;
  perform public._lic_log(null, upper(coalesce(p_hwid, '')), 'admin_totp_disable', '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

-- 7. Quyền gọi hàm: thu hồi hàm nội bộ, cấp quyền RPC công khai
revoke execute on function
  public._totp_b32(text), public._totp_code(text, bigint), public._totp_new_secret(),
  public._adm_fail(text), public._adm_verify_2fa(text, text), public._adm_new_session(text),
  public._adm_auth(text, text)
from public, anon, authenticated;

grant execute on function
  public.adm_login(text, text, text),
  public.adm_logout(text, text),
  public.adm_change_secret(text, text, text, text),
  public.adm_totp_status(text, text),
  public.adm_totp_setup(text, text),
  public.adm_totp_enable(text, text, text),
  public.adm_totp_disable(text, text, text)
to anon, authenticated;
