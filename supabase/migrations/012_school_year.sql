-- ════════════════════════════════════════════════════════════════════
-- 012: 학급의 학년도 — class_codes.school_year (2026-11-29)
-- 계획: docs/superpowers/plans/2026-11-29-teacher-page-rollout.md 2.9
--
-- 왜: 학급 코드에는 만료가 없다. 내년 3월에 올해 코드로 검사하면 진급한 아이가 지난 학년 양식으로 검사되고, 관리자 화면의
-- 중복 신청 경고(PendingApplications sameClassCodes)가 올해 1학년 2반과 내년 1학년 2반을 같은 학급으로 본다.
-- 지난 학년도 학급은 새 검사를 막고 결과 보기는 둔다(사용자 확정 2026-11-29 — 담당자 회신 아님. 담당자에게 보낸 자료에
-- 「새 학년도 신청은 3월」로 적었고 이의가 없었다).
--
-- 학년도 경계는 3월 1일(한국 시각) — 사용자 확정(2026-11-29, 학교 학년도 그대로). 1~2월은 앞 해 학년도다.
-- 기존 행은 신청 시각(직접 발급이면 발급 시각)으로 채운다. 새 행은 기본값이 그 순간의 학년도를 넣는다 — 이 SQL과 코드
-- 배포 사이에 옛 코드가 만드는 학급도 올바른 값을 받는다.
--
-- ⚠️ 적용 순서: **이 SQL을 코드 배포보다 먼저 실행할 것.** 새 코드는 학급 코드를 읽는 모든 곳에서 이 컬럼을 select한다.
-- 컬럼만 먼저 있는 것은 무해하다(지금 코드는 이 컬럼을 모르고, insert는 기본값이 채운다).
-- 재실행 안전: 컬럼은 있으면 건너뛰고, 채우기는 null인 행만.
-- ════════════════════════════════════════════════════════════════════

alter table class_codes add column if not exists school_year int;

-- 기존 행 — 한국 시각에서 두 달을 빼면 3월 → 1월(같은 해), 2월 → 앞 해 12월이 된다.
update class_codes
set school_year = extract(year from (coalesce(applied_at, created_at) at time zone 'Asia/Seoul') - interval '2 months')::int
where school_year is null;

alter table class_codes alter column school_year
  set default extract(year from (now() at time zone 'Asia/Seoul') - interval '2 months')::int;
alter table class_codes alter column school_year set not null;

-- PostgREST 스키마 캐시를 바로 갱신한다(006 참고 — 없으면 수 분간 새 컬럼 조회가 500).
notify pgrst, 'reload schema';
