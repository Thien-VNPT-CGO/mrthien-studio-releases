-- =====================================================================
--  Bổ sung: Tài khoản công cụ bên trong Google Flow (tự động đăng nhập
--  màn hình "XÁC THỰC TRUY CẬP – ALL IN ONE STUDIO" trong iframe Flow)
--  Dành cho project Supabase đã chạy schema.sql / 005_google_accounts.sql.
--  Dán toàn bộ file này vào SQL Editor rồi bấm Run (chạy lại nhiều lần vẫn an toàn).
-- =====================================================================

-- Làm sạch danh sách tài khoản Google (camelCase, giới hạn 500, bỏ bản ghi thiếu email)
-- Bổ sung giữ lại toolUsername / toolPassword (tài khoản công cụ tự động đăng nhập trong Flow)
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

revoke all on function public._google_accounts_clean(jsonb) from public, anon, authenticated;

-- Báo PostgREST nạp lại schema cache để gọi được các RPC mới ngay (không cần chờ)
notify pgrst, 'reload schema';
