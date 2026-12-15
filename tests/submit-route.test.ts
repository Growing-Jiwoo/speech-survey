import { describe, it, expect, vi, beforeEach } from 'vitest'
// 학급 완료 알림(lib/class-notice)은 응답 뒤(after)에 돈다 — 이 테스트의 관심 밖이라 막아 둔다(tests/class-notice.test.ts가 본다)
vi.mock('@/lib/class-notice', () => ({ notifyIfClassDone: vi.fn() }))
vi.mock('next/server', async orig => ({ ...(await orig<typeof import('next/server')>()), after: () => {} }))

vi.mock('@/lib/env', () => ({ env: () => 'test-secret' }))
vi.mock('@/lib/db', () => ({
  submitSession: vi.fn().mockResolvedValue('ok'),
  sessionState: vi.fn().mockResolvedValue({ state: 'open', grade: 1, form_id: null, writingMode: 'screen' }),
}))

import { POST } from '@/app/api/sessions/submit/route'
import * as db from '@/lib/db'
import { createSessionToken } from '@/lib/auth'

const SID = 'sess-1'
let TOKEN = ''
const VALID = () => ({ sessionId: SID, sessionToken: TOKEN, writing: { ww01: 1, ww02: 0 }, checklist: ['none'] })

function makeReq(body: unknown) {
  return new Request('http://x/api/sessions/submit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

/** submitSession이 받은 인자(옵션 객체) */
const submitArg = () => vi.mocked(db.submitSession).mock.calls[0][0]

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(db.submitSession).mockResolvedValue('ok')
  vi.mocked(db.sessionState).mockResolvedValue({ state: 'open', grade: 1, form_id: null, writingMode: 'screen' })
  TOKEN = await createSessionToken(SID, 'test-secret')
})

describe('POST /api/sessions/submit', () => {
  it('낱말쓰기 답 + 체크리스트 저장', async () => {
    const res = await POST(makeReq(VALID()))
    expect(res.status).toBe(200)
    expect(submitArg()).toMatchObject({
      sessionId: SID,
      writing: [{ itemCode: 'ww01', canWrite: true }, { itemCode: 'ww02', canWrite: false }],
      sentenceWriting: [],
      checklist: ['none'],
    })
  })
  it('답이 하나도 없어도 제출 가능', async () => {
    const res = await POST(makeReq({ sessionId: SID, sessionToken: TOKEN, writing: {}, checklist: [] }))
    expect(res.status).toBe(200)
    expect(submitArg()).toMatchObject({ writing: [], sentenceWriting: [], checklist: [] })
  })
  it('존재하지 않는 세션 404 (허위 성공 제거)', async () => {
    vi.mocked(db.sessionState).mockResolvedValue({ state: 'missing', grade: 0, form_id: null, writingMode: 'screen' })
    expect((await POST(makeReq(VALID()))).status).toBe(404)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
  it('제출 시점 경합으로 submitSession이 not_found를 돌려줘도 404', async () => {
    vi.mocked(db.submitSession).mockResolvedValue('not_found')
    expect((await POST(makeReq(VALID()))).status).toBe(404)
  })
  it('이미 제출된 세션 재제출 409 (제출 후 변조 차단)', async () => {
    vi.mocked(db.sessionState).mockResolvedValue({ state: 'submitted', grade: 1, form_id: null, writingMode: 'screen' })
    expect((await POST(makeReq(VALID()))).status).toBe(409)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
  it('경합으로 submitSession이 already_submitted를 돌려줘도 409', async () => {
    vi.mocked(db.submitSession).mockResolvedValue('already_submitted')
    expect((await POST(makeReq(VALID()))).status).toBe(409)
  })
  it('토큰 없음/위조 401', async () => {
    expect((await POST(makeReq({ ...VALID(), sessionToken: '' }))).status).toBe(401)
    expect((await POST(makeReq({ ...VALID(), sessionToken: `${SID}.deadbeef` }))).status).toBe(401)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
  it('sessionToken이 문자열이 아니면(숫자) 401 (500/미처리 예외 아님)', async () => {
    const res = await POST(makeReq({ ...VALID(), sessionToken: 12345 }))
    expect(res.status).toBe(401)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
  it('DB 오류 시 502 + 일반화된 메시지 (원본 오류 텍스트 노출 안 함)', async () => {
    vi.mocked(db.submitSession).mockRejectedValueOnce(new Error('secret db connection string leaked'))
    const res = await POST(makeReq(VALID()))
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/secret db connection string/)
  })
  it('세션 조회 실패도 502로 감싼다', async () => {
    vi.mocked(db.sessionState).mockRejectedValueOnce(new Error('secret connection string'))
    const res = await POST(makeReq(VALID()))
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/secret connection string/)
  })
  it('체크리스트 중복 코드는 dedup되어 저장된다', async () => {
    const res = await POST(makeReq({ ...VALID(), checklist: ['speech', 'speech', 'attention'] }))
    expect(res.status).toBe(200)
    expect(submitArg().checklist).toEqual(['speech', 'attention'])
  })
  it('[REGRESSION] marks를 보내도 무시된다 — 검사자 현장 채점은 폐기됐다 (담당자 확정 2026-08-13)', async () => {
    const res = await POST(makeReq({ ...VALID(), marks: { rw01: false, rw02: false, rw03: false } }))
    expect(res.status).toBe(200)
    const call = submitArg()
    expect(call).not.toHaveProperty('marks')
    expect(call).not.toHaveProperty('discontinued')
  })
  it('쓰기 1번이 0점이어도 나머지 답이 그대로 저장된다 (중단 절삭 폐기)', async () => {
    const writing = { ww01: 0, ww02: 1, ww03: 0 }
    const res = await POST(makeReq({ ...VALID(), writing }))
    expect(res.status).toBe(200)
    expect(submitArg().writing).toEqual([
      { itemCode: 'ww01', canWrite: false },
      { itemCode: 'ww02', canWrite: true },
      { itemCode: 'ww03', canWrite: false },
    ])
  })
  it('writing이 배열이면 400 (객체만 허용)', async () =>
    expect((await POST(makeReq({ ...VALID(), writing: [['ww01', 1]] }))).status).toBe(400))
  it('체크리스트 비문자열 원소 400', async () =>
    expect((await POST(makeReq({ ...VALID(), checklist: [1] }))).status).toBe(400))
  it('sessionId 비문자열 400', async () =>
    expect((await POST(makeReq({ ...VALID(), sessionId: 123 }))).status).toBe(400))
  it('미지 쓰기 코드 400', async () =>
    expect((await POST(makeReq({ ...VALID(), writing: { rw01: 1 } }))).status).toBe(400))
  it('숫자 아닌 답 400', async () =>
    expect((await POST(makeReq({ ...VALID(), writing: { ww01: '예' } }))).status).toBe(400))
  it('낱말 쓰기 문항 만점(1)을 넘는 값은 400', async () =>
    expect((await POST(makeReq({ ...VALID(), writing: { ww01: 2 } }))).status).toBe(400))
  it('미지 체크리스트 코드 400', async () =>
    expect((await POST(makeReq({ ...VALID(), checklist: ['unknown'] }))).status).toBe(400))
  it('sessionId 누락 400', async () =>
    expect((await POST(makeReq({ ...VALID(), sessionId: '' }))).status).toBe(400))
  it('본문 없음 400', async () =>
    expect((await POST(new Request('http://x', { method: 'POST', body: 'x' }))).status).toBe(400))
})

describe('유효한 문항 코드는 세션의 학년(검사지)이 정한다', () => {
  const g2Req = (writing: Record<string, unknown>) =>
    makeReq({ sessionId: SID, sessionToken: TOKEN, writing, checklist: ['none'] })

  beforeEach(() => {
    vi.mocked(db.sessionState).mockResolvedValue({ state: 'open', grade: 2, form_id: null, writingMode: 'screen' })
  })

  it('G2 세션의 문장 쓰기 점수는 sentence_scores 쪽으로 간다', async () => {
    const res = await POST(g2Req({ sw01: 2, sw02: 0 }))
    expect(res.status).toBe(200)
    expect(submitArg()).toMatchObject({
      writing: [],
      sentenceWriting: [{ itemCode: 'sw01', words: 2 }, { itemCode: 'sw02', words: 0 }],
    })
  })

  it('문장 쓰기 어절별 O/X(담당자 확정 2026-11-09)는 O 개수를 점수로, 글자를 marks로 넘긴다', async () => {
    expect((await POST(g2Req({ sw01: 'XO', sw02: 'OO' }))).status).toBe(200)
    expect(submitArg()).toMatchObject({
      sentenceWriting: [{ itemCode: 'sw01', words: 1, marks: 'XO' }, { itemCode: 'sw02', words: 2, marks: 'OO' }],
    })
  })

  it('어절 수가 맞지 않거나 O/X가 아닌 글자는 400 — 덜 누른 문장이 저장되지 않는다', async () => {
    for (const bad of ['O', 'OXO', 'O-', 'ox']) expect((await POST(g2Req({ sw01: bad }))).status, bad).toBe(400)
  })

  it('G2 세션에 G1 문항 코드(ww01)를 보내면 400 — 다른 학년 문항이 섞여 저장되지 않는다', async () => {
    expect((await POST(g2Req({ ww01: 1 }))).status).toBe(400)
    expect(db.submitSession).not.toHaveBeenCalled()
  })

  it('문장 쓰기 만점(2어절)을 넘는 값은 400', async () => {
    expect((await POST(g2Req({ sw01: 3 }))).status).toBe(400)
  })

  it('G1 세션에 G2 문항 코드(sw01)를 보내면 400', async () => {
    vi.mocked(db.sessionState).mockResolvedValue({ state: 'open', grade: 1, form_id: null, writingMode: 'screen' })
    expect((await POST(g2Req({ sw01: 2 }))).status).toBe(400)
  })

  it('[REGRESSION] 첫 문장(sw01)이 0점이어도 나머지 답이 그대로 저장된다 (중단 절삭 폐기)', async () => {
    const res = await POST(g2Req({ sw01: 0, sw02: 2 }))
    expect(res.status).toBe(200)
    expect(submitArg()).toMatchObject({
      writing: [],
      sentenceWriting: [{ itemCode: 'sw01', words: 0 }, { itemCode: 'sw02', words: 2 }],
    })
  })
})

describe('POST submit — 쓰기 방식(스캔본, 2026-09-30)', () => {
  it('writingMode가 없으면 screen — 방식이 생기기 전 화면의 요청과 같은 뜻', async () => {
    expect((await POST(makeReq(VALID()))).status).toBe(200)
    expect(submitArg().writingMode).toBe('screen')
  })
  it('scan이면 쓰기 답을 **버리고** 제출한다 — 담당자가 스캔본으로 채점한다(두 출처의 점수가 섞이지 않게)', async () => {
    const res = await POST(makeReq({ ...VALID(), writingMode: 'scan' }))
    expect(res.status).toBe(200)
    expect(submitArg()).toMatchObject({ writingMode: 'scan', writing: [], sentenceWriting: [] })
  })
  it('쓰기 과제(종류·코드)를 넘긴다 — 스캔본이면 앞선 시도가 남긴 쓰기 답을 db가 지운다', async () => {
    await POST(makeReq({ ...VALID(), writingMode: 'scan' }))
    expect(submitArg().writingTask).toEqual({ kind: 'word', codes: Array.from({ length: 10 }, (_, i) => `ww${String(i + 1).padStart(2, '0')}`) })
  })
  it('scan이어도 쓰기 답의 형식 검사는 그대로 — 잘못된 코드면 400', async () => {
    expect((await POST(makeReq({ ...VALID(), writingMode: 'scan', writing: { rw01: 1 } }))).status).toBe(400)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
  it('그 밖의 값은 400', async () => {
    for (const writingMode of ['paper', 1, null, true])
      expect((await POST(makeReq({ ...VALID(), writingMode }))).status).toBe(400)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
})


describe('POST submit — 녹음 시도 기록(저장 실패 표시, 2026-10-08)', () => {
  it('이 양식의 (연습이 아닌) 녹음 페이지만 넘긴다 — 연습·없는 코드·중복은 버린다', async () => {
    const attempted = ['p_rw_meaning', 'p_practice_rw', 'p_nope', 'p_rw_meaning', 'p_rw_nonsense']
    expect((await POST(makeReq({ ...VALID(), attempted }))).status).toBe(200)
    expect(submitArg().attempted).toEqual(['p_rw_meaning', 'p_rw_nonsense'])
  })
  it('없으면(이 필드가 생기기 전의 화면) 빈 목록', async () => {
    expect((await POST(makeReq(VALID()))).status).toBe(200)
    expect(submitArg().attempted).toEqual([])
  })
  it('배열이 아니거나 문자열이 아닌 값이 섞이면 400', async () => {
    for (const attempted of ['p_rw_meaning', [1], null])
      expect((await POST(makeReq({ ...VALID(), attempted }))).status).toBe(400)
    expect(db.submitSession).not.toHaveBeenCalled()
  })
})
