import { describe, it, expect, vi, beforeEach } from 'vitest'
import { termOf } from '@/lib/format'

// 학급 완료 알림은 응답 뒤(after)에 돈다 — 여기서는 부르는지만 본다(판정은 tests/class-notice.test.ts)
vi.mock('@/lib/class-notice', () => ({ notifyIfClassDone: vi.fn(), notifyAfterRosterRemoval: vi.fn() }))
vi.mock('next/server', async orig => ({ ...(await orig<typeof import('next/server')>()), after: (f: () => unknown) => { f() } }))
vi.mock('@/lib/db', () => ({
  insertClassCode: vi.fn(),
  listClassCodes: vi.fn().mockResolvedValue([]),
  deleteClassCode: vi.fn().mockResolvedValue('ok'),
  updateClassCodeEmail: vi.fn(),
  approveClassCode: vi.fn(),
  approveApplication: vi.fn(),
  ensureTeacherAccount: vi.fn(),
  insertTeacherLink: vi.fn().mockResolvedValue(undefined),
  listRoster: vi.fn().mockResolvedValue([]),
  listRosterAll: vi.fn().mockResolvedValue([]),
  setRosterRemoved: vi.fn().mockResolvedValue('ok'),
}))
vi.mock('@/lib/mail', () => ({
  approvedMail: vi.fn((v: { teacherName: string; schoolName: string; classes: { code: string }[]; surveyUrl: string }) => ({
    to: '', subject: `승인 — ${v.classes.map(c => c.code).join(',')}`, html: `<p>${v.teacherName} ${v.schoolName} ${v.classes.map(c => c.code).join(',')} ${v.surveyUrl}</p>`,
  })),
  sendMail: vi.fn(),
}))

import { GET, POST } from '@/app/api/admin/codes/route'
import { DELETE, PATCH } from '@/app/api/admin/codes/[id]/route'
import { POST as APPROVE } from '@/app/api/admin/codes/[id]/approve/route'
import { GET as ROSTER, PATCH as ROSTER_PATCH } from '@/app/api/admin/codes/[id]/roster/route'
import * as db from '@/lib/db'
import * as mail from '@/lib/mail'
import { formFor, writingPrompts } from '@/lib/forms'

const ROW = {
  id: '11111111-1111-1111-1111-111111111111', code: 'K7M2P9',
  school_region: '서울특별시교육청', school_id: 'B000002295', school_name: '서울신구초등학교',
  grade: 1, class_no: 2, teacher_name: '김담임',
  teacher_phone: '01012345678', teacher_email: null,
  created_at: '2026-08-13T00:00:00.000Z',
  status: 'active' as const, applied_at: null, apply_seq: 1, school_year: termOf(new Date().toISOString()).year, applicant_role: 'homeroom' as const, apply_batch: null,
}
const VALID = {
  region: '서울특별시교육청', schoolId: 'B000002295', schoolName: '서울신구초등학교',
  grade: 1, classNo: 2, teacherName: '김담임', teacherPhone: '010-1234-5678', teacherEmail: 't@school.kr',
}
const req = (body: unknown) => new Request('http://x/api/admin/codes', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const delParams = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.insertClassCode).mockResolvedValue(ROW)
  vi.mocked(db.listClassCodes).mockResolvedValue([])
  vi.mocked(db.deleteClassCode).mockResolvedValue('ok')
  vi.mocked(mail.sendMail).mockResolvedValue({ ok: true, id: 'mail-1' })
  vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: 'teacher@example.com', password_hash: null, password_ver: 0 })
  vi.mocked(db.insertTeacherLink).mockResolvedValue(undefined)
  vi.mocked(db.listRoster).mockResolvedValue([])
  vi.mocked(db.listRosterAll).mockResolvedValue([])
  vi.mocked(db.setRosterRemoved).mockResolvedValue('ok')
})

describe('POST /api/admin/codes', () => {
  it('유효 입력이면 코드를 발급한다 — 전화는 하이픈 없이 저장된다', async () => {
    const res = await POST(req(VALID))
    expect(res.status).toBe(200)
    const call = vi.mocked(db.insertClassCode).mock.calls[0][0]
    expect(call.teacherPhone).toBe('01012345678')
    expect(call.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/)
  })
  it('unique 충돌이면 새 코드로 재시도한다', async () => {
    vi.mocked(db.insertClassCode).mockResolvedValueOnce('duplicate').mockResolvedValueOnce(ROW)
    const res = await POST(req(VALID))
    expect(res.status).toBe(200)
    expect(db.insertClassCode).toHaveBeenCalledTimes(2)
    const [first, second] = vi.mocked(db.insertClassCode).mock.calls.map(c => c[0].code)
    expect(first).not.toBe(second)
  })
  it('재시도 상한(5회) 소진 시 502', async () => {
    vi.mocked(db.insertClassCode).mockResolvedValue('duplicate')
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(db.insertClassCode).toHaveBeenCalledTimes(5)
  })
  it('검증 실패 400 + 내부 문구 비노출', async () => {
    const res = await POST(req({ ...VALID, teacherEmail: '' }))
    expect(res.status).toBe(400)
    expect(db.insertClassCode).not.toHaveBeenCalled()
  })
  it('DB 오류 502 + 원본 오류 텍스트 비노출', async () => {
    vi.mocked(db.insertClassCode).mockRejectedValue(new Error('pg: secret detail'))
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/secret/)
  })
})

describe('GET /api/admin/codes', () => {
  it('sessions(count)·class_roster(count)를 session_count·roster_count로 펴서 내려준다', async () => {
    // 두 수를 다르게 둔다 — 같은 값이면 조인 결과가 뒤바뀌어도 단언이 통과한다.
    vi.mocked(db.listClassCodes).mockResolvedValue([
      { ...ROW, sessions: [{ count: 7 }], class_roster: [{ count: 24 }] },
    ])
    const res = await GET()
    const json = await res.json()
    expect(json.codes[0].session_count).toBe(7)
    expect(json.codes[0].roster_count).toBe(24)
    expect(json.codes[0]).not.toHaveProperty('sessions')
    expect(json.codes[0]).not.toHaveProperty('class_roster')
  })

  it('신청 순번(apply_seq)을 그대로 싣는다 — 화면의 #017', async () => {
    vi.mocked(db.listClassCodes).mockResolvedValue([{ ...ROW, apply_seq: 17, sessions: [], class_roster: [] }])
    const json = await (await GET()).json()
    expect(json.codes[0].apply_seq).toBe(17)
  })

  it('조인이 비어 있으면 0 — 관리자 직접 발급분은 명단이 없다', async () => {
    vi.mocked(db.listClassCodes).mockResolvedValue([{ ...ROW, sessions: [], class_roster: [] }])
    const json = await (await GET()).json()
    expect(json.codes[0]).toMatchObject({ session_count: 0, roster_count: 0 })
  })
})

describe('DELETE /api/admin/codes/[id]', () => {
  it('미사용 코드는 삭제된다', async () => {
    const res = await DELETE(new Request('http://x', { method: 'DELETE' }), delParams(ROW.id))
    expect(res.status).toBe(200)
  })
  it('사용 중 코드는 409', async () => {
    vi.mocked(db.deleteClassCode).mockResolvedValue('in_use')
    const res = await DELETE(new Request('http://x', { method: 'DELETE' }), delParams(ROW.id))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/사용/)
  })
  it('잘못된 id 400 — db 미호출 (가드 순서)', async () => {
    const res = await DELETE(new Request('http://x', { method: 'DELETE' }), delParams('nope'))
    expect(res.status).toBe(400)
    expect(db.deleteClassCode).not.toHaveBeenCalled()
  })
})

describe('POST /api/admin/codes/[id]/approve', () => {
  const PENDING_ROW = { ...ROW, teacher_email: 'teacher@example.com', status: 'pending' as const, applied_at: '2026-08-13T00:00:00.000Z' }
  const approveReq = () => new Request('http://x', { method: 'POST' })

  it('승인 성공 — already:false, mailed:true, 교사 메일로 발송, 코드가 실린다', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW], already: false })
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json).toMatchObject({ ok: true, already: false, mailed: true, code: ROW.code })
    // 메일에 찍힌 주소와 화면이 복사하는 주소의 단일 소스 — 응답의 surveyUrl이 메일 인자와 같아야 한다.
    expect(json.surveyUrl).toBe('http://x')
    expect(vi.mocked(mail.approvedMail).mock.calls[0][0].surveyUrl).toBe('http://x')
    expect(mail.sendMail).toHaveBeenCalledTimes(1)
    // 받아쓰기 문항(담당자 요청 2026-10-20) — 메일 인자와 응답(→ [안내 문구 복사])이 같은 값이고, 그 학년 양식의 쓰기 문항이다
    const w = vi.mocked(mail.approvedMail).mock.calls[0][0].writings[0]
    expect(json.writings).toEqual([w])
    expect(w.items).toEqual(writingPrompts(formFor(PENDING_ROW.grade, w.semester)))
    expect(w.kind).toBe(formFor(PENDING_ROW.grade, w.semester).writing.kind)   // 안내의 「낱말」·「문장」은 이 값으로 고른다
    const call = vi.mocked(mail.sendMail).mock.calls[0][0]
    expect(call.to).toBe('teacher@example.com')
    expect(call.html).toMatch(ROW.code)
  })

  it('비밀번호를 아직 정하지 않은 선생님이면 메일에만 [비밀번호 정하기] 링크(7일) — 응답에는 없다(복사 문구로 퍼지지 않게)', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW], already: false })
    vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: 'teacher@example.com', password_hash: null, password_ver: 0 })
    const json = await (await APPROVE(approveReq(), delParams(ROW.id))).json()
    const url = vi.mocked(mail.approvedMail).mock.calls[0][0].passwordUrl
    expect(url).toMatch(/^http:\/\/x\/teacher\/password\?t=[A-Za-z0-9_-]{43}$/)
    expect(vi.mocked(db.insertTeacherLink).mock.calls[0][0]).toMatchObject({ email: 'teacher@example.com', purpose: 'setup' })
    expect(JSON.stringify(json)).not.toContain('/teacher/password')
  })

  it('이미 비밀번호를 정한 선생님이면 링크를 만들지 않는다 — 같은 비밀번호로 들어오면 새 반이 보인다', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW], already: false })
    vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: 'teacher@example.com', password_hash: 'h', password_ver: 1 })
    await APPROVE(approveReq(), delParams(ROW.id))
    expect(vi.mocked(mail.approvedMail).mock.calls[0][0].passwordUrl).toBeUndefined()
    expect(db.insertTeacherLink).not.toHaveBeenCalled()
  })

  it('묶음(기초학습 담당 여러 반)은 메일 한 통에 반별 코드와 쓰기 과제별 문항을 싣는다', async () => {
    const r2 = { ...PENDING_ROW, id: '22222222-2222-2222-2222-222222222222', code: 'ZZZ999', grade: 2, class_no: 1 }
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW, r2], already: false })
    vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: 'teacher@example.com', password_hash: 'h', password_ver: 1 })
    const json = await (await APPROVE(approveReq(), delParams(ROW.id))).json()
    expect(mail.sendMail).toHaveBeenCalledTimes(1)
    expect(json.classes.map((c: { code: string }) => c.code)).toEqual([ROW.code, 'ZZZ999'])
    expect(json.writings.map((w: { kind: string }) => w.kind)).toEqual(['word', 'sentence'])
  })

  it('[REGRESSION] 메일 실패에도 승인은 유지 — 200, mailed:false', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW], already: false })
    vi.mocked(mail.sendMail).mockResolvedValue({ ok: false, error: 'quota exceeded' })
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json).toMatchObject({ ok: true, mailed: false })
  })

  it('[REGRESSION] 이미 active인 코드 — already:true, 메일은 재시도하지 않는다', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [{ ...PENDING_ROW, status: 'active' }], already: true })
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json).toMatchObject({ ok: true, already: true, mailed: false, code: ROW.code })
    // 메일을 보내지 않는 경로에서도 surveyUrl은 실려야 한다 — 여기서만 [안내 문구 복사]가 유일한 전달 경로다.
    expect(json.surveyUrl).toBe('http://x')
    expect(json.writings[0].items.length).toBeGreaterThan(0)   // 메일이 안 가는 경로라 복사 문구가 문항을 전하는 유일한 길이다
    expect(mail.sendMail).not.toHaveBeenCalled()
  })

  it('teacher_email이 없는 학급은 mailed:false, 발송 시도 자체가 없다', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue({
      rows: [{ ...PENDING_ROW, teacher_email: null, teacher_phone: '01012345678' }], already: false,
    })
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.mailed).toBe(false)
    expect(mail.sendMail).not.toHaveBeenCalled()
  })

  it('APP_URL이 설정돼 있으면 그 값이 surveyUrl·메일 모두의 origin이다(Host 헤더보다 우선)', async () => {
    vi.stubEnv('APP_URL', 'https://real.example.kr')
    vi.mocked(db.approveApplication).mockResolvedValue({ rows: [PENDING_ROW], already: false })
    const json = await (await APPROVE(approveReq(), delParams(ROW.id))).json()
    expect(json.surveyUrl).toBe('https://real.example.kr')
    expect(vi.mocked(mail.approvedMail).mock.calls[0][0].surveyUrl).toBe('https://real.example.kr')
    vi.unstubAllEnvs()
  })

  it('없는 id → 404', async () => {
    vi.mocked(db.approveApplication).mockResolvedValue(null)
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    expect(res.status).toBe(404)
  })

  it('잘못된 UUID → 400, db 미호출', async () => {
    const res = await APPROVE(approveReq(), delParams('nope'))
    expect(res.status).toBe(400)
    expect(db.approveApplication).not.toHaveBeenCalled()
  })

  it('db 오류 502 + 내부 문구·코드 비노출', async () => {
    vi.mocked(db.approveApplication).mockRejectedValue(new Error(`승인이 반영되지 않았습니다(코드 ${ROW.code}) — 다시 시도해 주세요.`))
    const res = await APPROVE(approveReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(502)
    expect(json.error).not.toMatch(/반영되지 않았습니다/)
    expect(json.error).not.toMatch(ROW.code)
  })
})

describe('GET /api/admin/codes/[id]/roster', () => {
  const rosterReq = () => new Request('http://x', { method: 'GET' })

  it('명단을 db 순서 그대로 내려준다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([
      { child_no: 1, child_name: '김아동', gender: '남', birth_ymd: '2019-03-04', consented_at: null, removed: false },
      { child_no: 2, child_name: '이아동', gender: '여', birth_ymd: '2019-11-20', consented_at: null, removed: true },
    ])
    const res = await ROSTER(rosterReq(), delParams(ROW.id))
    expect(res.status).toBe(200)
    expect(db.listRosterAll).toHaveBeenCalledWith(ROW.id)
    expect((await res.json()).roster).toEqual([
      { child_no: 1, child_name: '김아동', gender: '남', birth_ymd: '2019-03-04', consented_at: null, removed: false },
      { child_no: 2, child_name: '이아동', gender: '여', birth_ymd: '2019-11-20', consented_at: null, removed: true },
    ])
  })

  it('잘못된 UUID → 400, db 미호출 (가드 순서)', async () => {
    const res = await ROSTER(rosterReq(), delParams('nope'))
    expect(res.status).toBe(400)
    expect(db.listRosterAll).not.toHaveBeenCalled()
  })

  it('db 오류 502 + 내부 문구·아동 실명 비노출', async () => {
    vi.mocked(db.listRosterAll).mockRejectedValue(new Error('pg: relation class_roster 김아동'))
    const res = await ROSTER(rosterReq(), delParams(ROW.id))
    const json = await res.json()
    expect(res.status).toBe(502)
    expect(json.error).not.toMatch(/relation/)
    expect(json.error).not.toMatch(/김아동/)
  })
})

describe('PATCH /api/admin/codes/[id] — 담임 이메일 수정', () => {
  const patchReq = (id: string, body: unknown) => PATCH(new Request(`http://x/api/admin/codes/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), delParams(id))
  it('유효한 이메일이면 갱신된 행을 돌려준다(trim 적용)', async () => {
    vi.mocked(db.updateClassCodeEmail).mockResolvedValueOnce({ ...ROW, teacher_email: 'new@school.kr' })
    const res = await patchReq(ROW.id, { teacherEmail: ' new@school.kr ' })
    expect(res.status).toBe(200)
    expect((await res.json()).code.teacher_email).toBe('new@school.kr')
    expect(db.updateClassCodeEmail).toHaveBeenCalledWith(ROW.id, 'new@school.kr')
  })
  it('[REGRESSION] 이메일 외 필드는 무시된다 — 학급 정보 변경 경로가 아니다', async () => {
    vi.mocked(db.updateClassCodeEmail).mockResolvedValueOnce(ROW)
    await patchReq(ROW.id, { teacherEmail: 'a@b.kr', grade: 6, schoolName: '위조' })
    expect(db.updateClassCodeEmail).toHaveBeenCalledWith(ROW.id, 'a@b.kr')
  })
  it('형식 오류 400 · 잘못된 id 400 · 없는 행 404', async () => {
    expect((await patchReq(ROW.id, { teacherEmail: 'nope' })).status).toBe(400)
    expect((await patchReq('not-uuid', { teacherEmail: 'a@b.kr' })).status).toBe(400)
    vi.mocked(db.updateClassCodeEmail).mockResolvedValueOnce(null)
    expect((await patchReq(ROW.id, { teacherEmail: 'a@b.kr' })).status).toBe(404)
  })
})

describe('PATCH /api/admin/codes/[id]/roster — 명단 빼기·되살리기 (사용자 확정 2026-11-05)', () => {
  const patchReq = (body: unknown) => new Request('http://x', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  it('빼기·되살리기를 그대로 넘긴다', async () => {
    expect((await ROSTER_PATCH(patchReq({ childNo: 3, removed: true }), delParams(ROW.id))).status).toBe(200)
    expect(db.setRosterRemoved).toHaveBeenCalledWith(ROW.id, 3, true)
    expect((await ROSTER_PATCH(patchReq({ childNo: 3, removed: false }), delParams(ROW.id))).status).toBe(200)
    expect(db.setRosterRemoved).toHaveBeenLastCalledWith(ROW.id, 3, false)
  })
  it('명단에 없는 번호 → 404', async () => {
    vi.mocked(db.setRosterRemoved).mockResolvedValue('missing')
    expect((await ROSTER_PATCH(patchReq({ childNo: 40, removed: true }), delParams(ROW.id))).status).toBe(404)
  })
  it('형식 오류·잘못된 UUID → 400, db 미호출', async () => {
    expect((await ROSTER_PATCH(patchReq({ childNo: 3 }), delParams(ROW.id))).status).toBe(400)
    expect((await ROSTER_PATCH(patchReq({ childNo: 3, removed: true }), delParams('nope'))).status).toBe(400)
    expect(db.setRosterRemoved).not.toHaveBeenCalled()
  })
})
