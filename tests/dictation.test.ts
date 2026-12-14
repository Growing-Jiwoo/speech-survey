// 선생님 페이지 받아쓰기 문항 — 역할별로 볼 수 있는 학년(담당자 확정 2026-12-08)과 두 라우트의 권한 검사.
// 문항 글자는 적지 않는다(저장소 공개) — 기대값은 양식 배열에서 꺼낸다.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/db', () => ({
  findTeacherAccount: vi.fn(),
  teacherClasses: vi.fn(),
}))
vi.mock('@/lib/env', () => ({ env: () => 'secret' }))

import { createTeacherToken, TEACHER_COOKIE } from '@/lib/auth'
import * as db from '@/lib/db'
import { DICTATION_FORM_IDS, dictationGrades, dictationSets, type DictationClass } from '@/lib/dictation'
import { FORMS, writingPrompts } from '@/lib/forms'
import { G1 } from '@/lib/forms/g1'
import { G1S2 } from '@/lib/forms/g1s2'
import { G2S2 } from '@/lib/forms/g2s2'
import { dictationSetLabel, termOf } from '@/lib/format'
import { wrapText } from '@/lib/pdf/dictation'
import { GET as LIST } from '@/app/api/teacher/dictation/route'
import { GET as PDF } from '@/app/api/teacher/dictation.pdf/route'

const EMAIL = 'kim@school.kr'
const NOW_YEAR = termOf(new Date().toISOString()).year
const cls = (grade: number, role: DictationClass['role'] = 'homeroom', past = false): DictationClass => ({ grade, role, past })
const row = (grade: number, role: 'homeroom' | 'basic' = 'homeroom', schoolYear = NOW_YEAR) => ({
  id: '11111111-1111-4111-8111-111111111111', code: 'K7M2P9', school_region: '대구', school_id: 'S1', school_name: '예시초',
  grade, class_no: 2, teacher_name: '김서연', teacher_phone: null, teacher_email: EMAIL, created_at: '2026-09-01T00:00:00.000Z',
  status: 'active' as const, applied_at: null, apply_seq: 1, school_year: schoolYear, applicant_role: role, apply_batch: null,
})
const get = async (url: string, withLogin = true) => new Request(`http://x${url}`, {
  headers: withLogin ? { cookie: `${TEACHER_COOKIE}=${await createTeacherToken(EMAIL, 1, 'secret')}` } : {},
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.findTeacherAccount).mockResolvedValue({ email: EMAIL, password_hash: 'h', password_ver: 1 })
  vi.mocked(db.teacherClasses).mockResolvedValue([row(1)])
})

describe('볼 수 있는 학년 — 담임은 맡은 학년, 기초학습 담당은 모든 학년', () => {
  it('담임은 맡은 반의 학년만', () => {
    expect(dictationGrades([cls(1)])).toEqual([1])
    expect(dictationGrades([cls(2)])).toEqual([2])
  })
  it('3학년 이상 담임은 2학년 문항 — 2학년 양식으로 검사한다', () => {
    expect(dictationGrades([cls(3)])).toEqual([2])
    expect(dictationGrades([cls(6)])).toEqual([2])
  })
  it('기초학습 담당은 1학년 반만 맡아도 모든 학년', () => {
    expect(dictationGrades([cls(1, 'basic')])).toEqual([1, 2])
  })
  it('지난 학년도 반은 세지 않는다', () => {
    expect(dictationGrades([cls(1, 'basic', true)])).toEqual([])
    expect(dictationGrades([cls(1, 'basic', true), cls(2)])).toEqual([2])
  })
  it('반이 없으면 아무것도 없다', () => {
    expect(dictationSets([])).toEqual([])
  })
})

describe('문항 묶음', () => {
  it('1학기 양식(바뀔 예정)은 내놓지 않는다', () => {
    expect(DICTATION_FORM_IDS).not.toContain(G1.id)
    expect(dictationSets([cls(1, 'basic')]).map(s => s.formId)).toEqual([G1S2.id, G2S2.id])
  })
  it('문항은 기록지 칸 번호 순서(writingPrompts) 그대로', () => {
    const [s] = dictationSets([cls(1)])
    expect(s).toMatchObject({ grade: 1, semester: 2, kind: G1S2.writing.kind })
    expect(s.items).toEqual(writingPrompts(FORMS.find(f => f.id === G1S2.id)!))
  })
})

describe('GET /api/teacher/dictation', () => {
  it('로그인이 없으면 401', async () => {
    expect((await LIST(await get('/api/teacher/dictation', false))).status).toBe(401)
  })
  it('1학년 담임에게는 1학년 문항만, 캐시 금지', async () => {
    const res = await LIST(await get('/api/teacher/dictation'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { sets } = await res.json() as { sets: { formId: string }[] }
    expect(sets.map(s => s.formId)).toEqual([G1S2.id])
  })
})

describe('GET /api/teacher/dictation.pdf', () => {
  it('맡은 학년이면 PDF', async () => {
    const res = await PDF(await get(`/api/teacher/dictation.pdf?form=${G1S2.id}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toContain(encodeURIComponent('1학년 2학기'))
    expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
  })
  it('[REGRESSION] 맡지 않은 학년은 주소를 바꿔도 403', async () => {
    expect((await PDF(await get(`/api/teacher/dictation.pdf?form=${G2S2.id}`))).status).toBe(403)
  })
  it('내놓지 않는 1학기 양식도 403', async () => {
    vi.mocked(db.teacherClasses).mockResolvedValue([row(1, 'basic')])
    expect((await PDF(await get(`/api/teacher/dictation.pdf?form=${G1.id}`))).status).toBe(403)
  })
  it('로그인이 없으면 401', async () => {
    expect((await PDF(await get(`/api/teacher/dictation.pdf?form=${G1S2.id}`, false))).status).toBe(401)
  })
})

describe('PDF 줄 나누기', () => {
  // 글자 폭이 글자 수인 가짜 글꼴 — 폭 10이면 10글자까지
  const font = { widthOfTextAtSize: (s: string) => [...s].length } as never
  it('띄어쓰기에서 나눈다', () => {
    expect(wrapText('가나다 라마바 사아자', font, 1, 7)).toEqual(['가나다 라마바', '사아자'])
  })
  it('폭보다 긴 낱말은 글자에서 나눈다', () => {
    expect(wrapText('가나다라마바', font, 1, 4)).toEqual(['가나다라', '마바'])
  })
})

describe('받아쓰기 문항 이름 — 담당자 요청(2026-12-13 사용자 전달): 「2학년 이상」이 아니라 「2학년」', () => {
  it('학년·학기를 「N학년 N학기」로 적는다 — 2학년용 양식(3학년 이상 반도 쓴다)도 「2학년」', () => {
    expect(dictationSetLabel({ grade: 1, semester: 2 })).toBe('1학년 2학기')
    expect(dictationSetLabel({ grade: 2, semester: 2 })).toBe('2학년 2학기')
    expect(dictationSetLabel({ grade: 2, semester: 1 })).not.toContain('이상')
  })
})
