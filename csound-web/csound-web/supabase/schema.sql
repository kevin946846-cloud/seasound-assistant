-- 씨사운드 임원단 비서: Supabase 스키마
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 Run 한 번. 여러 번 실행해도 괜찮아요.

-- 1) 모든 앱 데이터는 한 표에 (컬렉션, 문서 id, 내용) 으로 저장해요.
create table if not exists public.docs (
  col text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (col, id)
);

-- 2) 로그인을 허용할 임원 이메일 목록
create table if not exists public.officer_emails (
  email text primary key check (email = lower(email)),
  note text default '',
  added_at timestamptz not null default now()
);

-- 3) 부원 로그인 실패 기록 (학번 무작위 대입 막기)
create table if not exists public.member_attempts (
  at timestamptz not null default now(),
  name text not null
);
create index if not exists member_attempts_at on public.member_attempts (name, at);

-- 지금 로그인한 사람이 임원인가?
create or replace function public.is_officer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.officer_emails
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- 객체 깊은 병합 (앱의 patch 와 같은 동작)
create or replace function public.jsonb_deep_merge(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select case
    when jsonb_typeof(a) = 'object' and jsonb_typeof(b) = 'object' then
      coalesce((
        select jsonb_object_agg(k,
          case when a ? k and b ? k then public.jsonb_deep_merge(a -> k, b -> k)
               when b ? k then b -> k else a -> k end)
        from (select jsonb_object_keys(a) k union select jsonb_object_keys(b)) keys
      ), '{}'::jsonb)
    else b end;
$$;

-- 임원용: 문서 일부만 고치기 (동시에 고쳐도 서로 덮어쓰지 않게 DB 안에서 병합)
create or replace function public.doc_patch(p_col text, p_id text, p_patch jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.is_officer() then raise exception 'not officer' using errcode = '42501'; end if;
  insert into public.docs (col, id, data) values (p_col, p_id, p_patch)
  on conflict (col, id) do update
    set data = public.jsonb_deep_merge(docs.data, excluded.data), updated_at = now();
end $$;

-- 보안 규칙: 임원만 읽고 쓰기. 부원은 아래 함수로만 들어와요.
alter table public.docs enable row level security;
alter table public.officer_emails enable row level security;
alter table public.member_attempts enable row level security;

drop policy if exists docs_officer on public.docs;
create policy docs_officer on public.docs for all to authenticated
  using (public.is_officer()) with check (public.is_officer());

drop policy if exists officers_read on public.officer_emails;
create policy officers_read on public.officer_emails for select to authenticated using (public.is_officer());
drop policy if exists officers_write on public.officer_emails;
create policy officers_write on public.officer_emails for insert to authenticated with check (public.is_officer());
drop policy if exists officers_delete on public.officer_emails;
create policy officers_delete on public.officer_emails for delete to authenticated
  using (public.is_officer() and email <> lower(coalesce(auth.jwt() ->> 'email', '')));

revoke all on public.member_attempts from anon, authenticated;

-- 실시간 동기화 켜기
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- ---------- 부원용 출석 체크 (로그인 없이 이름 + 학번) ----------
-- 이름+학번이 맞으면 부원 문서 id 를, 아니면 null. 10분에 8번 넘게 틀리면 잠시 막아요.
create or replace function public._member_id(p_name text, p_sid text) returns text
language plpgsql security definer set search_path = public as $$
declare v_id text; v_fail int;
begin
  p_name := btrim(coalesce(p_name, '')); p_sid := regexp_replace(coalesce(p_sid, ''), '\D', '', 'g');
  if p_name = '' or length(p_sid) < 6 then return null; end if;
  select count(*) into v_fail from member_attempts where name = p_name and at > now() - interval '10 minutes';
  if v_fail >= 8 then raise exception '잠시 후 다시 해주세요' using errcode = 'P0001', hint = 'locked'; end if;
  select id into v_id from docs
   where col = 'members' and btrim(data ->> 'name') = p_name
     and regexp_replace(coalesce(data ->> 'sid', ''), '\D', '', 'g') = p_sid
     and coalesce(data ->> 'status', '활동') <> '탈퇴'
   limit 1;
  if v_id is null then
    insert into member_attempts (name) values (p_name);
    delete from member_attempts where at < now() - interval '1 day';
  end if;
  return v_id;
end $$;
revoke all on function public._member_id(text, text) from public, anon, authenticated;

-- 다가오는 주회 목록 + 내가 낸 응답
create or replace function public.member_login(p_name text, p_sid text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id text; v_today text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'); v jsonb;
begin
  v_id := public._member_id(p_name, p_sid);
  if v_id is null then return jsonb_build_object('ok', false); end if;
  select jsonb_build_object(
    'ok', true,
    'me', (select jsonb_build_object('name', data ->> 'name', 'gen', data -> 'gen') from docs where col = 'members' and id = v_id),
    'club', coalesce((select data ->> 'club' from docs where col = 'config' and id = 'main'), '씨사운드'),
    'meets', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'date', data ->> 'date', 'time', data ->> 'time', 'place', data ->> 'place', 'kind', coalesce(data ->> 'kind', '주회'))
        order by data ->> 'date', data ->> 'time')
      from docs where col = 'meetings' and data ->> 'date' >= v_today and data ->> 'date' <= to_char((now() at time zone 'Asia/Seoul') + interval '60 days', 'YYYY-MM-DD')), '[]'::jsonb),
    'resp', coalesce((select data -> 'resp' from docs where col = 'rsvp' and id = v_id), '{}'::jsonb)
  ) into v;
  return v;
end $$;

-- 출석 응답 제출 (참석 o / 지각 l / 불참 e)
create or replace function public.member_submit(p_name text, p_sid text, p_meet text, p_s text, p_cat text, p_r text, p_memo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id text; v_today text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'); v_entry jsonb;
begin
  v_id := public._member_id(p_name, p_sid);
  if v_id is null then return jsonb_build_object('ok', false, 'why', 'login'); end if;
  if p_s not in ('o', 'l', 'e') then return jsonb_build_object('ok', false, 'why', 'status'); end if;
  if not exists (select 1 from docs where col = 'meetings' and id = p_meet and data ->> 'date' >= v_today) then
    return jsonb_build_object('ok', false, 'why', 'meet');
  end if;
  if p_s <> 'o' and coalesce(btrim(p_cat), '') not in ('수업', '알바', '가족일정', '병원', '기타') then
    return jsonb_build_object('ok', false, 'why', 'cat');
  end if;
  v_entry := jsonb_build_object(
    'mid', v_id, 's', p_s,
    'cat', case when p_s = 'o' then '' else btrim(p_cat) end,
    'r', case when p_s = 'o' then '' else left(btrim(coalesce(p_r, '')), 100) end,
    'memo', case when p_s = 'o' then '' else left(btrim(coalesce(p_memo, '')), 300) end,
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  insert into docs (col, id, data) values ('rsvp', v_id, jsonb_build_object('resp', jsonb_build_object(p_meet, v_entry)))
  on conflict (col, id) do update
    set data = jsonb_set(coalesce(docs.data, '{}'::jsonb), '{resp}',
                         coalesce(docs.data -> 'resp', '{}'::jsonb) || jsonb_build_object(p_meet, v_entry)),
        updated_at = now();
  return jsonb_build_object('ok', true, 'entry', v_entry);
end $$;

grant execute on function public.member_login(text, text) to anon, authenticated;
grant execute on function public.member_submit(text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.doc_patch(text, text, jsonb) to authenticated;
grant execute on function public.is_officer() to authenticated;
revoke execute on function public.doc_patch(text, text, jsonb) from anon;

-- 4) 마지막으로 본인 이메일을 임원으로 등록하세요 (따옴표 안을 바꿔서 실행):
-- insert into public.officer_emails (email, note) values ('your@email.com', '회장') on conflict do nothing;
