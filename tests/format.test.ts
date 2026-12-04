import { describe, it, expect } from 'vitest'
import { approvalNoticeText, birthLabel, classLabel, contactLabel, fmtDuration, gradeClassLabel, pad2, reportDateLabel, semesterOf, sheetDateLabel, deleteRetestNote,
  parseTermKey, termKey, termKeyOf, termLabel, termOf, pastSchoolYear, gradeNotice, APPLY_GRADE_OPTIONS } from '@/lib/format'
import { APPLY_CHECKS, CONSENT_NOTICE, RETENTION_LABEL, SURVEY_NOTICE } from '@/lib/consent'

describe('fmtDuration — 초 → m:ss (미상은 —)', () => {
  it('정상 값', () => {
    expect(fmtDuration(0)).toBe('0:00')
    expect(fmtDuration(5)).toBe('0:05')
    expect(fmtDuration(65)).toBe('1:05')
    expect(fmtDuration(599.9)).toBe('9:59') // 내림 — 반올림으로 초가 60이 되지 않게
  })
  it('null·NaN·음수·Infinity는 — (길이 미상 표기)', () => {
    expect(fmtDuration(null)).toBe('—')
    expect(fmtDuration(undefined)).toBe('—')
    expect(fmtDuration(Number.NaN)).toBe('—')
    expect(fmtDuration(-1)).toBe('—')
    expect(fmtDuration(Number.POSITIVE_INFINITY)).toBe('—')
  })
})

describe('pad2', () => {
  it('두 자리 0 패딩', () => {
    expect(pad2(3)).toBe('03')
    expect(pad2(12)).toBe('12')
  })
})

describe('classLabel (결과지 머리글의 풀어 쓴 학급)', () => {
  it('일반 학급은 「1학년 2반」, 단일학급은 「1학년 단일학급」', () => {
    expect(classLabel(1, 2)).toBe('1학년 2반')
    expect(classLabel(2, 0)).toBe('2학년 단일학급')
  })
})

describe('gradeClassLabel (학년·반 표기)', () => {
  it('일반 학급은 "학년-반"', () => {
    expect(gradeClassLabel(1, 3)).toBe('1-3')
    expect(gradeClassLabel(6, 12)).toBe('6-12')
  })
  it('반 0은 단일학급(반 없음)을 뜻한다', () => {
    expect(gradeClassLabel(1, 0)).toBe('1학년 단일학급')
  })
})

describe('contactLabel (담임 연락처 표기)', () => {
  it('전화·이메일이 모두 있으면 함께 보여준다', () => {
    expect(contactLabel('010-1234-5678', 'a@b.com')).toBe('010-1234-5678 · a@b.com')
  })
  it('하나만 있으면 그것만 보여준다', () => {
    expect(contactLabel('010-1234-5678', null)).toBe('010-1234-5678')
    expect(contactLabel(null, 'a@b.com')).toBe('a@b.com')
  })
  it('아무것도 없으면 안내 문구', () => {
    expect(contactLabel(null, null)).toBe('연락처 없음')
    expect(contactLabel('', '')).toBe('연락처 없음')
  })
})

describe('sheetDateLabel (검사일 표기)', () => {
  it('서버 타임존과 무관하게 KST 기준 날짜를 낸다', () => {
    // 08:00 KST 검사 = 전날 23:00 UTC. 타임존을 고정하지 않으면 UTC 서버에서 하루 전으로 찍힌다.
    expect(sheetDateLabel('2026-08-06T23:00:00.000Z')).toBe('2026. 8. 7.')
    // KST 자정 직전
    expect(sheetDateLabel('2026-08-07T14:59:00.000Z')).toBe('2026. 8. 7.')
    // KST 자정 직후 → 다음 날
    expect(sheetDateLabel('2026-08-07T15:00:00.000Z')).toBe('2026. 8. 8.')
  })
})

describe('reportDateLabel / birthLabel / semesterOf — 결과보고서 표기', () => {
  it('검사일은 KST 기준, 월·일 두 자리 (담당자 양식 2026-09-28)', () => {
    expect(reportDateLabel('2026-09-19T01:00:00.000Z')).toBe('2026. 09. 19.')
    // KST 자정 직전·직후 — UTC로 자르면 하루가 밀린다
    expect(reportDateLabel('2026-08-07T14:59:00.000Z')).toBe('2026. 08. 07.')
    expect(reportDateLabel('2026-08-07T15:00:00.000Z')).toBe('2026. 08. 08.')
  })
  it('생년월일 YYMMDD → 2019. 03. 15. (세기는 20으로 고정)', () => {
    expect(birthLabel('190315')).toBe('2019. 03. 15.')
    expect(birthLabel('2019-03-15')).toBe('2019-03-15')   // 저장형이 아니면 손대지 않는다
  })
  // 사용자 확정(2026-09-28) — 담당자 회신 아님. 학기별 양식이 생기면 이 규칙은 없어져야 한다.
  it('학기: 3~8월 → 1학기, 9~2월 → 2학기 (KST)', () => {
    expect(semesterOf('2026-03-02T01:00:00.000Z')).toBe(1)
    expect(semesterOf('2026-08-31T01:00:00.000Z')).toBe(1)
    expect(semesterOf('2026-09-01T01:00:00.000Z')).toBe(2)
    expect(semesterOf('2027-02-27T01:00:00.000Z')).toBe(2)
    expect(semesterOf('2026-08-31T15:00:00.000Z')).toBe(2)   // KST 9월 1일 00:00
  })
})

// 사용자 확정(2026-11-05) — 담당자 회신 아님. 학기 경계는 semesterOf(담당자 확정 2026-10-20) 그대로다.
describe('pastSchoolYear — 지난 학년도 학급(migration 012)', () => {
  it('학년도는 한국 시각 3월 1일에 바뀐다 — 2월까지는 앞 해 학년도 학급으로 검사한다', () => {
    expect(pastSchoolYear(2026, '2027-02-28T14:59:59.000Z')).toBe(false)  // KST 2/28 23:59
    expect(pastSchoolYear(2026, '2027-02-28T15:00:00.000Z')).toBe(true)   // KST 3/1 00:00
    expect(pastSchoolYear(2027, '2027-03-02T00:00:00.000Z')).toBe(false)
  })
})

describe('termOf / termKey / termLabel — 학기 구분', () => {
  it('3~8월은 그해 1학기, 9~12월은 그해 2학기, 1·2월은 앞 해 학년도의 2학기 (KST)', () => {
    expect(termOf('2026-03-02T01:00:00.000Z')).toEqual({ year: 2026, semester: 1 })
    expect(termOf('2026-08-31T01:00:00.000Z')).toEqual({ year: 2026, semester: 1 })
    expect(termOf('2026-11-05T01:00:00.000Z')).toEqual({ year: 2026, semester: 2 })
    expect(termOf('2027-01-10T01:00:00.000Z')).toEqual({ year: 2026, semester: 2 })
    expect(termOf('2027-02-28T01:00:00.000Z')).toEqual({ year: 2026, semester: 2 })
    expect(termOf('2027-03-01T01:00:00.000Z')).toEqual({ year: 2027, semester: 1 })
  })
  it('경계는 KST 자정이다 — UTC로 자르면 9월 1일 아침·3월 1일 아침 검사가 앞 학기로 간다', () => {
    expect(termKeyOf('2026-08-31T14:59:00.000Z')).toBe('2026-1')
    expect(termKeyOf('2026-08-31T15:00:00.000Z')).toBe('2026-2')   // KST 9월 1일 00:00
    expect(termKeyOf('2027-02-28T14:59:00.000Z')).toBe('2026-2')
    expect(termKeyOf('2027-02-28T15:00:00.000Z')).toBe('2027-1')   // KST 3월 1일 00:00
    // 1월 1일 KST 새벽(UTC로는 아직 전해 12월 31일)도 같은 학년도다
    expect(termKeyOf('2026-12-31T16:00:00.000Z')).toBe('2026-2')
  })
  it('학기와 양식이 갈리지 않는다 — termOf의 학기는 semesterOf와 같다', () => {
    for (const iso of ['2026-02-28T15:00:00.000Z', '2026-08-31T15:00:00.000Z', '2027-01-01T00:00:00.000Z', '2026-06-15T03:00:00.000Z'])
      expect(termOf(iso).semester).toBe(semesterOf(iso))
  })
  it('열쇠는 글자 순서가 곧 시간 순서다', () => {
    const keys = ['2027-1', '2026-2', '2026-1'].sort()
    expect(keys).toEqual(['2026-1', '2026-2', '2027-1'])
  })
  it('열쇠 읽기 — 형식이 아니면 null', () => {
    expect(parseTermKey('2026-2')).toEqual({ year: 2026, semester: 2 })
    expect(parseTermKey('2026-3')).toBeNull()
    expect(parseTermKey('26-1')).toBeNull()
    expect(parseTermKey('2026-1x')).toBeNull()
    expect(termKey({ year: 2026, semester: 1 })).toBe('2026-1')
  })
  it('표기 — 풀어 쓴 꼴과 좁은 칸 꼴', () => {
    expect(termLabel('2026-2')).toBe('2026학년도 2학기')
    expect(termLabel({ year: 2027, semester: 1 }, { short: true })).toBe('2027-1학기')
    expect(termLabel('잘못된 값')).toBe('잘못된 값')
  })
})

describe('approvalNoticeText', () => {
  const V = { teacherName: '김선생', schoolName: '서울가곡초등학교', classes: [{ grade: 1, classNo: 3, code: 'SGT2E4' }],
    surveyUrl: 'https://x.kr', writings: [{ semester: 2 as const, kind: 'word' as const, items: ['가가', '나나'] }] }

  it('교사·학교·학급·코드·검사 주소와 시작 안내를 모두 담는다', () => {
    const t = approvalNoticeText(V)
    expect(t).toContain('김선생 선생님')
    expect(t).toContain('서울가곡초등학교 1-3')
    expect(t).toContain('학급 코드: SGT2E4')
    expect(t).toContain('선생님 페이지: https://x.kr/teacher')
    expect(t).toContain('https://x.kr 에 접속해 학급 코드를 입력')
    expect(t).toContain('1. [기록지 인쇄]')
  })

  it('여러 반(기초학습 담당)은 반마다 코드를, 쓰기 과제가 둘이면 문항을 과제마다 싣는다', () => {
    const t = approvalNoticeText({ ...V,
      classes: [{ grade: 1, classNo: 2, code: 'AAA222' }, { grade: 2, classNo: 1, code: 'BBB333' }],
      writings: [{ semester: 2, kind: 'word', items: ['가가'] }, { semester: 2, kind: 'sentence', items: ['나나 다다'] }] })
    expect(t).toContain('서울가곡초등학교 1-2, 2-1 학급의 읽기 선별검사 신청을 확인했습니다.')
    expect(t).toContain('- 1-2: AAA222'); expect(t).toContain('- 2-1: BBB333')
    expect(t).toContain('1학년 반의 받아쓰기는 아래 낱말로'); expect(t).toContain('2학년 이상 반의 받아쓰기는 아래 문장으로')
    expect(t).toContain('화면에 나오는 낱말이나 문장을')
  })

  it('[REGRESSION] 평문에는 비밀번호 링크가 없다 — 카톡·문자로 퍼진다(체크리스트 3.20)', () => {
    expect(approvalNoticeText(V)).not.toContain('/teacher/password')
  })

  it('안내를 보관하라고 하고, 학급 코드는 선생님 페이지에서도 볼 수 있다고 말한다(2026-11-29 — 종전에는 재발급 길이 담당자 문의뿐이었다)', () => {
    expect(approvalNoticeText(V)).toContain('보관')
    expect(approvalNoticeText(V)).toContain('학급 코드는 선생님 페이지에서도 확인하실 수 있습니다.')
  })

  it('평문이다 — HTML 태그가 섞이지 않는다(카톡·문자에 그대로 붙인다)', () => {
    expect(approvalNoticeText(V)).not.toMatch(/[<>]/)
  })
})

// 승인 메일에서 뺀 검사 안내는 **신청 화면에 있어야 한다** — 두 곳 다 없으면 교사는 소요
// 시간도 준비물도 모른 채 검사를 시작한다. 상수를 lib으로 옮긴 이유가 이 핀이다.
describe('신청 화면 안내·동의 문구(lib/consent)', () => {
  it('[REGRESSION] 검사 안내가 소요 시간·준비물·녹음 취급·중단 가능을 말한다', () => {
    const all = SURVEY_NOTICE.join(' ')
    expect(all).toContain('약 5분')
    expect(all).toContain('헤드셋 마이크')
    expect(all).toContain('녹음')
    expect(all).toContain('멈출 수 있습니다')
    // 담당자 확정(2026-09-21) — 읽기 자체가 어려운 학생의 경로까지 안내에 넣기로 했다.
    expect(all).toContain('모르겠어요')
    // 담당자 확정(인계 확인 사항 PDF 2026-10-12판 회신 3번) — 「채점에만 씁니다」 → 「채점에만 사용됩니다」
    expect(all).toContain('녹음은 검사를 확인하는 담당자만 듣고, 채점에만 사용됩니다.')
  })

  it('[REGRESSION] 동의 3개 중 하나는 법정대리인 동의 조건이다', () => {
    expect(APPLY_CHECKS).toHaveLength(3)
    // 문구는 「보호자 서면 동의」→「법정대리인의 동의」로 바뀌었다(담당자 확정 2026-09-21).
    // 수단(서면·전자)은 학교가 정하므로 못 박지 않고, **법정대리인 동의**라는 요건만 핀한다.
    expect(APPLY_CHECKS.some(c => c.label.includes('법정대리인의 동의'))).toBe(true)
  })

  it('[REGRESSION] 개인정보 동의는 주체를 밝힌다 — 「선생님의」가 없으면 학생 명단 동의로 읽힌다', () => {
    expect(APPLY_CHECKS[0].label).toContain('선생님의')
  })

  it('[REGRESSION] 보관 기간은 고지 문구와 같은 상수를 쓴다', () => {
    expect(APPLY_CHECKS[0].note).toContain(RETENTION_LABEL)
  })

  it('[REGRESSION] 수집 항목에 쓰기 기록지 이미지(스캔본)가 있다 — 모으는 항목은 고지해야 한다(제15조 제2항)', () => {
    const items = CONSENT_NOTICE.find(n => n.label === '수집 항목')!.value
    expect(items).toContain('쓰기 기록지 이미지')
    expect(items).toContain('음성 녹음')
  })

  it('체크 2번은 화면의 검사 안내를 가리킨다 — 안내를 지우면 가짜 동의가 된다', () => {
    expect(APPLY_CHECKS[1].label).toContain('위 검사 안내')
    expect(SURVEY_NOTICE.length).toBeGreaterThan(0)
  })
})

describe('deleteRetestNote — 검사 기록 삭제 확인 창(담당자 질문 2026-10-24)', () => {
  it('재검사한 아이는 지우는 회차와 남는 회차를 말한다', () => {
    expect(deleteRetestNote({ nth: 1, of: 3 })).toEqual({ target: '1/3회차', kept: '2/3·3/3회차' })
    expect(deleteRetestNote({ nth: 2, of: 2 })).toEqual({ target: '2/2회차', kept: '1/2회차' })
  })
  it('한 번만 검사한 아이는 null — 창이 종전 문구를 쓴다', () => {
    expect(deleteRetestNote(null)).toBeNull()
  })
})

describe('3학년 이상 신청 — 담당자 확정 2026-11-29', () => {
  it('신청서 학년은 1~6학년', () => {
    expect(APPLY_GRADE_OPTIONS.map(o => o.value)).toEqual(['1', '2', '3', '4', '5', '6'])
  })
  it('3학년 이상을 고를 때만 2학년 기준 안내가 나온다(고르기 전 0, 1·2학년은 없음)', () => {
    for (const g of [0, 1, 2]) expect(gradeNotice(g)).toBeNull()
    for (const g of [3, 6]) expect(gradeNotice(g)).toBe('이 검사는 초등학교 1, 2학년용이에요. 3학년 이상 학생은 2학년과 같은 기준으로 결과가 나와요.')
  })
  it('고지 수집 항목은 「교사 성명·연락처」 — 담임이 아닌 선생님도 신청한다', () => {
    const items = CONSENT_NOTICE.find(n => n.label === '수집 항목')!.value
    expect(items).toContain('교사 성명·연락처')
    expect(items).not.toContain('담임교사')
  })
})
