-- =====================================================================
--  KHO TOOL TẬP TRUNG (bổ sung cho schema.sql)
--  Project đã chạy schema.sql trước đây: dán file này vào SQL Editor và Run.
--  Chạy lại nhiều lần vẫn an toàn.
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
