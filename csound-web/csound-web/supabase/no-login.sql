-- 씨사운드 비서: 로그인 없이 쓰기 (임시)
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 Run 한 번. 여러 번 실행해도 괜찮아요.
-- 주의: 이걸 실행하면 앱 주소를 아는 사람은 누구나 모든 데이터를 보고 고치고 지울 수 있어요.
-- (임원 이메일 목록과 부원 로그인 실패 기록은 계속 막혀 있어요.)

-- 1) docs 표: 로그인 안 한 사람(anon)도 읽기, 쓰기, 지우기 허용
grant select, insert, update, delete on public.docs to anon;
drop policy if exists docs_open on public.docs;
create policy docs_open on public.docs for all to anon, authenticated
  using (true) with check (true);

-- 2) 일부 고치기 함수: 임원 확인을 빼고 누구나 쓸 수 있게
create or replace function public.doc_patch(p_col text, p_id text, p_patch jsonb) returns void
language plpgsql security invoker set search_path = public as $$
begin
  insert into public.docs (col, id, data) values (p_col, p_id, p_patch)
  on conflict (col, id) do update
    set data = public.jsonb_deep_merge(docs.data, excluded.data), updated_at = now();
end $$;
grant execute on function public.doc_patch(text, text, jsonb) to anon, authenticated;
grant execute on function public.jsonb_deep_merge(jsonb, jsonb) to anon, authenticated;

-- 실시간 동기화는 schema.sql 에서 이미 켜져 있어요.

-- ---------- 나중에 로그인을 다시 켤 때 (지금은 실행하지 마세요) ----------
-- drop policy if exists docs_open on public.docs;
-- revoke select, insert, update, delete on public.docs from anon;
-- revoke execute on function public.doc_patch(text, text, jsonb) from anon;
-- 그다음 schema.sql 을 다시 Run 하면 doc_patch 의 임원 확인도 돌아와요.
