-- =====================================================================
--  MR.THIÊN - STUDIO ĐA NGÀNH AI  ·  LICENSE SERVER (Supabase / PostgreSQL)
-- ---------------------------------------------------------------------
--  Cách dùng: Supabase Dashboard → SQL Editor → dán TOÀN BỘ file này → Run.
--  Sau đó chạy riêng 1 lệnh đặt mật khẩu Admin (xem cuối file).
--  Chạy lại file nhiều lần vẫn an toàn (không mất dữ liệu).
--
--  Bảo mật:
--   * Mọi bảng bật RLS và không có policy → khóa anon/publishable KHÔNG đọc/ghi
--     trực tiếp được bảng nào.
--   * App chỉ gọi các hàm RPC dưới đây (SECURITY DEFINER), mọi kiểm tra
--     (HWID, hạn dùng, lượt dùng, phiên đăng nhập) đều chạy trên server.
--   * Hàm quản trị (adm_*) yêu cầu phiên Admin (sau mật khẩu + 2FA), mật khẩu
--     Admin (bcrypt) hoặc Master Key Vĩnh viễn đã gắn đúng máy; sai 10 lần / 15 phút
--     sẽ bị khóa tạm. Xác thực 2 lớp (TOTP) bật/tắt trong Admin → Tài khoản.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ------------------------------ BẢNG ---------------------------------

create table if not exists public.lic_plans (
  id             text primary key,
  name           text not null,
  duration_days  int,                 -- null = vĩnh viễn
  duration_label text not null,
  price          int  not null default 0,
  daily_limit    int,                 -- null = không giới hạn
  audience       text not null default '',
  sort           int  not null default 0
);

insert into public.lic_plans (id, name, duration_days, duration_label, price, daily_limit, audience, sort) values
  ('trial',    'Gói Trải Nghiệm', 7,    '7 ngày',    20000,  15,   'Người dùng mới',      0),
  ('basic',    'Gói Cơ Bản',      30,   '1 tháng',   79000,  50,   'Cá nhân',             1),
  ('standard', 'Gói Tiêu Chuẩn',  90,   '3 tháng',   199000, 100,  'Chuyên nghiệp',       2),
  ('advanced', 'Gói Nâng Cao',    180,  '6 tháng',   369000, 200,  'Studio nhỏ',          3),
  ('pro_year', 'Gói Pro Năm',     365,  '1 năm',     650000, null, 'Doanh nghiệp / Pro',  4),
  ('lifetime', 'Gói Vĩnh Viễn',   null, 'Vĩnh viễn', 0,      null, 'Chỉ dành cho Admin',  5)
on conflict (id) do nothing;

create table if not exists public.lic_config (
  id                   int primary key default 1 check (id = 1),
  admin_hash           text,
  zalo_phone           text    not null default '0941615312',
  payment              jsonb   not null default '{"bankName":"Chưa cập nhật","accountNumber":"Liên hệ Admin qua Zalo","accountName":"Chưa cập nhật","transferNote":"MRTHIEN <Tên gói> <SĐT của bạn>"}',
  allow_user_add_tools boolean not null default true,
  chrome_consumes_use  boolean not null default false,
  default_flow_url     text    not null default 'https://labs.google/fx/tools/flow',
  totp_secret          text,                                     -- khóa bí mật TOTP (Base32) của Admin
  totp_enabled         boolean not null default false,           -- đã bật xác thực 2 lớp (2FA)
  totp_recovery        jsonb   not null default '[]'::jsonb,     -- mã khôi phục đã băm (SHA-256)
  totp_last_step       bigint,                                   -- bước thời gian TOTP đã dùng gần nhất (chống dùng lại mã)
  google_accounts      jsonb   not null default '[]'::jsonb,     -- tài khoản Google tự động đăng nhập Flow (Admin quản lý)
  updated_at           timestamptz not null default now()
);
-- Nâng cấp project đã chạy schema cũ
alter table public.lic_config add column if not exists totp_secret text;
alter table public.lic_config add column if not exists totp_enabled boolean not null default false;
alter table public.lic_config add column if not exists totp_recovery jsonb not null default '[]'::jsonb;
alter table public.lic_config add column if not exists totp_last_step bigint;
alter table public.lic_config add column if not exists google_accounts jsonb not null default '[]'::jsonb;
insert into public.lic_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.lic_keys (
  key          text primary key,
  plan_id      text not null references public.lic_plans(id),
  current_plan text references public.lic_plans(id),  -- gói hiệu lực sau khi cộng dồn
  bound_hwid   text,                                   -- HWID gắn sẵn khi tạo mã
  hwid         text,                                   -- HWID kích hoạt
  token        text,                                   -- phiên đăng nhập hiện tại (1 máy / 1 phiên)
  banned       boolean not null default false,
  replaced_by  text,                                   -- mã đã được gộp vào mã mới (gia hạn)
  note         text not null default '',
  extra_days   int  not null default 0,
  total_days   int,
  created_at   timestamptz not null default now(),
  activated_at timestamptz,
  expires_at   timestamptz,
  last_seen_at timestamptz
);
create index if not exists lic_keys_created_idx on public.lic_keys (created_at desc);

create table if not exists public.lic_usage (
  key   text not null references public.lic_keys(key) on delete cascade,
  day   date not null,
  count int  not null default 0,
  primary key (key, day)
);

create table if not exists public.lic_logs (
  id     bigserial primary key,
  at     timestamptz not null default now(),
  key    text,
  hwid   text,
  action text not null,
  detail text not null default ''
);
create index if not exists lic_logs_at_idx on public.lic_logs (at desc);

create table if not exists public.lic_admin_fail (
  hwid    text primary key,
  fails   int not null default 0,
  last_at timestamptz not null default now()
);

-- Phiên đăng nhập Admin (cấp sau khi mật khẩu + 2FA hợp lệ; sống 12 giờ)
create table if not exists public.lic_admin_sessions (
  token      text primary key,
  hwid       text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists lic_admin_sessions_hwid_idx on public.lic_admin_sessions (hwid);

alter table public.lic_plans           enable row level security;
alter table public.lic_config          enable row level security;
alter table public.lic_keys            enable row level security;
alter table public.lic_usage           enable row level security;
alter table public.lic_logs            enable row level security;
alter table public.lic_admin_fail      enable row level security;
alter table public.lic_admin_sessions  enable row level security;
revoke all on public.lic_plans, public.lic_config, public.lic_keys, public.lic_usage,
              public.lic_logs, public.lic_admin_fail, public.lic_admin_sessions from anon, authenticated;

-- --------------------------- HÀM NỘI BỘ ------------------------------

create or replace function public._lic_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Ho_Chi_Minh')::date $$;

create or replace function public._lic_ms(ts timestamptz) returns bigint
language sql immutable as $$ select case when ts is null then null else (extract(epoch from ts) * 1000)::bigint end $$;

create or replace function public._lic_err(p_code text, p_msg text) returns jsonb
language sql immutable as $$ select jsonb_build_object('ok', false, 'code', p_code, 'error', p_msg) $$;

create or replace function public._lic_log(p_key text, p_hwid text, p_action text, p_detail text default '') returns void
language sql as $$ insert into public.lic_logs (key, hwid, action, detail) values (p_key, p_hwid, p_action, coalesce(p_detail, '')) $$;

create or replace function public._lic_new_key() returns text
language plpgsql set search_path = public, extensions as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  b bytea;
  s text;
  i int;
begin
  loop
    b := gen_random_bytes(12);
    s := '';
    for i in 0..11 loop
      s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    end loop;
    s := 'MRTHIEN-' || substr(s, 1, 4) || '-' || substr(s, 5, 4) || '-' || substr(s, 9, 4);
    exit when not exists (select 1 from public.lic_keys where key = s);
  end loop;
  return s;
end $$;

create or replace function public._lic_norm_key(p text) returns text
language plpgsql immutable as $$
declare s text;
begin
  s := upper(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g'));
  if left(s, 7) = 'MRTHIEN' then s := substr(s, 8); end if;
  s := translate(s, 'ILOU', '110V');
  if length(s) <> 12 then return null; end if;
  return 'MRTHIEN-' || substr(s, 1, 4) || '-' || substr(s, 5, 4) || '-' || substr(s, 9, 4);
end $$;

create or replace function public._lic_used_today(p_key text) returns int
language sql stable as $$
  select coalesce((select count from public.lic_usage where key = p_key and day = public._lic_today()), 0)
$$;

-- Thông tin license trả cho app khách
create or replace function public._lic_info(k public.lic_keys) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'key',         k.key,
    'planId',      coalesce(k.current_plan, k.plan_id),
    'planName',    p.name,
    'role',        case when coalesce(k.current_plan, k.plan_id) = 'lifetime' then 'admin' else 'user' end,
    'activatedAt', public._lic_ms(k.activated_at),
    'expiresAt',   public._lic_ms(k.expires_at),
    'totalDays',   k.total_days,
    'dailyLimit',  case when coalesce(k.current_plan, k.plan_id) = 'lifetime' then null else p.daily_limit end,
    'usedToday',   public._lic_used_today(k.key),
    'serverTime',  public._lic_ms(now())
  )
  from public.lic_plans p where p.id = coalesce(k.current_plan, k.plan_id)
$$;

-- Bản ghi đầy đủ cho Admin
create or replace function public._lic_admin_row(k public.lic_keys) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'key',          k.key,
    'planId',       k.plan_id,
    'effectivePlan', coalesce(k.current_plan, k.plan_id),
    'createdAt',    public._lic_ms(k.created_at),
    'boundHwid',    k.bound_hwid,
    'note',         k.note,
    'status',       case
                      when k.banned then 'banned'
                      when k.replaced_by is not null then 'replaced'
                      when k.activated_at is null then 'unused'
                      when k.expires_at is not null and k.expires_at < now() then 'expired'
                      else 'active' end,
    'hwid',         k.hwid,
    'activatedAt',  public._lic_ms(k.activated_at),
    'expiresAt',    public._lic_ms(k.expires_at),
    'extraDays',    k.extra_days,
    'lastSeenAt',   public._lic_ms(k.last_seen_at),
    'usedToday',    public._lic_used_today(k.key),
    'replacedBy',   k.replaced_by,
    'online',       k.token is not null and k.last_seen_at > now() - interval '15 minutes'
  )
$$;

-- Kiểm tra phiên của app khách. Trả về null nếu hợp lệ, ngược lại là lỗi.
create or replace function public._lic_auth(p_key text, p_hwid text, p_token text) returns jsonb
language plpgsql stable as $$
declare k public.lic_keys;
begin
  select * into k from public.lic_keys where key = p_key;
  if not found then return public._lic_err('INVALID_KEY', 'Mã kích hoạt không tồn tại hoặc đã bị xóa.'); end if;
  if k.banned then return public._lic_err('BANNED', 'Mã kích hoạt của bạn đã bị khóa. Vui lòng liên hệ Admin.'); end if;
  if k.replaced_by is not null then return public._lic_err('SESSION_REPLACED', 'Mã này đã được gộp vào mã gia hạn mới. Vui lòng đăng nhập bằng mã mới.'); end if;
  if k.hwid is not null and k.hwid <> p_hwid then return public._lic_err('HWID_MISMATCH', 'CẢNH BÁO BẢO MẬT: Mã kích hoạt này đã được liên kết với một thiết bị khác!'); end if;
  if k.token is null or k.token <> coalesce(p_token, '') then
    return public._lic_err('SESSION_REPLACED', 'Phiên đăng nhập đã hết hiệu lực (mã vừa được đăng nhập lại hoặc Admin đã reset). Vui lòng nhập lại mã.');
  end if;
  return null;
end $$;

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

-- --------------------------- HÀM CHO APP KHÁCH ------------------------

-- Cấu hình công khai: bảng giá, Zalo, thanh toán, quyền
create or replace function public.lic_public_config() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'plans', (select jsonb_agg(jsonb_build_object(
                  'id', id, 'name', name, 'durationDays', duration_days, 'durationLabel', duration_label,
                  'price', price, 'dailyLimit', daily_limit, 'audience', audience) order by sort)
                from public.lic_plans),
      'zaloPhone', c.zalo_phone,
      'payment', c.payment,
      'allowUserAddTools', c.allow_user_add_tools,
      'chromeConsumesUse', c.chrome_consumes_use,
      'defaultFlowUrl', c.default_flow_url,
      'serverTime', public._lic_ms(now())
    ))
  from public.lic_config c where c.id = 1
$$;

-- Danh sách tài khoản Google tự động đăng nhập dành cho app khách đã kích hoạt hợp lệ
-- (chỉ trả các tài khoản đang bật và có mật khẩu; cần đúng mã + HWID + token phiên)
create or replace function public.lic_google_accounts(p_key text, p_hwid text, p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  e jsonb;
  k public.lic_keys;
  acc jsonb;
begin
  e := public._lic_auth(v_key, v_hwid, p_token);
  if e is not null then return e; end if;
  select * into k from public.lic_keys where key = v_key;
  if k.expires_at is not null and k.expires_at <= now() then
    return public._lic_err('EXPIRED', 'Mã kích hoạt đã hết hạn.');
  end if;
  select coalesce(google_accounts, '[]'::jsonb) into acc from public.lic_config where id = 1;
  return jsonb_build_object('ok', true, 'data', coalesce((
    select jsonb_agg(a order by a->>'email')
      from jsonb_array_elements(public._google_accounts_clean(acc)) a
     where coalesce(a->>'enabled', 'true') = 'true'
       and coalesce(a->>'password', '') <> ''
  ), '[]'::jsonb));
end $$;

-- Kích hoạt / đăng nhập lại / gia hạn cộng dồn
create or replace function public.lic_activate(p_key text, p_hwid text, p_current_key text default null, p_current_token text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  k public.lic_keys;
  cur public.lic_keys;
  has_cur boolean := false;
  cur_active boolean := false;
  pl public.lic_plans;
  v_exp timestamptz;
  v_total int;
  v_plan text;
  v_token text := encode(gen_random_bytes(24), 'hex');
begin
  if length(v_hwid) < 16 then return public._lic_err('BAD_INPUT', 'Thiếu mã máy (HWID).'); end if;
  if v_key is null then return public._lic_err('INVALID_KEY', 'Mã kích hoạt không đúng định dạng MRTHIEN-XXXX-XXXX-XXXX.'); end if;

  select * into k from public.lic_keys where key = v_key for update;
  if not found then
    perform public._lic_log(v_key, v_hwid, 'activate_fail', 'not_found');
    return public._lic_err('INVALID_KEY', 'Mã kích hoạt không hợp lệ.');
  end if;
  if k.banned then return public._lic_err('BANNED', 'Mã kích hoạt này đã bị khóa. Vui lòng liên hệ Admin.'); end if;
  if k.replaced_by is not null then return public._lic_err('KEY_USED', 'Mã này đã được dùng để gia hạn trước đó.'); end if;
  if (k.bound_hwid is not null and k.bound_hwid <> v_hwid) or (k.hwid is not null and k.hwid <> v_hwid) then
    perform public._lic_log(v_key, v_hwid, 'hwid_mismatch', coalesce(k.hwid, k.bound_hwid));
    return public._lic_err('HWID_MISMATCH', 'CẢNH BÁO BẢO MẬT: Mã kích hoạt này đã được liên kết với một thiết bị khác!');
  end if;

  -- Mã đã kích hoạt: đăng nhập lại trên đúng máy (cấp phiên mới, phiên cũ bị đăng xuất)
  if k.activated_at is not null then
    if upper(coalesce(p_current_key, '')) = k.key and k.token is not null and k.token = p_current_token then
      return public._lic_err('KEY_USED', 'Mã này đang được sử dụng cho gói hiện tại. Vui lòng nhập mã gia hạn mới.');
    end if;
    update public.lic_keys set hwid = v_hwid, token = v_token, last_seen_at = now() where key = k.key returning * into k;
    perform public._lic_log(k.key, v_hwid, 'login', '');
    return jsonb_build_object('ok', true, 'data', public._lic_info(k) || jsonb_build_object('token', v_token));
  end if;

  -- Mã mới: cộng dồn với license hiện tại (nếu phiên hiện tại hợp lệ)
  if p_current_key is not null and p_current_token is not null then
    select * into cur from public.lic_keys where key = public._lic_norm_key(p_current_key) for update;
    has_cur := coalesce(found and cur.token = p_current_token and cur.hwid = v_hwid and not cur.banned and cur.replaced_by is null, false);
  end if;
  cur_active := has_cur and (cur.expires_at is null or cur.expires_at > now());

  select * into pl from public.lic_plans where id = k.plan_id;
  if pl.duration_days is null or (cur_active and cur.expires_at is null) then
    v_exp := null;
    v_total := null;
  else
    v_exp := (case when cur_active then cur.expires_at else now() end)
             + make_interval(days => pl.duration_days + k.extra_days);
    v_total := ceil(extract(epoch from (v_exp - now())) / 86400)::int;
  end if;

  v_plan := k.plan_id;
  if cur_active and (select sort from public.lic_plans where id = coalesce(cur.current_plan, cur.plan_id)) > pl.sort then
    v_plan := coalesce(cur.current_plan, cur.plan_id);
  end if;

  update public.lic_keys
     set hwid = v_hwid, token = v_token, activated_at = now(), expires_at = v_exp,
         total_days = v_total, current_plan = v_plan, last_seen_at = now()
   where key = k.key returning * into k;

  if has_cur then
    update public.lic_keys set replaced_by = k.key, token = null where key = cur.key;
    insert into public.lic_usage (key, day, count)
      select k.key, day, count from public.lic_usage where key = cur.key and day = public._lic_today()
    on conflict (key, day) do update set count = public.lic_usage.count + excluded.count;
    perform public._lic_log(k.key, v_hwid, 'renew', 'gộp từ ' || cur.key);
  else
    perform public._lic_log(k.key, v_hwid, 'activate', pl.name);
  end if;

  return jsonb_build_object('ok', true, 'data', public._lic_info(k) || jsonb_build_object('token', v_token));
end $$;

-- Đồng bộ trạng thái định kỳ (kèm số lượt đã dùng khi mất mạng)
create or replace function public.lic_validate(p_key text, p_hwid text, p_token text, p_pending int default 0)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  e jsonb;
  k public.lic_keys;
begin
  e := public._lic_auth(v_key, v_hwid, p_token);
  if e is not null then return e; end if;
  if coalesce(p_pending, 0) > 0 then
    insert into public.lic_usage (key, day, count) values (v_key, public._lic_today(), least(p_pending, 1000))
    on conflict (key, day) do update set count = public.lic_usage.count + excluded.count;
    perform public._lic_log(v_key, v_hwid, 'use_offline', p_pending::text || ' lượt');
  end if;
  update public.lic_keys set last_seen_at = now() where key = v_key returning * into k;
  return jsonb_build_object('ok', true, 'data', public._lic_info(k));
end $$;

-- Trừ 1 lượt dùng (kiểm tra hạn + giới hạn trên server)
create or replace function public.lic_consume(p_key text, p_hwid text, p_token text, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  e jsonb;
  k public.lic_keys;
  lim int;
  used int;
begin
  e := public._lic_auth(v_key, v_hwid, p_token);
  if e is not null then return e; end if;
  select * into k from public.lic_keys where key = v_key for update;
  if k.expires_at is not null and k.expires_at < now() then
    return public._lic_err('EXPIRED', 'Gói cước đã hết hạn. Vui lòng gia hạn để tiếp tục sử dụng.');
  end if;
  select case when coalesce(k.current_plan, k.plan_id) = 'lifetime' then null else daily_limit end into lim
    from public.lic_plans where id = coalesce(k.current_plan, k.plan_id);
  used := public._lic_used_today(v_key);
  if lim is not null and used >= lim then
    return public._lic_err('LIMIT_REACHED', 'Bạn đã dùng hết ' || lim || ' lượt hôm nay. Lượt dùng sẽ được làm mới lúc 00:00.');
  end if;
  insert into public.lic_usage (key, day, count) values (v_key, public._lic_today(), 1)
  on conflict (key, day) do update set count = public.lic_usage.count + 1;
  update public.lic_keys set last_seen_at = now() where key = v_key returning * into k;
  perform public._lic_log(v_key, v_hwid, 'use', left(coalesce(p_reason, ''), 200));
  return jsonb_build_object('ok', true, 'data', public._lic_info(k));
end $$;

-- Đăng xuất: hủy phiên trên server
create or replace function public.lic_logout(p_key text, p_hwid text, p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_key text := public._lic_norm_key(p_key);
begin
  if public._lic_auth(v_key, upper(trim(coalesce(p_hwid, ''))), p_token) is null then
    update public.lic_keys set token = null where key = v_key;
    perform public._lic_log(v_key, upper(p_hwid), 'logout', '');
  end if;
  return jsonb_build_object('ok', true, 'data', true);
end $$;

-- --------------------------- HÀM QUẢN TRỊ ------------------------------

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

create or replace function public.adm_generate(p_secret text, p_hwid text, p_plan text, p_count int, p_bound_hwid text default '', p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  e jsonb;
  n int := least(500, greatest(1, coalesce(p_count, 1)));
  bh text := nullif(upper(regexp_replace(coalesce(p_bound_hwid, ''), '[^0-9A-Fa-f]', '', 'g')), '');
  out jsonb := '[]'::jsonb;
  k public.lic_keys;
  i int;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  if not exists (select 1 from public.lic_plans where id = p_plan) then return public._lic_err('BAD_INPUT', 'Gói cước không hợp lệ.'); end if;
  if bh is not null then
    if length(bh) <> 32 then return public._lic_err('BAD_INPUT', 'HWID khách hàng phải gồm 32 ký tự (XXXX-XXXX-...).'); end if;
    bh := substr(bh,1,4)||'-'||substr(bh,5,4)||'-'||substr(bh,9,4)||'-'||substr(bh,13,4)||'-'||substr(bh,17,4)||'-'||substr(bh,21,4)||'-'||substr(bh,25,4)||'-'||substr(bh,29,4);
  end if;
  for i in 1..n loop
    insert into public.lic_keys (key, plan_id, bound_hwid, note)
    values (public._lic_new_key(), p_plan, bh, left(coalesce(p_note, ''), 200))
    returning * into k;
    out := out || jsonb_build_array(public._lic_admin_row(k));
  end loop;
  perform public._lic_log(null, upper(p_hwid), 'admin_generate', n || ' mã ' || p_plan);
  return jsonb_build_object('ok', true, 'data', out);
end $$;

create or replace function public.adm_list(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  return jsonb_build_object('ok', true, 'data',
    coalesce((select jsonb_agg(public._lic_admin_row(k) order by k.created_at desc)
              from (select * from public.lic_keys order by created_at desc limit 5000) k), '[]'::jsonb));
end $$;

create or replace function public.adm_extend(p_secret text, p_hwid text, p_key text, p_days int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  if coalesce(p_days, 0) = 0 then return public._lic_err('BAD_INPUT', 'Số ngày gia hạn không hợp lệ.'); end if;
  update public.lic_keys
     set extra_days = extra_days + p_days,
         expires_at = case when expires_at is null then null else expires_at + make_interval(days => p_days) end,
         total_days = case when expires_at is null then total_days
                      else greatest(coalesce(total_days, 0), ceil(extract(epoch from (expires_at + make_interval(days => p_days) - now())) / 86400)::int) end
   where key = public._lic_norm_key(p_key);
  if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy mã.'); end if;
  perform public._lic_log(public._lic_norm_key(p_key), upper(p_hwid), 'admin_extend', p_days || ' ngày');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

create or replace function public.adm_set_banned(p_secret text, p_hwid text, p_key text, p_banned boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  update public.lic_keys set banned = coalesce(p_banned, true),
         token = case when coalesce(p_banned, true) then null else token end
   where key = public._lic_norm_key(p_key);
  if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy mã.'); end if;
  perform public._lic_log(public._lic_norm_key(p_key), upper(p_hwid), case when p_banned then 'admin_ban' else 'admin_unban' end, '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

create or replace function public.adm_reset_hwid(p_secret text, p_hwid text, p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  update public.lic_keys set hwid = null, bound_hwid = null, token = null where key = public._lic_norm_key(p_key);
  if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy mã.'); end if;
  perform public._lic_log(public._lic_norm_key(p_key), upper(p_hwid), 'admin_reset_hwid', '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

create or replace function public.adm_reset_usage(p_secret text, p_hwid text, p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  delete from public.lic_usage where key = public._lic_norm_key(p_key) and day = public._lic_today();
  perform public._lic_log(public._lic_norm_key(p_key), upper(p_hwid), 'admin_reset_usage', '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

create or replace function public.adm_delete(p_secret text, p_hwid text, p_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  delete from public.lic_keys where key = public._lic_norm_key(p_key);
  perform public._lic_log(public._lic_norm_key(p_key), upper(p_hwid), 'admin_delete', '');
  return jsonb_build_object('ok', true, 'data', true);
end $$;

create or replace function public.adm_update_plans(p_secret text, p_hwid text, p_plans jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; p jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  for p in select * from jsonb_array_elements(coalesce(p_plans, '[]'::jsonb)) loop
    update public.lic_plans set
      name        = coalesce(nullif(trim(p->>'name'), ''), name),
      price       = greatest(0, coalesce((p->>'price')::numeric, price)::int),
      daily_limit = case when p ? 'dailyLimit' and jsonb_typeof(p->'dailyLimit') = 'null' then null
                         when p ? 'dailyLimit' then greatest(1, (p->>'dailyLimit')::numeric::int)
                         else daily_limit end,
      audience    = coalesce(p->>'audience', audience)
    where id = p->>'id';
  end loop;
  perform public._lic_log(null, upper(p_hwid), 'admin_plans', '');
  return public.lic_public_config();
end $$;

create or replace function public.adm_update_config(p_secret text, p_hwid text, p_cfg jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  update public.lic_config set
    zalo_phone           = coalesce(nullif(regexp_replace(coalesce(p_cfg->>'zaloPhone', ''), '[^0-9]', '', 'g'), ''), zalo_phone),
    payment              = case when p_cfg ? 'payment' then payment || (p_cfg->'payment') else payment end,
    allow_user_add_tools = coalesce((p_cfg->>'allowUserAddTools')::boolean, allow_user_add_tools),
    chrome_consumes_use  = coalesce((p_cfg->>'chromeConsumesUse')::boolean, chrome_consumes_use),
    default_flow_url     = case when coalesce(p_cfg->>'defaultFlowUrl', '') ~ '^https?://' then p_cfg->>'defaultFlowUrl' else default_flow_url end,
    updated_at           = now()
  where id = 1;
  perform public._lic_log(null, upper(p_hwid), 'admin_config', '');
  return public.lic_public_config();
end $$;

-- Làm sạch danh sách tài khoản Google (camelCase, giới hạn 500, bỏ bản ghi thiếu email)
create or replace function public._google_accounts_clean(p_accounts jsonb) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  out jsonb := '[]'::jsonb;
  a jsonb;
  id text;
  em text;
  pw text;
  totp text;
  tool_un text;
  tool_pw text;
  note text;
  en boolean;
  created bigint;
  seen text[] := '{}';
  n int := 0;
begin
  if p_accounts is null or jsonb_typeof(p_accounts) <> 'array' then return out; end if;
  for a in select * from jsonb_array_elements(p_accounts) loop
    exit when n >= 500;
    if jsonb_typeof(a) <> 'object' then continue; end if;
    em := left(trim(coalesce(a->>'email', '')), 200);
    if em = '' then continue; end if;
    id := left(trim(coalesce(a->>'id', '')), 80);
    if id = '' or id = any(seen) then id := gen_random_uuid()::text; end if;
    seen := array_append(seen, id);
    pw := left(coalesce(a->>'password', ''), 256);
    totp := left(upper(regexp_replace(coalesce(a->>'totpSecret', ''), '[^A-Za-z2-7]', '', 'g')), 64);
    tool_un := left(trim(coalesce(a->>'toolUsername', '')), 200);
    tool_pw := left(coalesce(a->>'toolPassword', ''), 256);
    note := left(coalesce(a->>'note', ''), 200);
    en := case when jsonb_typeof(a->'enabled') = 'boolean' then (a->>'enabled')::boolean else true end;
    created := case when jsonb_typeof(a->'createdAt') = 'number' then (a->>'createdAt')::bigint
                    else (extract(epoch from now()) * 1000)::bigint end;
    out := out || jsonb_build_array(jsonb_build_object(
      'id', id, 'email', em, 'password', pw, 'totpSecret', totp,
      'toolUsername', tool_un, 'toolPassword', tool_pw,
      'note', note, 'enabled', en, 'createdAt', created));
    n := n + 1;
  end loop;
  return out;
end $$;

-- Admin: xem danh sách tài khoản Google tự động đăng nhập
create or replace function public.adm_google_accounts_list(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; acc jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select coalesce(google_accounts, '[]'::jsonb) into acc from public.lic_config where id = 1;
  return jsonb_build_object('ok', true, 'data', public._google_accounts_clean(acc));
end $$;

-- Admin: lưu toàn bộ danh sách tài khoản Google tự động đăng nhập (có kiểm tra dữ liệu)
create or replace function public.adm_google_accounts_set(p_secret text, p_hwid text, p_accounts jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  e jsonb;
  clean jsonb;
  a jsonb;
  em text;
  seen text[] := '{}';
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  if p_accounts is null or jsonb_typeof(p_accounts) <> 'array' then
    return public._lic_err('BAD_INPUT', 'Danh sách tài khoản Google không hợp lệ.');
  end if;
  if jsonb_array_length(p_accounts) > 500 then
    return public._lic_err('BAD_INPUT', 'Tối đa 500 tài khoản Google.');
  end if;
  clean := public._google_accounts_clean(p_accounts);
  for a in select * from jsonb_array_elements(clean) loop
    em := lower(a->>'email');
    if em !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      return public._lic_err('BAD_INPUT', 'Email Google không hợp lệ: ' || (a->>'email'));
    end if;
    if em = any(seen) then
      return public._lic_err('BAD_INPUT', 'Email Google bị trùng: ' || (a->>'email'));
    end if;
    seen := array_append(seen, em);
    if coalesce(a->>'password', '') = '' then
      return public._lic_err('BAD_INPUT', 'Tài khoản ' || (a->>'email') || ' chưa có mật khẩu.');
    end if;
    if coalesce(a->>'totpSecret', '') <> '' and (a->>'totpSecret') !~ '^[A-Z2-7]{16,64}$' then
      return public._lic_err('BAD_INPUT', 'Khóa TOTP của ' || (a->>'email') || ' không hợp lệ (chuỗi Base32, tối thiểu 16 ký tự).');
    end if;
  end loop;
  update public.lic_config set google_accounts = clean, updated_at = now() where id = 1;
  perform public._lic_log(null, upper(coalesce(p_hwid, '')), 'admin_google_accounts', jsonb_array_length(clean)::text);
  return jsonb_build_object('ok', true, 'data', clean);
end $$;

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

create or replace function public.adm_logs(p_secret text, p_hwid text, p_limit int default 300)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  return jsonb_build_object('ok', true, 'data', coalesce((
    select jsonb_agg(jsonb_build_object('ts', public._lic_ms(l.at), 'key', l.key, 'hwid', l.hwid, 'action', l.action, 'detail', l.detail) order by l.at desc)
    from (select * from public.lic_logs order by at desc limit least(1000, greatest(1, coalesce(p_limit, 300)))) l), '[]'::jsonb));
end $$;

-- Đặt mật khẩu Admin LẦN ĐẦU (chỉ chạy được trong SQL Editor, app không gọi được)
create or replace function public.lic_setup_admin(p_new text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_new is null or length(p_new) < 10 or p_new = 'THAY_MAT_KHAU_ADMIN_O_DAY' then
    raise exception 'Hãy đặt mật khẩu Admin riêng của bạn (tối thiểu 10 ký tự).';
  end if;
  update public.lic_config set admin_hash = crypt(p_new, gen_salt('bf', 10)), updated_at = now() where id = 1;
  return 'Đã đặt mật khẩu Admin server.';
end $$;

-- ------------------------------ QUYỀN ---------------------------------
-- Supabase mặc định cấp EXECUTE cho anon trên mọi hàm mới → thu hồi hàm nội bộ.
revoke execute on function
  public._lic_today(), public._lic_ms(timestamptz), public._lic_err(text, text),
  public._lic_log(text, text, text, text), public._lic_new_key(), public._lic_norm_key(text),
  public._lic_used_today(text), public._lic_info(public.lic_keys), public._lic_admin_row(public.lic_keys),
  public._lic_auth(text, text, text), public._adm_auth(text, text), public.lic_setup_admin(text),
  public._totp_b32(text), public._totp_code(text, bigint), public._totp_new_secret(),
  public._adm_fail(text), public._adm_verify_2fa(text, text), public._adm_new_session(text),
  public._google_accounts_clean(jsonb)
from public, anon, authenticated;

grant execute on function
  public.lic_public_config(),
  public.lic_google_accounts(text, text, text),
  public.adm_google_accounts_list(text, text),
  public.adm_google_accounts_set(text, text, jsonb),
  public.lic_activate(text, text, text, text),
  public.lic_validate(text, text, text, int),
  public.lic_consume(text, text, text, text),
  public.lic_logout(text, text, text),
  public.adm_login(text, text, text),
  public.adm_logout(text, text),
  public.adm_generate(text, text, text, int, text, text),
  public.adm_list(text, text),
  public.adm_extend(text, text, text, int),
  public.adm_set_banned(text, text, text, boolean),
  public.adm_reset_hwid(text, text, text),
  public.adm_reset_usage(text, text, text),
  public.adm_delete(text, text, text),
  public.adm_update_plans(text, text, jsonb),
  public.adm_update_config(text, text, jsonb),
  public.adm_change_secret(text, text, text, text),
  public.adm_totp_status(text, text),
  public.adm_totp_setup(text, text),
  public.adm_totp_enable(text, text, text),
  public.adm_totp_disable(text, text, text),
  public.adm_logs(text, text, int)
to anon, authenticated;

-- =====================================================================
--  KHO TOOL TẬP TRUNG (bổ sung cho schema.sql)
-- =====================================================================

create table if not exists public.lic_tools (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text not null default '',
  category    text not null default 'Khác',
  icon        text,                                   -- data URL png
  min_plan    text references public.lic_plans(id),   -- null = mọi gói
  file_url    text not null,                          -- link tải (GitHub Releases)
  file_name   text not null,
  file_size   bigint not null default 0,
  sha256      text not null,
  kind        text not null default 'exe' check (kind in ('exe', 'zip')),
  entry       text not null default '',               -- file .exe cần chạy bên trong .zip
  args        text not null default '',
  version     int not null default 1,
  enabled     boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.lic_tools enable row level security;
revoke all on public.lic_tools from anon, authenticated;

create or replace function public._lic_tool_json(t public.lic_tools, p_allowed boolean) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.name, 'description', t.description, 'category', t.category, 'icon', t.icon,
    'minPlan', t.min_plan, 'minPlanName', (select name from public.lic_plans where id = t.min_plan),
    'fileName', t.file_name, 'fileSize', t.file_size, 'sha256', t.sha256, 'kind', t.kind, 'entry', t.entry,
    'args', t.args, 'version', t.version, 'enabled', t.enabled, 'sort', t.sort,
    'updatedAt', public._lic_ms(t.updated_at), 'allowed', p_allowed,
    -- link tải chỉ trả về cho người được phép dùng
    'fileUrl', case when p_allowed then t.file_url else null end)
$$;

-- Danh sách tool cho khách (theo gói của mã đang đăng nhập)
create or replace function public.lic_tools_list(p_key text, p_hwid text, p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  e jsonb;
  k public.lic_keys;
  my_sort int;
  live boolean;
begin
  e := public._lic_auth(v_key, v_hwid, p_token);
  if e is not null then return e; end if;
  select * into k from public.lic_keys where key = v_key;
  select sort into my_sort from public.lic_plans where id = coalesce(k.current_plan, k.plan_id);
  live := k.expires_at is null or k.expires_at > now();
  return jsonb_build_object('ok', true, 'data', coalesce((
    select jsonb_agg(public._lic_tool_json(t,
             live and (t.min_plan is null or my_sort >= (select sort from public.lic_plans where id = t.min_plan)))
           order by t.sort, t.name)
    from public.lic_tools t where t.enabled), '[]'::jsonb));
end $$;

create or replace function public._adm_tools() returns jsonb
language sql stable as $$
  select jsonb_build_object('ok', true, 'data', coalesce(
    (select jsonb_agg(public._lic_tool_json(t, true) order by t.sort, t.name) from public.lic_tools t), '[]'::jsonb))
$$;

create or replace function public.adm_tools_list(p_secret text, p_hwid text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  return public._adm_tools();
end $$;

-- Thêm / sửa tool. p_tool: {id?, name, description, category, icon, minPlan, fileUrl, fileName, fileSize,
--                           sha256, kind, entry, args, enabled, sort}
create or replace function public.adm_tool_upsert(p_secret text, p_hwid text, p_tool jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  e jsonb;
  v_id uuid;
  v_name text := left(trim(coalesce(p_tool->>'name', '')), 80);
  v_url text := trim(coalesce(p_tool->>'fileUrl', ''));
  v_sha text := lower(trim(coalesce(p_tool->>'sha256', '')));
  v_kind text := coalesce(nullif(p_tool->>'kind', ''), 'exe');
  v_plan text := nullif(p_tool->>'minPlan', '');
  v_icon text := p_tool->>'icon';
  old public.lic_tools;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  if v_name = '' then return public._lic_err('BAD_INPUT', 'Tên tool không được để trống.'); end if;
  if v_url !~ '^https://' then return public._lic_err('BAD_INPUT', 'Link tải phải bắt đầu bằng https://'); end if;
  if v_sha !~ '^[0-9a-f]{64}$' then return public._lic_err('BAD_INPUT', 'Mã SHA-256 không hợp lệ.'); end if;
  if v_kind not in ('exe', 'zip') then return public._lic_err('BAD_INPUT', 'Loại file phải là exe hoặc zip.'); end if;
  if v_kind = 'zip' and coalesce(p_tool->>'entry', '') = '' then
    return public._lic_err('BAD_INPUT', 'Hãy chọn file .exe cần chạy bên trong file .zip.');
  end if;
  if v_plan is not null and not exists (select 1 from public.lic_plans where id = v_plan) then
    return public._lic_err('BAD_INPUT', 'Gói tối thiểu không hợp lệ.');
  end if;
  if v_icon is not null and (length(v_icon) > 400000 or v_icon !~ '^data:image/') then v_icon := null; end if;

  if coalesce(p_tool->>'id', '') <> '' then
    v_id := (p_tool->>'id')::uuid;
    select * into old from public.lic_tools where id = v_id for update;
    if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy tool.'); end if;
    update public.lic_tools set
      name = v_name,
      description = left(coalesce(p_tool->>'description', ''), 500),
      category = left(coalesce(nullif(p_tool->>'category', ''), 'Khác'), 40),
      icon = coalesce(v_icon, old.icon),
      min_plan = v_plan,
      file_url = v_url,
      file_name = left(coalesce(p_tool->>'fileName', old.file_name), 200),
      file_size = coalesce((p_tool->>'fileSize')::bigint, old.file_size),
      sha256 = v_sha,
      kind = v_kind,
      entry = left(coalesce(p_tool->>'entry', ''), 300),
      args = left(coalesce(p_tool->>'args', ''), 500),
      version = case when old.sha256 <> v_sha then old.version + 1 else old.version end,
      enabled = coalesce((p_tool->>'enabled')::boolean, old.enabled),
      sort = coalesce((p_tool->>'sort')::int, old.sort),
      updated_at = now()
    where id = v_id;
    perform public._lic_log(null, upper(p_hwid), 'admin_tool_update', v_name);
  else
    insert into public.lic_tools (name, description, category, icon, min_plan, file_url, file_name, file_size,
                                  sha256, kind, entry, args, enabled, sort)
    values (v_name, left(coalesce(p_tool->>'description', ''), 500),
            left(coalesce(nullif(p_tool->>'category', ''), 'Khác'), 40), v_icon, v_plan, v_url,
            left(coalesce(p_tool->>'fileName', 'tool'), 200), coalesce((p_tool->>'fileSize')::bigint, 0),
            v_sha, v_kind, left(coalesce(p_tool->>'entry', ''), 300), left(coalesce(p_tool->>'args', ''), 500),
            coalesce((p_tool->>'enabled')::boolean, true), coalesce((p_tool->>'sort')::int, 0));
    perform public._lic_log(null, upper(p_hwid), 'admin_tool_add', v_name);
  end if;
  return public._adm_tools();
end $$;

create or replace function public.adm_tool_delete(p_secret text, p_hwid text, p_id text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; n text;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  delete from public.lic_tools where id::text = p_id returning name into n;
  if n is null then return public._lic_err('NOT_FOUND', 'Không tìm thấy tool.'); end if;
  perform public._lic_log(null, upper(p_hwid), 'admin_tool_delete', n);
  return public._adm_tools();
end $$;

revoke all on function public._lic_tool_json(public.lic_tools, boolean), public._adm_tools() from public, anon, authenticated;
revoke all on function
  public.lic_tools_list(text, text, text),
  public.adm_tools_list(text, text),
  public.adm_tool_upsert(text, text, jsonb),
  public.adm_tool_delete(text, text, text)
from public;
grant execute on function
  public.lic_tools_list(text, text, text),
  public.adm_tools_list(text, text),
  public.adm_tool_upsert(text, text, jsonb),
  public.adm_tool_delete(text, text, text)
to anon, authenticated;

-- =====================================================================
--  KHO KEY TOOL (bổ sung sau 002_tools.sql)
--  Admin nhập key đã mua của từng tool; mỗi mã kích hoạt Studio được cấp 1 key riêng.
-- =====================================================================

alter table public.lic_tools add column if not exists use_keys boolean not null default false;
alter table public.lic_tools add column if not exists key_hint text not null default '';

create table if not exists public.lic_tool_keys (
  id           uuid primary key default gen_random_uuid(),
  tool_id      uuid not null references public.lic_tools(id) on delete cascade,
  value        text not null,
  note         text not null default '',
  assigned_key text references public.lic_keys(key) on delete set null,
  assigned_at  timestamptz,
  created_at   timestamptz not null default now(),
  unique (tool_id, value)
);
create index if not exists lic_tool_keys_assigned_idx on public.lic_tool_keys (assigned_key);
alter table public.lic_tool_keys enable row level security;
revoke all on public.lic_tool_keys from anon, authenticated;

-- Thông tin tool trả cho máy khách (thêm useKeys / keyHint)
create or replace function public._lic_tool_json(t public.lic_tools, p_allowed boolean) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.name, 'description', t.description, 'category', t.category, 'icon', t.icon,
    'minPlan', t.min_plan, 'minPlanName', (select name from public.lic_plans where id = t.min_plan),
    'fileName', t.file_name, 'fileSize', t.file_size, 'sha256', t.sha256, 'kind', t.kind, 'entry', t.entry,
    'args', t.args, 'version', t.version, 'enabled', t.enabled, 'sort', t.sort,
    'updatedAt', public._lic_ms(t.updated_at), 'allowed', p_allowed,
    'useKeys', t.use_keys, 'keyHint', t.key_hint,
    'fileUrl', case when p_allowed then t.file_url else null end)
$$;

-- Danh sách cho Admin: kèm thống kê key
create or replace function public._adm_tools() returns jsonb
language sql stable as $$
  select jsonb_build_object('ok', true, 'data', coalesce(
    (select jsonb_agg(public._lic_tool_json(t, true) || jsonb_build_object(
              'keysTotal', (select count(*) from public.lic_tool_keys x where x.tool_id = t.id),
              'keysFree', (select count(*) from public.lic_tool_keys x where x.tool_id = t.id and x.assigned_key is null))
            order by t.sort, t.name)
     from public.lic_tools t), '[]'::jsonb))
$$;

-- Thêm / sửa tool (thêm useKeys / keyHint)
create or replace function public.adm_tool_upsert(p_secret text, p_hwid text, p_tool jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  e jsonb;
  v_id uuid;
  v_name text := left(trim(coalesce(p_tool->>'name', '')), 80);
  v_url text := trim(coalesce(p_tool->>'fileUrl', ''));
  v_sha text := lower(trim(coalesce(p_tool->>'sha256', '')));
  v_kind text := coalesce(nullif(p_tool->>'kind', ''), 'exe');
  v_plan text := nullif(p_tool->>'minPlan', '');
  v_icon text := p_tool->>'icon';
  v_use boolean := coalesce((p_tool->>'useKeys')::boolean, false);
  v_hint text := left(coalesce(p_tool->>'keyHint', ''), 300);
  old public.lic_tools;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  if v_name = '' then return public._lic_err('BAD_INPUT', 'Tên tool không được để trống.'); end if;
  if v_url !~ '^https://' then return public._lic_err('BAD_INPUT', 'Link tải phải bắt đầu bằng https://'); end if;
  if v_sha !~ '^[0-9a-f]{64}$' then return public._lic_err('BAD_INPUT', 'Mã SHA-256 không hợp lệ.'); end if;
  if v_kind not in ('exe', 'zip') then return public._lic_err('BAD_INPUT', 'Loại file phải là exe hoặc zip.'); end if;
  if v_kind = 'zip' and coalesce(p_tool->>'entry', '') = '' then
    return public._lic_err('BAD_INPUT', 'Hãy chọn file .exe cần chạy bên trong file .zip.');
  end if;
  if v_plan is not null and not exists (select 1 from public.lic_plans where id = v_plan) then
    return public._lic_err('BAD_INPUT', 'Gói tối thiểu không hợp lệ.');
  end if;
  if v_icon is not null and (length(v_icon) > 400000 or v_icon !~ '^data:image/') then v_icon := null; end if;

  if coalesce(p_tool->>'id', '') <> '' then
    v_id := (p_tool->>'id')::uuid;
    select * into old from public.lic_tools where id = v_id for update;
    if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy tool.'); end if;
    update public.lic_tools set
      name = v_name,
      description = left(coalesce(p_tool->>'description', ''), 500),
      category = left(coalesce(nullif(p_tool->>'category', ''), 'Khác'), 40),
      icon = coalesce(v_icon, old.icon),
      min_plan = v_plan,
      file_url = v_url,
      file_name = left(coalesce(p_tool->>'fileName', old.file_name), 200),
      file_size = coalesce((p_tool->>'fileSize')::bigint, old.file_size),
      sha256 = v_sha,
      kind = v_kind,
      entry = left(coalesce(p_tool->>'entry', ''), 300),
      args = left(coalesce(p_tool->>'args', ''), 500),
      version = case when old.sha256 <> v_sha then old.version + 1 else old.version end,
      enabled = coalesce((p_tool->>'enabled')::boolean, old.enabled),
      sort = coalesce((p_tool->>'sort')::int, old.sort),
      use_keys = v_use,
      key_hint = v_hint,
      updated_at = now()
    where id = v_id;
    perform public._lic_log(null, upper(p_hwid), 'admin_tool_update', v_name);
  else
    insert into public.lic_tools (name, description, category, icon, min_plan, file_url, file_name, file_size,
                                  sha256, kind, entry, args, enabled, sort, use_keys, key_hint)
    values (v_name, left(coalesce(p_tool->>'description', ''), 500),
            left(coalesce(nullif(p_tool->>'category', ''), 'Khác'), 40), v_icon, v_plan, v_url,
            left(coalesce(p_tool->>'fileName', 'tool'), 200), coalesce((p_tool->>'fileSize')::bigint, 0),
            v_sha, v_kind, left(coalesce(p_tool->>'entry', ''), 300), left(coalesce(p_tool->>'args', ''), 500),
            coalesce((p_tool->>'enabled')::boolean, true), coalesce((p_tool->>'sort')::int, 0), v_use, v_hint);
    perform public._lic_log(null, upper(p_hwid), 'admin_tool_add', v_name);
  end if;
  return public._adm_tools();
end $$;

-- ---------------------------------------------------------------- khách

-- Lấy key tool của mã đang đăng nhập; chưa có thì cấp 1 key còn trống
create or replace function public.lic_tool_key_get(p_key text, p_hwid text, p_token text, p_tool text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_key text := public._lic_norm_key(p_key);
  v_hwid text := upper(trim(coalesce(p_hwid, '')));
  e jsonb;
  k public.lic_keys;
  t public.lic_tools;
  tk public.lic_tool_keys;
  my_sort int;
begin
  e := public._lic_auth(v_key, v_hwid, p_token);
  if e is not null then return e; end if;
  select * into k from public.lic_keys where key = v_key;
  if k.expires_at is not null and k.expires_at <= now() then
    return public._lic_err('EXPIRED', 'Gói cước đã hết hạn. Vui lòng gia hạn để tiếp tục.');
  end if;
  select * into t from public.lic_tools where id::text = p_tool and enabled;
  if not found then return public._lic_err('NOT_FOUND', 'Tool không còn trong kho.'); end if;
  if not t.use_keys then return jsonb_build_object('ok', true, 'data', null); end if;
  select sort into my_sort from public.lic_plans where id = coalesce(k.current_plan, k.plan_id);
  if t.min_plan is not null and my_sort < (select sort from public.lic_plans where id = t.min_plan) then
    return public._lic_err('FORBIDDEN', 'Gói của bạn chưa được dùng tool này.');
  end if;

  -- Đã có key (kể cả từ mã cũ đã gộp vào mã này khi gia hạn)
  select * into tk from public.lic_tool_keys
   where tool_id = t.id
     and (assigned_key = v_key or assigned_key in (select key from public.lic_keys where replaced_by = v_key))
   order by assigned_at limit 1 for update;
  if found then
    if tk.assigned_key <> v_key then
      update public.lic_tool_keys set assigned_key = v_key where id = tk.id;
    end if;
  else
    select * into tk from public.lic_tool_keys
     where tool_id = t.id and assigned_key is null
     order by created_at limit 1 for update skip locked;
    if not found then
      perform public._lic_log(v_key, v_hwid, 'tool_key_empty', t.name);
      return public._lic_err('NO_KEY', 'Tool "' || t.name || '" tạm hết key. Vui lòng liên hệ Admin để được cấp key.');
    end if;
    update public.lic_tool_keys set assigned_key = v_key, assigned_at = now() where id = tk.id;
    perform public._lic_log(v_key, v_hwid, 'tool_key_assign', t.name);
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('value', tk.value, 'hint', t.key_hint, 'tool', t.name));
end $$;

-- ---------------------------------------------------------------- admin

create or replace function public._adm_tool_keys(p_tool uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('ok', true, 'data', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'value', x.value, 'note', x.note, 'assignedKey', x.assigned_key,
      'assignedAt', public._lic_ms(x.assigned_at), 'createdAt', public._lic_ms(x.created_at),
      'customerNote', k.note,
      -- khách hết hạn / bị khóa / đã gộp mã: Admin có thể thu hồi key
      'reclaimable', x.assigned_key is not null and (k.banned or (k.expires_at is not null and k.expires_at <= now())))
      order by x.assigned_key nulls last, x.created_at)
    from public.lic_tool_keys x left join public.lic_keys k on k.key = x.assigned_key
    where x.tool_id = p_tool), '[]'::jsonb))
$$;

create or replace function public.adm_tool_keys_list(p_secret text, p_hwid text, p_tool text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  return public._adm_tool_keys(p_tool::uuid);
end $$;

-- Thêm nhiều key: mỗi dòng 1 key, trùng thì bỏ qua
create or replace function public.adm_tool_keys_add(p_secret text, p_hwid text, p_tool text, p_values text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; n int; t public.lic_tools;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select * into t from public.lic_tools where id::text = p_tool;
  if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy tool.'); end if;
  with v as (
    select distinct left(trim(x), 500) as val
    from regexp_split_to_table(coalesce(p_values, ''), '\r?\n') as x
    where trim(x) <> ''
  ), ins as (
    insert into public.lic_tool_keys (tool_id, value, note)
    select t.id, val, left(coalesce(p_note, ''), 200) from v
    on conflict (tool_id, value) do nothing
    returning 1
  )
  select count(*) into n from ins;
  perform public._lic_log(null, upper(p_hwid), 'admin_toolkey_add', t.name || ': +' || n);
  return public._adm_tool_keys(t.id);
end $$;

-- Thu hồi key (trả về kho) hoặc xóa hẳn
create or replace function public.adm_tool_key_action(p_secret text, p_hwid text, p_id text, p_action text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; x public.lic_tool_keys;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  select * into x from public.lic_tool_keys where id::text = p_id;
  if not found then return public._lic_err('NOT_FOUND', 'Không tìm thấy key.'); end if;
  if p_action = 'release' then
    update public.lic_tool_keys set assigned_key = null, assigned_at = null where id = x.id;
    perform public._lic_log(x.assigned_key, upper(p_hwid), 'admin_toolkey_release', '');
  elsif p_action = 'delete' then
    delete from public.lic_tool_keys where id = x.id;
    perform public._lic_log(x.assigned_key, upper(p_hwid), 'admin_toolkey_delete', '');
  else
    return public._lic_err('BAD_INPUT', 'Thao tác không hợp lệ.');
  end if;
  return public._adm_tool_keys(x.tool_id);
end $$;

-- Thu hồi toàn bộ key của khách đã hết hạn / bị khóa
create or replace function public.adm_tool_keys_reclaim(p_secret text, p_hwid text, p_tool text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb; n int;
begin
  e := public._adm_auth(p_secret, p_hwid);
  if e is not null then return e; end if;
  with r as (
    update public.lic_tool_keys x set assigned_key = null, assigned_at = null
    from public.lic_keys k
    where x.tool_id::text = p_tool and k.key = x.assigned_key
      and (k.banned or (k.expires_at is not null and k.expires_at <= now()))
    returning 1
  ) select count(*) into n from r;
  perform public._lic_log(null, upper(p_hwid), 'admin_toolkey_reclaim', n::text);
  return public._adm_tool_keys(p_tool::uuid);
end $$;

revoke all on function public._adm_tool_keys(uuid) from public, anon, authenticated;
revoke all on function
  public.lic_tool_key_get(text, text, text, text),
  public.adm_tool_keys_list(text, text, text),
  public.adm_tool_keys_add(text, text, text, text, text),
  public.adm_tool_key_action(text, text, text, text),
  public.adm_tool_keys_reclaim(text, text, text)
from public;
grant execute on function
  public.lic_tool_key_get(text, text, text, text),
  public.adm_tool_keys_list(text, text, text),
  public.adm_tool_keys_add(text, text, text, text, text),
  public.adm_tool_key_action(text, text, text, text),
  public.adm_tool_keys_reclaim(text, text, text)
to anon, authenticated;

-- =====================================================================
--  BƯỚC CUỐI (chạy riêng, thay mật khẩu của bạn, tối thiểu 10 ký tự):
--
--    select public.lic_setup_admin('MatKhauAdminCuaBan@2026');
--
-- =====================================================================
