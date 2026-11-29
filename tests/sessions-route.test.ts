import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PAST_YEAR_MSG, termOf } from '@/lib/format'

vi.mock('@/lib/db', () => ({
  createSession: vi.fn().mockResolvedValue('sess-1'),
  findClassCode: vi.fn(),
  listRoster: vi.fn(),
  hasRoster: vi.fn(),
  addRosterChild: vi.fn(),
  removedRosterState: vi.fn(),
}))
const envMock = vi.hoisted(() => ({ env: vi.fn((): string => 'test-secret') }))
vi.mock('@/lib/env', () => envMock)

import { POST } from '@/app/api/sessions/route'
import * as db from '@/lib/db'
import { PUBLIC_RATE_LIMIT } from '@/lib/request'

const CODE_ROW = {
  id: '11111111-1111-1111-1111-111111111111', code: 'K7M2P9',
  school_region: '서울특별시교육청', school_id: 'B000002295', school_name: '서울신구초등학교',
  grade: 2, class_no: 3, teacher_name: '박선생',
  teacher_phone: '01012345678', teacher_email: null,
  created_at: '2026-08-13T00:00:00.000Z',
  status: 'active' as const, applied_at: null, apply_seq: 1, school_year: termOf(new Date().toISOString()).year, applicant_role: 'homeroom' as const, apply_batch: null,
}
const PENDING_CODE_ROW = { ...CODE_ROW, status: 'pending' as const, applied_at: '2026-08-13T00:00:00.000Z' }
const VALID = { code: 'K7M2P9', childNo: 7, name: '김도연', gender: '남', birthYmd: '190101' }
const ROSTER = [
  { child_no: 3, child_name: '이서준', gender: '여' as const, birth_ymd: '180505', consented_at: null },
  { child_no: 7, child_name: '박지민', gender: '남' as const, birth_ymd: '190202', consented_at: null },
]
const FROM_ROSTER = { fromRoster: true as const, code: 'K7M2P9', childNo: 7 }

let ipSeq = 0
function makeReq(body: unknown, ip = `10.1.0.${++ipSeq}`) {
  return new Request('http://x/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  envMock.env.mockImplementation(() => 'test-secret')
  vi.mocked(db.createSession).mockResolvedValue('sess-1')
  vi.mocked(db.findClassCode).mockResolvedValue(CODE_ROW)
  vi.mocked(db.listRoster).mockResolvedValue(ROSTER)
  vi.mocked(db.hasRoster).mockResolvedValue(true)
  vi.mocked(db.addRosterChild).mockResolvedValue('added')
  vi.mocked(db.removedRosterState).mockResolvedValue(null)
})

// 명단에서 뺀 번호의 재사용(사용자 확정 2026-11-07 — 담당자 회신 아님): 결과가 (학급, 번호)로 묶여 기록이 섞인다
describe('POST /api/sessions — 명단에서 뺀 번호로 직접 입력', () => {
  it('[REGRESSION] 그 번호에 검사가 남아 있으면 「명단에 추가」를 켜도 409 — 세션도 명단도 건드리지 않는다', async () => {
    vi.mocked(db.removedRosterState).mockResolvedValue({ hasTests: true })
    for (const extra of [{}, { addToRoster: true }]) {
      const res = await POST(makeReq({ ...VALID, childNo: 12, ...extra }))
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain('12번은 명단에서 뺀 학생의 번호예요')
    }
    expect(db.createSession).not.toHaveBeenCalled()
    expect(db.addRosterChild).not.toHaveBeenCalled()
  })
  it('검사가 없는 뺀 번호: 「명단에 추가」 없이는 409(결과지 표에 숨는 검사가 된다), 켜면 되살리며 시작', async () => {
    vi.mocked(db.removedRosterState).mockResolvedValue({ hasTests: false })
    const res = await POST(makeReq({ ...VALID, childNo: 12 }))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('「명단에 추가」를 켜 주세요')
    expect(db.createSession).not.toHaveBeenCalled()
    const ok = await POST(makeReq({ ...VALID, childNo: 12, addToRoster: true }))
    expect(ok.status).toBe(200)
    expect(db.addRosterChild).toHaveBeenCalledTimes(1)
    expect(db.createSession).toHaveBeenCalledTimes(1)
  })
  it('명단 모드는 뺀 번호를 따로 보지 않는다 — 뺀 아이는 listRoster에 없어 이미 400', async () => {
    await POST(makeReq(FROM_ROSTER))
    expect(db.removedRosterState).not.toHaveBeenCalled()
  })
})

describe('POST /api/sessions — 직접 입력하며 명단에 추가 (사용자 확정 2026-11-05)', () => {
  it('addToRoster면 명단에 넣고, 넣은 시각이 세션의 동의 기록이 된다', async () => {
    const res = await POST(makeReq({ ...VALID, childNo: 12, addToRoster: true }))
    expect(res.status).toBe(200)
    expect(db.addRosterChild).toHaveBeenCalledWith(CODE_ROW.id,
      { childNo: 12, name: '김도연', gender: '남', birthYmd: '190101' }, expect.any(String))
    const at = vi.mocked(db.addRosterChild).mock.calls[0][2]
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBe(at)
  })
  it('없으면 명단을 건드리지 않는다 — 지금처럼 검사만(동의 기록 없음)', async () => {
    await POST(makeReq({ ...VALID, childNo: 12 }))
    expect(db.addRosterChild).not.toHaveBeenCalled()
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBeNull()
  })
  it('이미 명단에 있는 번호(exists)면 덮지 않고 검사만 — 동의 기록 없음', async () => {
    vi.mocked(db.addRosterChild).mockResolvedValue('exists')
    const res = await POST(makeReq({ ...VALID, addToRoster: true }))
    expect(res.status).toBe(200)
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBeNull()
  })
  it('명단 없는 학급(관리자 직접 발급)에는 넣지 않는다', async () => {
    vi.mocked(db.hasRoster).mockResolvedValue(false)
    await POST(makeReq({ ...VALID, addToRoster: true }))
    expect(db.addRosterChild).not.toHaveBeenCalled()
  })
  it('addToRoster는 true만 받는다(동의 확인) — false는 400', async () => {
    const res = await POST(makeReq({ ...VALID, addToRoster: false }))
    expect(res.status).toBe(400)
  })
  it('명단 모드: 검사 중 추가한 아이는 추가할 때 확인한 시각이 동의 기록이다', async () => {
    vi.mocked(db.listRoster).mockResolvedValue([{ ...ROSTER[1], consented_at: '2026-11-05T01:00:00.000Z' }])
    await POST(makeReq(FROM_ROSTER))
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBe('2026-11-05T01:00:00.000Z')
  })
})

describe('POST /api/sessions — 서명 키가 없는 배포', () => {
  it('[REGRESSION] 세션 행을 만들기 전에 실패한다 — 이어갈 수 없는 「진행 중」 세션이 쌓이지 않게 (2026-10-12)', async () => {
    envMock.env.mockImplementation(() => { throw new Error('환경변수 SESSION_SECRET가 설정되지 않았습니다') })
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(502)
    expect(db.createSession).not.toHaveBeenCalled()
  })
})

describe('POST /api/sessions — 코드 기반 생성', () => {
  it('유효한 코드로 세션 생성 + 토큰 + 학년(코드가 정한 값) 반환', async () => {
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.sessionId).toBe('sess-1')
    expect(typeof json.sessionToken).toBe('string')
    expect(json.grade).toBe(2)
    expect(db.createSession).toHaveBeenCalledWith({
      classCode: CODE_ROW, childNo: 7,
      birthYmd: '190101', gender: '남', childName: '김도연', consentedAt: null,
    })
  })
  it('[REGRESSION] 클라이언트가 보낸 학급 정보는 무시된다 — 서버가 코드에서 복사한다', async () => {
    const res = await POST(makeReq({ ...VALID, schoolName: '위조초등학교', grade: 6, teacherName: '위조' }))
    expect(res.status).toBe(200)
    expect(db.createSession).toHaveBeenCalledWith({
      classCode: CODE_ROW, childNo: 7,
      birthYmd: '190101', gender: '남', childName: '김도연', consentedAt: null,
    })
  })
  it('idemKey를 그대로 db 계층에 넘긴다 — 직접 입력 모드', async () => {
    const key = '11111111-2222-4333-8444-555555555555'
    await POST(makeReq({ ...VALID, idemKey: key }))
    expect(db.createSession).toHaveBeenCalledWith(expect.objectContaining({ idemKey: key }))
  })
  it('idemKey를 그대로 db 계층에 넘긴다 — 명단 모드', async () => {
    const key = '11111111-2222-4333-8444-555555555555'
    await POST(makeReq({ ...FROM_ROSTER, idemKey: key }))
    expect(db.createSession).toHaveBeenCalledWith(expect.objectContaining({
      idemKey: key, childName: '박지민',   // 신원은 여전히 서버가 명단에서 복사한다
    }))
  })
  it('idemKey가 UUID가 아니면 400 — 세션이 만들어지지 않는다', async () => {
    const res = await POST(makeReq({ ...VALID, idemKey: 'not-a-uuid' }))
    expect(res.status).toBe(400)
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('idemKey 없이도 생성된다 — 멱등 보장만 없다(구버전 화면 호환)', async () => {
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(200)
    expect(db.createSession).toHaveBeenCalledWith(expect.objectContaining({ idemKey: undefined }))
  })
  it('미존재 코드 404 — 세션이 만들어지지 않는다', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue(null)
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(404)
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('아동 번호 범위 밖(0·100) 400', async () => {
    expect((await POST(makeReq({ ...VALID, childNo: 0 }))).status).toBe(400)
    expect((await POST(makeReq({ ...VALID, childNo: 100 }))).status).toBe(400)
  })
  // 담당자 요청(2026-10-22): 개인정보 동의는 교사가 신청할 때 한 번만 받고 검사할 때는 받지 않는다.
  it('검사할 때 동의 체크 없이 만든다 — 배포 중 열려 있던 옛 화면이 보낸 guardianConsent도 받는다', async () => {
    expect((await POST(makeReq(VALID))).status).toBe(200)
    expect((await POST(makeReq({ ...VALID, guardianConsent: true }))).status).toBe(200)
    expect((await POST(makeReq({ ...FROM_ROSTER, guardianConsent: true }))).status).toBe(200)
  })
  it('명단 아동의 동의 확인 시각은 학급 신청 시각이다 — 신청 때 「법정대리인의 동의를 받은 학생만 명단에 등록했습니다」에 체크했다', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue({ ...CODE_ROW, applied_at: '2026-10-20T01:00:00.000Z' })
    await POST(makeReq(FROM_ROSTER))
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBe('2026-10-20T01:00:00.000Z')
  })
  it('직접 입력 아동은 동의 확인 기록이 없다 — 신청 때 확인한 것은 명단 아동뿐이다', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue({ ...CODE_ROW, applied_at: '2026-10-20T01:00:00.000Z' })
    await POST(makeReq(VALID))
    expect(vi.mocked(db.createSession).mock.calls[0][0].consentedAt).toBeNull()
  })
  it('이름 형식 위반 400', async () => {
    expect((await POST(makeReq({ ...VALID, name: '123' }))).status).toBe(400)
  })
  it('DB 오류 502 + 내부 문구 비노출', async () => {
    vi.mocked(db.createSession).mockRejectedValue(new Error('pg secret'))
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/pg secret/)
  })
  // 상한을 숫자로 박지 않고 상수에서 끌어온다 — 값이 바뀌어도 "상한+1에서 막힌다"는
  // 성질만 고정해, 정책값 조정 때 테스트가 함께 썩지 않게 한다.
  it(`같은 IP ${PUBLIC_RATE_LIMIT + 1}번째 요청 429 (레이트리밋 유지)`, async () => {
    let last = 0
    for (let i = 0; i < PUBLIC_RATE_LIMIT + 1; i++) last = (await POST(makeReq(VALID, '8.8.8.8'))).status
    expect(last).toBe(429)
  })
  // 한 학급이 컴퓨터실에서 일제히 시작하면 학교 NAT IP 하나로 아이 수만큼의 세션 생성이
  // 몰린다. 구 상한 20은 21번째 아이의 검사를 막았다(사용자 보고 2026-08-15).
  // 40대 규모 컴퓨터실 + 재시도를 감당하는지 성질로 고정한다.
  it('[REGRESSION] 한 학급 40명이 한 IP에서 연달아 시작해도 막히지 않는다', async () => {
    for (let i = 0; i < 40; i++) {
      const res = await POST(makeReq(VALID, '10.0.0.1'))
      expect(res.status, `${i + 1}번째 아동에서 막힘`).not.toBe(429)
    }
  })
})

describe('POST /api/sessions — 명단 모드(fromRoster)', () => {
  it('fromRoster:true → 200, createSession이 명단 값을 받는다', async () => {
    const res = await POST(makeReq(FROM_ROSTER))
    expect(res.status).toBe(200)
    expect(db.createSession).toHaveBeenCalledWith({
      classCode: CODE_ROW, childNo: 7,
      birthYmd: '190202', gender: '남', childName: '박지민', consentedAt: null,   // CODE_ROW.applied_at(직접 발급 = null)
    })
  })
  it('[REGRESSION] 클라이언트가 다른 name·gender·birthYmd를 함께 보내도 명단 값이 이긴다', async () => {
    const res = await POST(makeReq({
      ...FROM_ROSTER, name: '위조', gender: '여', birthYmd: '000101',
    }))
    expect(res.status).toBe(200)
    expect(db.createSession).toHaveBeenCalledWith({
      classCode: CODE_ROW, childNo: 7,
      birthYmd: '190202', gender: '남', childName: '박지민', consentedAt: null,   // CODE_ROW.applied_at(직접 발급 = null)
    })
  })
  it('명단에 없는 번호 400, createSession 호출 안 됨', async () => {
    const res = await POST(makeReq({ ...FROM_ROSTER, childNo: 99 }))
    expect(res.status).toBe(400)
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('지난 학년도 학급은 403 — 명단 모드든 직접 입력이든 세션을 만들지 않는다(migration 012)', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue({ ...CODE_ROW, school_year: CODE_ROW.school_year - 1 })
    for (const body of [FROM_ROSTER, VALID]) {
      const res = await POST(makeReq(body))
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe(PAST_YEAR_MSG)
    }
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('[REGRESSION] pending 코드는 명단 모드도 미존재와 같은 404', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue(PENDING_CODE_ROW)
    const res = await POST(makeReq(FROM_ROSTER))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('코드를 확인해 주세요.')
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('[REGRESSION] pending 코드는 직접 입력 모드도 같은 404 문구', async () => {
    vi.mocked(db.findClassCode).mockResolvedValue(PENDING_CODE_ROW)
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('코드를 확인해 주세요.')
    expect(db.createSession).not.toHaveBeenCalled()
  })
  it('[REGRESSION] 직접 입력 모드(기존 payload)는 그대로 동작한다', async () => {
    const res = await POST(makeReq(VALID))
    expect(res.status).toBe(200)
    expect(db.createSession).toHaveBeenCalledWith({
      classCode: CODE_ROW, childNo: 7,
      birthYmd: '190101', gender: '남', childName: '김도연', consentedAt: null,
    })
    expect(db.listRoster).not.toHaveBeenCalled()
  })
  it('명단 모드에서는 listRoster가 호출되고, 직접 입력 모드에서는 호출되지 않는다', async () => {
    await POST(makeReq(FROM_ROSTER))
    expect(db.listRoster).toHaveBeenCalledWith(CODE_ROW.id)
    vi.clearAllMocks()
    vi.mocked(db.createSession).mockResolvedValue('sess-1')
    vi.mocked(db.findClassCode).mockResolvedValue(CODE_ROW)
    vi.mocked(db.listRoster).mockResolvedValue(ROSTER)
    await POST(makeReq(VALID))
    expect(db.listRoster).not.toHaveBeenCalled()
  })
})
