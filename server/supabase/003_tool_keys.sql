-- =====================================================================
--  KHO KEY TOOL (bổ sung sau 002_tools.sql)
--  Admin nhập key đã mua của từng tool; mỗi mã kích hoạt Studio được cấp 1 key riêng.
--  Project đã chạy schema.sql + 002_tools.sql: dán file này vào SQL Editor và Run.
--  Chạy lại nhiều lần vẫn an toàn.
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
