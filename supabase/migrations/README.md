# supabase/migrations/ — 스키마 SQL

| 파일 | 내용 |
|---|---|
| `001_init.sql` | 초기 스키마 통합본(사용자 확정 2026-08-14). 테이블 7개 + 로그인 실패 기록 RPC + RLS + 인덱스 + 녹음 스토리지 버킷까지 한 파일 |
| `002_session_edit_trace.sql` | `sessions.edited_at`·`original_identity` — 관리자가 아동 식별값을 고칠 때 **처음 들어온 값**을 남긴다(사용자 확정 2026-08-15). 없으면 임상 기록이 다른 아이에게 넘어가도 알 수 없다 |
| `003_apply_and_roster.sql` | 교사 신청: `class_codes.status`(pending/active)·`applied_at` + 학급 명단 `class_roster`(RLS). 스펙 2026-08-18 |
| `004_session_idempotency.sql` | `sessions.idem_key` + 부분 unique 인덱스 — 시작 화면의 [맞아요, 시작하기] 연타·재전송이 세션을 두 개 만들지 않게 한다(사용자 확정 2026-08-21). **시간 창으로 막지 않은 이유**가 파일 주석에 있다: 이 앱은 재검사를 허용하고 정상 재검사가 짧은 간격으로 일어나므로, 시간 창은 현장에서 검사를 막는 쪽으로 실패한다 |
| `005_sentence_times.sql` | 문장 읽기유창성의 문장별 읽은 시간 `sentence_times(session_id, item_code, seconds numeric(4,1) > 0)`(RLS) — 총점이 어절/초(2026-10-20부터 10초당 어절)가 됐다(담당자 확정 2026-09-29). `sentence_scores`에 열을 붙이지 않은 이유가 파일 주석에 있다: 어절과 시간은 따로 입력되는데 `words`가 NOT NULL이라 시간을 먼저 넣으면 담을 행이 없다. **코드 배포보다 먼저 실행할 것** — 새 코드는 결과지·결과보고서를 만들 때 이 테이블을 읽는다. 재실행 안전 |
| `006_writing_scan.sql` | 쓰기 기록지 스캔본(2026-09-30): `sessions.writing_mode`(`screen`/`scan`, not null default `screen` — 도입 전 검사는 전부 화면 방식이었다) + 스캔본 행 `writing_scans(session_id PK → sessions, path, content_type, bytes, uploaded_at)`(RLS, 세션당 한 장) + 비공개 스토리지 버킷 `writing-scans`(한 장 4MB · JPEG/PNG만 — 이미 있는 버킷에도 다시 돌리면 상한이 걸린다, `on conflict do update`). 끝에 `notify pgrst, 'reload schema'` — 없으면 PostgREST 스키마 캐시가 갱신될 때까지(수 분) 목록·결과지가 「relationship … writing_scans」 500을 낸다(2026-10-01 운영에서 확인). **코드 배포보다 먼저 실행할 것** — 새 코드는 제출·목록·결과지에서 `writing_mode`와 `writing_scans`를 읽는다. 재실행 안전 |

| `007_upload_failed.sql` | 녹음 「저장 실패」 표시(2026-10-08): `sessions.upload_failed text[] not null default '{}'` — 녹음을 시도했는데 제출 순간 서버에 하나도 없던 페이지 코드. 제출 라우트가 확정과 같은 업데이트로 적는다. **표시 전용**이라 채점(미녹음 고정)과 무관하다(사용자 확정, 담당자 회신 아님). **코드 배포보다 먼저 실행할 것** — 새 코드는 목록·결과지에서 이 컬럼을 읽는다. 재실행 안전 |
| `008_session_form.sql` | 세션마다 검사 당시 양식(2026-10-20): `sessions.form_id text`(null 허용) — 학년만이 아니라 **학기**로도 검사지가 갈려(1·2학년 2학기 문항), 세션을 만들 때 양식을 정해 적는다. 학년만으로 매번 다시 고르면 끝난 검사가 다른 낱말·기준으로 다시 그려진다. 기존 행은 학년으로 채우고(2학년 → `KODYS-G2`, 그 밖 → `KODYS-G1`), null은 「학년만으로 고르던 때의 세션」으로 읽는다(lib/forms `formOfSession`) — 이 SQL과 코드 배포 사이에 옛 코드가 만드는 세션 때문에 null을 허용한다. **코드 배포보다 먼저 실행할 것** — 새 코드는 목록·결과지·제출·업로드에서 이 컬럼을 읽는다. 재실행 안전 |
| `009_roster_transfer.sql` | 명단 빼기·되살리기·검사 중 추가(2026-11-05): `class_roster.removed_at`(null = 명단에 있음 — 행을 지우지 않고 표시만 해 되살리기가 된다. 검사 기록은 학급 코드에 붙어 있어 빼도 남는다) · `class_roster.consented_at`(검사 중 명단에 추가한 아이의 법정대리인 동의 확인 시각, null = 신청 때 함께 올라온 아이 → `class_codes.applied_at`). 전학 간 아이 빼기·기록 유지는 담당자 확정(2026-11-06 「오케이 고마워!!」), 되살리기·검사 중 추가는 사용자 확정(2026-11-05) — 담당자 회신 아님. **코드 배포보다 먼저 실행할 것** — 새 코드는 명단을 읽을 때 두 컬럼을 읽는다. 재실행 안전 |
| `010_apply_seq.sql` | 학급 신청 순번(2026-11-05): `class_codes.apply_seq int not null unique` — 아동 코드 `017-03`(신청 순번-출석 번호, `lib/child-code.ts`)의 앞자리. 기존 행은 `coalesce(applied_at, created_at)` 순(같으면 id 순)으로 1부터 채우고, 새 행은 시퀀스 기본값(`class_codes_apply_seq_seq`, 채운 최댓값 다음부터)이 매긴다 — 관리자 직접 발급 학급도 받는다. 6자리 학급 코드를 쓰지 않는 이유: 시작 화면에서 반 명단(아동 실명)을 여는 열쇠라 내보낸 파일에 실리면 안 된다(형식은 담당자 확정 2026-11-06, 6자리 코드 대신 순번은 사용자 확정 2026-11-05). 끝에 `notify pgrst, 'reload schema'`. **코드 배포보다 먼저 실행할 것** — 새 코드는 학급 코드를 읽는 모든 조회(시작 화면·신청·승인·관리자 목록)에서 이 컬럼을 select한다. 재실행 안전(null인 행만 지금 최댓값 다음부터 채운다) |
| `011_sentence_writing_marks.sql` | 문장 쓰기(G2) 어절별 O/X(2026-11-09): `sentence_scores.marks text`(어절 순서대로 O/X를 이은 글자, `sw..`만 — 문장 읽기 `rs..`는 null) + check(O/X만 · O 개수 = `words`). 어절별 채점은 담당자 확정(2026-11-09). 기존 행은 0점 → `XX`, 2점 → `OO`로 채우고 **스캔본 방식 검사의 1점 문장은 지운다**(담당자가 스캔본을 보고 다시 누른다 — 그동안 그 아이는 쓰기 「채점 전」), 화면 방식의 1점 문장은 근거가 없어 marks null로 남긴다(사용자 확정 2026-11-09). 끝에 `notify pgrst, 'reload schema'`. **코드 배포보다 먼저 실행할 것** — 새 코드는 `sentence_scores`를 읽을 때 `marks`를 select한다. 재실행 안전 |
| `012_school_year.sql` | 학급의 학년도(2026-11-29): `class_codes.school_year int not null` — 학급 코드에는 만료가 없어, 내년 3월에 올해 코드로 검사하면 진급한 아이가 지난 학년 양식으로 검사되고 중복 신청 경고가 작년 반과 올해 반을 같은 학급으로 본다. 지난 학년도 학급은 새 검사를 막고 결과 보기는 둔다. 경계는 **한국 시각 3월 1일**(1~2월은 앞 해 학년도, 사용자 확정 2026-11-29). 기존 행은 `coalesce(applied_at, created_at)`로 채우고, 새 행은 기본값이 그 순간의 학년도를 넣는다 — 배포 전 옛 코드가 만드는 학급도 올바른 값을 받는다. 끝에 `notify pgrst, 'reload schema'`. **코드 배포보다 먼저 실행할 것.** 재실행 안전 |
| `013_teacher_accounts.sql` | 선생님 페이지(2026-11-29): `class_codes.applicant_role`(`homeroom` 담임 / `basic` 기초학습 담당, 기본 담임) · `class_codes.apply_batch uuid`(한 신청서로 들어온 여러 반 — 승인은 묶음 단위) · `class_codes.teacher_email`을 소문자로 정리(로그인 아이디가 이메일 — 세션에 복사된 값은 검사 당시 기록이라 두고) · 선생님 계정 `teacher_accounts(email PK 소문자, password_hash, password_ver, consented_at)`(RLS) · 비밀번호 정하기·찾기 링크 `teacher_links(token_hash PK = sha256, email, purpose setup/reset, expires_at, used_at)`(RLS) · 링크 소진과 비밀번호 저장을 한 트랜잭션으로 하는 `consume_teacher_link`(실행 권한 회수, `search_path` 고정). 계정은 학급을 갖지 않는다 — 학급은 `teacher_email`로 찾는다(이메일 하나 = 반 여러 개). 로그인 잠금은 새 테이블 없이 `login_attempts`에 `teacher:<이메일>\|<IP>` 키로 — IP만으로 잠그면 학교 전체가 잠긴다. **코드 배포보다 먼저 실행할 것.** 재실행 안전 |
| `014_class_notices.sql` | 학급 완료 알림(2026-12-15): `class_codes.tested_notice_term`(명단 전원 제출, 2026-12-28부터 스캔본까지 → 관리자 메일을 보낸 학기) · `class_codes.scored_notice_term`(전원 채점 완료 → 선생님 메일을 보낸 학기). 값은 학기 열쇠 `2026-2`, 조건부 update로 학기마다 한 통(`lib/class-notice`). 코드와 실행 순서 무관(없으면 알림만 건너뛴다). 재실행 안전 |

적용 방법은 [../README.md](../README.md)와 루트 README 셋업 절 참고 — **Supabase CLI를 쓰지 않고
SQL Editor에서 위→아래로 한 번에 실행한다.**

## 실행 이력이 없다는 것의 의미

마이그레이션 러너가 없으므로 "어디까지 적용됐는지"를 DB가 기억하지 못한다. 여기서 두 가지가 따라온다.

- **이미 실행한 파일을 고쳐도 기존 DB에는 반영될 길이 없다.** 스키마를 바꾸려면 `001_init.sql`을
  편집하는 것이 아니라 새 파일을 추가하고, 운영 DB에 그 파일을 직접 실행해야 한다.
- `001_init.sql`은 `create table`이라 **재실행 안전하지 않다.** 이미 데이터가 든 DB에 다시 돌리면
  이름 충돌로 실패한다(그래서 새 프로젝트에서만 쓴다). 새로 추가하는 파일은 재실행 안전하게
  쓰거나 파일 상단에 파괴 여부를 명시할 것.

## 이 파일이 담고 있는 결정들

- **순서가 곧 제약이다.** `class_codes`를 먼저 만든다 — `sessions`가 참조하기 때문이다.
- **삭제 정책이 두 종류다.** `sessions.class_code_id`는 `on delete restrict`(세션이 남아 있는 동안
  학급 코드를 못 지운다 — 검사 기록의 학급 출처가 사라지지 않도록), 세션에 딸린
  녹음·쓰기·채점 테이블은 `on delete cascade`(세션 파기 한 번으로 함께 사라지도록).
  파기 절차가 "세션 먼저, 코드 나중"인 순서 의존은 여기서 나온다.
- **학급 정보는 세션에 비정규화 복사한다.** 코드를 나중에 고쳐도 이미 만든 세션은 검사 당시 값을
  유지해야 하는 임상 기록이라서다.
- **RLS는 정책을 만들지 않는 방식으로 건다.** `enable row level security`만 걸고 정책이 없으면
  anon은 전면 차단이다 — 모든 접근이 서버 라우트의 service role을 지나게 된다.
  새 테이블을 추가하면 **RLS 활성화를 빠뜨리지 말 것**(정책을 안 쓰는 설계라 눈에 안 띈다).
- **`sentence_scores`에는 두 종류의 점수가 섞인다** — 문장 읽기유창성(`rs..`, 관리자 채점)과
  문장 쓰기(`sw..`, G2에서 검사 중 수집 · 스캔본 방식이면 관리자 채점). 모양이 같아 테이블을 공유하며, 그 대가로 관리자 채점
  저장이 삭제 범위를 `rs..`로 한정해야 한다(`lib/db.ts`의 `saveScores`). 문장 읽기의 **읽은 시간**은
  이 테이블이 아니라 `sentence_times`(005)에 있다 — 녹음 없는 문장의 시간(제한 시간 고정)은 저장하지 않고
  채점할 때 파생한다(`lib/scoring.ts`의 `unrecordedTimes`).
- **`login_attempts`가 DB에 있는 이유**는 서버리스 때문이다 — 인메모리 카운터는 인스턴스마다
  초기화돼 무차별 대입 방어 구실을 못 한다. `record_login_failure`를 SQL 함수로 둔 것도
  read-then-write 경쟁조건을 없애기 위해서고, 잠금 만료 후 첫 실패에서 카운트를 1로 리셋하는
  줄이 핵심이다 — 없으면 오답 1회로 잠금이 무한 연장돼 공격자가 10분당 요청 1건으로 관리자
  로그인을 봉쇄할 수 있다. 함수는 `public`·`anon`·`authenticated`의 실행 권한을 회수하고
  `search_path`를 고정해 둔다.
- **인덱스는 조회 패턴을 보고 직접 만든다.** Postgres는 FK 참조 측에 인덱스를 자동 생성하지 않는다.
  `sessions(class_code_id, child_no)` 복합 하나로 아동 번호 중복 확인(공개 API가 아동마다 호출)과
  코드별 세션 수 집계·`restrict` 검사를 함께 커버한다.

## 함께 봐야 할 곳

스키마를 바꾸면 `lib/db.ts`의 행 타입(`SessionRow` 등)과 `SESSION_COLS`도 같은 커밋에서 갱신한다.
`guardian_consented_at`처럼 나중에 추가된 컬럼은 도입 전 수집분이 `null`일 수 있다는 점을
읽는 쪽이 감당해야 한다.
