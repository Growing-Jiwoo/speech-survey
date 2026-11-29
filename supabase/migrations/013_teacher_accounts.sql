-- ════════════════════════════════════════════════════════════════════
-- 013: 선생님 페이지 — 계정, 비밀번호 링크, 신청 역할과 묶음 (2026-11-29)
-- 계획: docs/superpowers/plans/2026-11-29-teacher-page-rollout.md 3.1·3.2·3.6·3.7
--
-- 이메일 로그인과 [비밀번호 정하기] 링크는 담당자 확인(2026-11-29 2차 답장). 이메일 하나에 학급 여러 개(기초학습 담당)는
-- 담당자 요청(2026-11-29). 링크 7일·30분, 잠금 5번·10분은 사용자 확정(2026-11-27·29) — 담당자 회신 아님.
--
-- 계정은 학급을 갖지 않는다 — 학급은 class_codes.teacher_email로 찾는다(이메일 하나 = 반 여러 개).
-- 계정 행은 처음 링크를 보낼 때 만든다(승인 메일, 또는 로그인 화면의 「처음 오셨거나 비밀번호를 잊으셨나요?」) —
-- 이미 승인된 학급의 선생님을 한꺼번에 옮기지 않는다(3.2).
-- 로그인 잠금은 새 테이블 없이 login_attempts(001)를 쓴다 — 키를 `teacher:<이메일>|<IP>`로 달리 넣는다(IP만이면 학교 전체가 잠긴다).
--
-- ⚠️ 적용 순서: **이 SQL을 코드 배포보다 먼저 실행할 것.** 새 코드는 학급 코드를 읽을 때 applicant_role·apply_batch를 select한다.
-- 먼저 있는 것은 무해하다(지금 코드는 새 컬럼과 테이블을 모르고, insert는 기본값이 채운다).
-- 재실행 안전: 테이블·컬럼·인덱스는 있으면 건너뛰고, 함수는 create or replace.
-- ════════════════════════════════════════════════════════════════════

-- ── 1. 학급 쪽 ──
-- 신청한 선생님의 역할. homeroom = 담임, basic = 기초학습 담당. 기존 행과 관리자 직접 발급은 담임.
alter table class_codes add column if not exists applicant_role text not null default 'homeroom';
do $$ begin
  alter table class_codes add constraint class_codes_applicant_role_check check (applicant_role in ('homeroom', 'basic'));
exception when duplicate_object then null; end $$;

-- 한 신청서로 함께 들어온 학급 묶음(기초학습 담당이 여러 반을 한 번에). null = 혼자 들어온 학급. 승인은 묶음 단위로 한 번에.
alter table class_codes add column if not exists apply_batch uuid;
create index if not exists class_codes_apply_batch_idx on class_codes(apply_batch) where apply_batch is not null;

-- 로그인 아이디가 이메일이 되므로 소문자로 맞춘다 — 대소문자만 다른 같은 메일이 계정 둘로 갈리지 않게(3.2).
-- 세션에 복사된 teacher_email은 검사 당시 기록이라 건드리지 않는다.
update class_codes set teacher_email = lower(btrim(teacher_email))
where teacher_email is not null and teacher_email <> lower(btrim(teacher_email));
create index if not exists class_codes_teacher_email_idx on class_codes(teacher_email);

-- ── 2. 선생님 계정 ──
create table if not exists teacher_accounts (
  email         text primary key check (email <> '' and email = lower(btrim(email))),
  password_hash text,                          -- null = 아직 비밀번호를 정하지 않음(링크만 받은 상태)
  password_ver  int  not null default 0,       -- 비밀번호를 바꿀 때마다 +1 — 출입증에 실려, 바꾸기 전 출입증을 무효로 한다
  consented_at  timestamptz,                   -- 선생님 정보 고지 동의 시각(3.24 — 쓰는 방식은 그때 정한다)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table teacher_accounts enable row level security;  -- 정책 없음 = anon 전면 차단(001 관례)

-- ── 3. 비밀번호 정하기·찾기 링크 ──
-- 토큰 원문은 메일에만 있고 여기는 sha256 해시만 둔다(DB가 새어도 링크를 만들 수 없게).
-- 링크를 열 때가 아니라 [저장]할 때 소진한다 — 메일 보안 검사기가 링크를 미리 연다.
-- 재발송 간격은 (email, created_at)으로 가장 최근 링크를 보고 정한다(인스턴스 메모리 아님 — 서버리스).
create table if not exists teacher_links (
  token_hash text primary key,
  email      text not null references teacher_accounts(email) on delete cascade,
  purpose    text not null check (purpose in ('setup', 'reset')),  -- setup = 처음(7일), reset = 찾기(30분)
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists teacher_links_email_created_idx on teacher_links(email, created_at desc);
alter table teacher_links enable row level security;

-- 링크 소진 + 비밀번호 저장을 한 트랜잭션으로. 링크가 없거나 만료·사용됐으면 null. 성공하면 그 이메일의 다른 미사용 링크도 무효로 한다.
create or replace function consume_teacher_link(p_token_hash text, p_password_hash text)
returns text language plpgsql as $$
declare v_email text;
begin
  update teacher_links set used_at = now()
  where token_hash = p_token_hash and used_at is null and expires_at > now()
  returning email into v_email;
  if v_email is null then return null; end if;

  update teacher_accounts
  set password_hash = p_password_hash, password_ver = password_ver + 1, updated_at = now()
  where email = v_email;

  update teacher_links set used_at = now() where email = v_email and used_at is null;
  return v_email;
end $$;

-- 하드닝: service role 경유 호출만 허용 + search_path 고정(001 record_login_failure와 같은 이유)
revoke execute on function consume_teacher_link(text, text) from public, anon, authenticated;
alter function consume_teacher_link(text, text) set search_path = public;

-- PostgREST 스키마 캐시를 바로 갱신한다(006 참고).
notify pgrst, 'reload schema';
