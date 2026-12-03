import { describe, it, expect } from 'vitest'
import {
  sessionCreateSchema, sessionCreateDirectSchema, sessionCreateFromRosterSchema,
  phoneSchema, classCodeSchema, childNoSchema, classCodeCreateSchema,
  classCodeEmailSchema, resultsRequestSchema,
  applySchema, rosterChildSchema,
} from '@/lib/schema'
import { z } from 'zod'

describe('sessionCreateSchema — 코드 기반 (스펙 2026-08-13)', () => {
  const VALID = { code: 'K7M2P9', childNo: 3, name: '김도연', gender: '남', birthYmd: '190101' }
  it('유효 입력 통과 + 코드 대문자 정규화', () => {
    const d = sessionCreateSchema.parse({ ...VALID, code: 'k7m2p9' })
    expect(d.code).toBe('K7M2P9')
  })
  it('학급 정보 필드는 스키마에 없다 — 보내도 벗겨진다', () => {
    const d = sessionCreateSchema.parse({ ...VALID, schoolName: '위조초', grade: 6 })
    expect(d).not.toHaveProperty('schoolName')
    expect(d).not.toHaveProperty('grade')
  })
})

// Task 13 코드리뷰 후속(2026-08-18) — 유니온의 순서 의존성을 스키마 레벨에서 직접 고정한다.
// 라우트 테스트만으로는 재정렬 사고가 나도 "gender: 남→여" 같은 무의미한 diff로만 드러난다.
describe('sessionCreateSchema — 유니온(명단 모드/직접 입력) 불변식', () => {
  const ROSTER_BODY = { fromRoster: true as const, code: 'K7M2P9', childNo: 3 }
  const DIRECT_BODY = { code: 'K7M2P9', childNo: 3, name: '김도연', gender: '남', birthYmd: '190101' }

  it('명단 모드 바디는 통과하고, 함께 실은 name/gender/birthYmd는 벗겨진다', () => {
    const d = sessionCreateSchema.parse({ ...ROSTER_BODY, name: '위조', gender: '여', birthYmd: '000101' })
    expect(d).toEqual({ fromRoster: true, code: 'K7M2P9', childNo: 3 })
  })
  it('fromRoster 없는 명단-모양 바디(이름 등 없이 code/childNo만)는 거부된다', () => {
    // sessionCreateFromRosterSchema 쪽에서는 당연히 막히고, direct 쪽은 name 등 필수 필드가
    // 없어 막힌다 — 어느 쪽으로도 새지 않는지가 요점이다.
    expect(sessionCreateSchema.safeParse({ code: 'K7M2P9', childNo: 3 }).success).toBe(false)
  })
  it('[REGRESSION] fromRoster:true는 direct 스키마를 절대 통과할 수 없다 — 유니온 순서를 뒤집어도', () => {
    expect(sessionCreateDirectSchema.safeParse(ROSTER_BODY).success).toBe(false)
    // 순서를 반대로 둔 유니온이라도(재정렬 사고 재현) 위조 신원이 direct로 새지 않아야 한다.
    const reordered = z.union([sessionCreateDirectSchema, sessionCreateFromRosterSchema])
    const d = reordered.parse({ ...ROSTER_BODY, name: '위조', gender: '여', birthYmd: '000101' })
    expect(d).toEqual({ fromRoster: true, code: 'K7M2P9', childNo: 3 })
  })
  it('옛 화면이 실어 보낸 guardianConsent는 통과하되 벗겨진다 — 검사할 때 동의를 받지 않는다(담당자 요청 2026-10-22)', () => {
    expect(sessionCreateSchema.parse({ ...ROSTER_BODY, guardianConsent: true })).toEqual({ fromRoster: true, code: 'K7M2P9', childNo: 3 })
    expect(sessionCreateSchema.parse({ ...DIRECT_BODY, guardianConsent: true })).not.toHaveProperty('guardianConsent')
  })
  it('직접 입력 바디는 그대로 direct 스키마로 통과한다(회귀 방지)', () => {
    const d = sessionCreateSchema.parse(DIRECT_BODY)
    expect(d).toMatchObject({ name: '김도연', gender: '남', birthYmd: '190101' })
  })
})

describe('전화번호 정규화 — 하이픈 제거 저장 (사용자 확정 2026-08-13)', () => {
  it('하이픈 있는 입력이 통과하고 파싱 결과에서 하이픈이 빠진다', () => {
    expect(phoneSchema.parse('010-1234-5678')).toBe('01012345678')
    expect(phoneSchema.parse('01012345678')).toBe('01012345678')
  })
  it('형식이 틀리면 거부', () => {
    expect(phoneSchema.safeParse('12-3456-7890').success).toBe(false)
    expect(phoneSchema.safeParse('010-12-5678').success).toBe(false)
  })
})

describe('classCodeSchema — 6자리 학급 코드', () => {
  it('소문자·양끝 공백은 대문자로 정규화된다', () => {
    expect(classCodeSchema.parse(' k7m2p9 ')).toBe('K7M2P9')
  })
  it('혼동 문자(0·O·1·I·L)는 거부', () => {
    for (const c of ['K7M2P0', 'K7M2PO', 'K7M2P1', 'K7M2PI', 'K7M2PL'])
      expect(classCodeSchema.safeParse(c).success).toBe(false)
  })
  it('6자가 아니면 거부', () => {
    expect(classCodeSchema.safeParse('K7M2P').success).toBe(false)
    expect(classCodeSchema.safeParse('K7M2P9A').success).toBe(false)
  })
})

describe('childNoSchema — 아동 번호 1~99', () => {
  it('경계값', () => {
    expect(childNoSchema.safeParse(1).success).toBe(true)
    expect(childNoSchema.safeParse(99).success).toBe(true)
    expect(childNoSchema.safeParse(0).success).toBe(false)
    expect(childNoSchema.safeParse(100).success).toBe(false)
    expect(childNoSchema.safeParse(1.5).success).toBe(false)
  })
})

describe('classCodeCreateSchema — 학급 코드 발급 폼(이메일 필수, 사용자 확정 2026-09-22)', () => {
  const VALID_CODE_FORM = {
    region: '서울특별시교육청', schoolId: 'B000002295', schoolName: '서울신구초등학교',
    grade: 1, classNo: 2, teacherName: '김담임',
    teacherPhone: '010-1234-5678', teacherEmail: 't@school.kr',
  }
  it('유효 입력 통과 + 전화 하이픈 제거 + 이메일 trim', () => {
    const d = classCodeCreateSchema.parse({ ...VALID_CODE_FORM, teacherEmail: '  t@school.kr ' })
    expect(d.teacherPhone).toBe('01012345678')
    expect(d.teacherEmail).toBe('t@school.kr')
  })
  it('[REGRESSION] 이메일이 비면 거부 — 결과지 링크가 이 주소로만 가므로 전화만으로는 발급할 수 없다', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, teacherEmail: '' }).success).toBe(false)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, teacherPhone: '', teacherEmail: '' }).success).toBe(false)
  })
  it('전화는 선택 — 비어도 통과', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, teacherPhone: '' }).success).toBe(true)
  })
  it('전화 형식이 틀리면 거부', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, teacherPhone: '12345' }).success).toBe(false)
  })
  // classNo/grade는 `sessionCreateSchema`에서 빠지면서(학급 정보를 서버가 코드에서 복사하도록
  // 바뀜) zod 레벨 테스트가 여기밖에 안 남았다 — 여전히 살아 있는 코드라 여기서 보강한다.
  it('classNo: 0(단일학급·반 없음)은 통과, 범위 밖은 거부', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, classNo: 0 }).success).toBe(true)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, classNo: -1 }).success).toBe(false)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, classNo: 100 }).success).toBe(false)
  })
  it('grade 경계값 — 1·6은 통과, 0·7은 거부', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, grade: 1 }).success).toBe(true)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, grade: 6 }).success).toBe(true)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, grade: 0 }).success).toBe(false)
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, grade: 7 }).success).toBe(false)
  })
  it('teacherEmail 형식이 틀리면 거부', () => {
    expect(classCodeCreateSchema.safeParse({ ...VALID_CODE_FORM, teacherEmail: 'not-an-email' }).success).toBe(false)
  })
})

describe('classCodeEmailSchema — 관리자 이메일 수정 바디', () => {
  it('이메일 하나만 받고 trim한다', () => {
    expect(classCodeEmailSchema.parse({ teacherEmail: ' a@b.kr ' })).toEqual({ teacherEmail: 'a@b.kr' })
  })
  it('형식이 틀리거나 비면 거부', () => {
    expect(classCodeEmailSchema.safeParse({ teacherEmail: '' }).success).toBe(false)
    expect(classCodeEmailSchema.safeParse({ teacherEmail: 'nope' }).success).toBe(false)
  })
  it('[REGRESSION] 다른 필드는 걷어낸다 — 학급 정보 변경 경로가 되면 안 된다', () => {
    const d = classCodeEmailSchema.parse({ teacherEmail: 'a@b.kr', grade: 6, schoolName: '위조' })
    expect(d).toEqual({ teacherEmail: 'a@b.kr' })
  })
})

describe('resultsRequestSchema — 결과지 링크 요청', () => {
  it('코드만 받고 대문자 정규화 — 버튼 종류(purpose)가 없으면 결과지다(옛 화면)', () => {
    expect(resultsRequestSchema.parse({ code: ' test24 ' })).toEqual({ code: 'TEST24', purpose: 'results' })
    expect(resultsRequestSchema.parse({ code: 'TEST24', purpose: 'scan' })).toEqual({ code: 'TEST24', purpose: 'scan' })
  })
  it('형식 밖 코드는 거부', () => {
    expect(resultsRequestSchema.safeParse({ code: 'TEST2' }).success).toBe(false)
  })
})

describe('rosterChildSchema — 명단 한 줄', () => {
  const ok = { childNo: 1, name: '김서아', gender: '여', birthYmd: '190304' }
  it('정상 행을 통과시킨다', () => {
    expect(rosterChildSchema.safeParse(ok).success).toBe(true)
  })
  it.each([
    ['번호 0', { ...ok, childNo: 0 }],
    ['번호 100', { ...ok, childNo: 100 }],
    ['이름에 숫자', { ...ok, name: '김서아1' }],
    ['성별 남자(정규화 전 값)', { ...ok, gender: '남자' }],
    ['생년월일 8자리', { ...ok, birthYmd: '20190304' }],
  ])('%s 는 거부한다', (_label, bad) => {
    expect(rosterChildSchema.safeParse(bad).success).toBe(false)
  })
})

describe('applySchema — 신청 폼', () => {
  const base = {
    region: '서울특별시교육청', schoolId: 'S001', schoolName: '서울예시초',
    grade: 1, classNo: 2, teacherName: '김담임',
    teacherPhone: '', teacherEmail: 'teacher@school.kr',
    roster: [
      { childNo: 1, name: '김서아', gender: '여', birthYmd: '190304' },
      { childNo: 2, name: '이도윤', gender: '남', birthYmd: '190122' },
    ],
  }
  it('정상 신청을 통과시킨다', () => {
    expect(applySchema.safeParse(base).success).toBe(true)
  })
  it('이메일이 없으면 거부한다 — 승인 메일이 유일한 코드 전달 경로다', () => {
    expect(applySchema.safeParse({ ...base, teacherEmail: '' }).success).toBe(false)
  })
  it('신청은 1~6학년을 받는다 — 3학년 이상은 2학년 기준(담당자 확정 2026-11-29), 범위 밖은 거부', () => {
    for (const grade of [1, 2, 3, 6]) expect(applySchema.safeParse({ ...base, grade }).success).toBe(true)
    for (const grade of [0, 7]) expect(applySchema.safeParse({ ...base, grade }).success).toBe(false)
    expect(classCodeCreateSchema.safeParse({ ...base, grade: 6 }).success).toBe(true)
  })
  it('학교 ID는 20자까지 — 공개 라우트로 임의 길이 문자열이 DB에 실리지 않게', () => {
    expect(applySchema.safeParse({ ...base, schoolId: 'B000002497' }).success).toBe(true)
    expect(applySchema.safeParse({ ...base, schoolId: 'x'.repeat(21) }).success).toBe(false)
  })
  it('이메일 앞뒤 공백은 trim 후 통과한다 — 엑셀·메일 클라이언트 붙여넣기 대비', () => {
    const r = applySchema.safeParse({ ...base, teacherEmail: '  teacher@school.kr  ' })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.teacherEmail).toBe('teacher@school.kr')
  })
  it('명단이 비면 거부한다', () => {
    expect(applySchema.safeParse({ ...base, roster: [] }).success).toBe(false)
  })
  it('명단 100행은 거부한다 (child_no 범위 99와 일치)', () => {
    const roster = Array.from({ length: 100 }, (_, i) =>
      ({ childNo: i + 1, name: '김서아', gender: '여', birthYmd: '190304' }))
    expect(applySchema.safeParse({ ...base, roster }).success).toBe(false)
  })
  it('[REGRESSION] 같은 번호가 두 번 있으면 거부한다', () => {
    const dup = { ...base, roster: [base.roster[0], { ...base.roster[1], childNo: 1 }] }
    expect(applySchema.safeParse(dup).success).toBe(false)
  })
})
