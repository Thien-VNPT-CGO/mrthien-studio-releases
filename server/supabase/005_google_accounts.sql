-- =====================================================================
--  Bổ sung: Tài khoản Google tự động đăng nhập Google Flow
--  Dành cho project Supabase đã chạy schema.sql từ trước.
--  Dán toàn bộ file này vào SQL Editor rồi bấm Run (chạy lại nhiều lần vẫn an toàn).
-- =====================================================================

alter table public.lic_config add column if not exists google_accounts jsonb not null default '[]'::jsonb;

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

revoke all on function public._google_accounts_clean(jsonb) from public, anon, authenticated;
revoke all on function
  public.lic_google_accounts(text, text, text),
  public.adm_google_accounts_list(text, text),
  public.adm_google_accounts_set(text, text, jsonb)
from public;
grant execute on function
  public.lic_google_accounts(text, text, text),
  public.adm_google_accounts_list(text, text),
  public.adm_google_accounts_set(text, text, jsonb)
to anon, authenticated;

-- Báo PostgREST nạp lại schema cache để gọi được các RPC mới ngay (không cần chờ)
notify pgrst, 'reload schema';
