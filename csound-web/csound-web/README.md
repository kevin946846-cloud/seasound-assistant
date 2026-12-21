# 씨사운드 임원단 비서

국립부경대학교 밴드 동아리 씨사운드의 회장단과 임원이 함께 쓰는 업무 웹앱이에요.

- **임원 화면** (`/`): 부원 명단, 회비, 주회 출석부와 벌금, 장부, 장비와 믹서 세팅, 채널표, 청소 명단, 공연 영상, 메인 업무 일정, 음성 녹음 회의록. 임원 계정에 등록된 이메일로만 로그인해요.
- **부원 출석 체크** (`/check`): 부원이 이름과 학번으로 들어와 주회 참석, 지각, 불참과 사유 분류, 총무부에게만 보이는 메모를 직접 내요. 응답은 임원 화면 총무부 > 주회 출석부에 바로 떠요.

## 구조

| 부분 | 쓰는 것 |
|---|---|
| 화면 | 정적 HTML (`index.html`, `check.html`, `css/`, `js/bridge.js`) |
| 데이터 | Supabase Postgres 한 표(`docs`)에 컬렉션별로 저장, 실시간 동기화 |
| 임원 로그인 | Supabase Auth 이메일 링크 + `officer_emails` 허용 목록 |
| 부원 체크 | 로그인 없이 DB 함수 `member_login`, `member_submit` 으로만 접근 (명단과 학번은 밖으로 안 나가요) |
| AI (회의록 정리, 불참 카톡 정리, 악기 후보 찾기) | Vercel 함수 `api/ai.js` → Claude API |
| 음성 받아쓰기 | 브라우저 음성 인식 (크롬, 엣지, 삼성 인터넷, 사파리) |

## 처음 설정 (한 번만)

### 1. Supabase
1. supabase.com 에서 New project (지역은 Seoul 추천).
2. SQL Editor 에 `supabase/schema.sql` 전체를 붙여넣고 Run.
3. 이어서 `supabase/seed.sql` 을 Run (기존 앱 데이터 옮기기).
4. 본인 이메일을 임원으로 등록:
   ```sql
   insert into public.officer_emails (email, note) values ('본인@이메일.com', '회장');
   ```
   다음 임원부터는 앱의 설정 > 임원 계정에서 추가하면 돼요.
5. Authentication > URL Configuration 에서 **Site URL** 을 Vercel 주소(예: `https://csound-assistant.vercel.app`)로 바꾸고, Redirect URLs 에도 같은 주소를 넣어요.
6. Project Settings > API 에서 **Project URL** 과 **anon public** 키를 복사해 둬요. `service_role` 키는 어디에도 넣지 마세요.

### 2. Vercel
1. vercel.com > Add New > Project 에서 이 GitHub 저장소를 Import.
2. Environment Variables 에 세 개를 넣고 Deploy:
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_ANON_KEY` = anon public 키
   - `ANTHROPIC_API_KEY` = console.anthropic.com 에서 만든 API 키 (AI 기능용, 없으면 AI 버튼만 안 돼요)
3. 배포가 끝나면 그 주소를 1-5 의 Site URL 에 넣었는지 다시 확인해요.

### 3. 학번 넣기
부원이 `/check` 에 들어오려면 명단에 학번이 있어야 해요. 임원 화면 부원 탭의 "학번 한 번에 넣기"에 `이름 학번` 을 한 줄씩 붙여넣으면 돼요.

## 매주 쓰는 법
홈의 **오늘 할 일**이 지금 처리할 일(주회 공지, 출석 체크, 결과 공지, 회비 미납, 청소 당번, 행사 마감 등)을 골라서 보여줘요. 각 줄의 버튼을 누르면 공지 글이 바로 복사되거나 해당 화면이 열려요.

1. 총무부 > 주회 출석부에서 주회를 만들고 "🌷 불참 안내" 공지를 복사해 단톡에 올려요. 공지에 출석 체크 링크가 같이 들어가요.
2. 부원이 `/check` 에서 응답하면 같은 화면 "부원이 직접 보낸 응답"에 떠요. "출석부에 반영"을 누르면 출석부에 들어가요.
3. 주회 때 회의록 탭에서 녹음하고 "회의록 만들기 (AI)" 를 눌러요.

## 보안 메모
- **지금은 로그인 없이 쓰는 중이에요.** `supabase/no-login.sql` 을 실행해서, 주소를 아는 사람은 누구나 임원 화면의 데이터를 보고 고칠 수 있어요. AI 버튼도 누구나 쓸 수 있어 요금이 나갈 수 있어요. 로그인을 다시 켤 때는 그 파일 아래쪽 안내를 보세요.
- (로그인을 다시 켜면) `docs` 표는 임원 이메일로 로그인한 사람만 읽고 쓸 수 있어요 (Row Level Security).
- 부원 페이지는 DB 함수로만 들어오고, 본인 응답과 앞으로 60일 안의 주회 일정만 받아요. 같은 이름으로 10분에 8번 넘게 틀리면 잠시 막혀요.
- 학번은 저장소(seed.sql)에 넣지 않았어요.
