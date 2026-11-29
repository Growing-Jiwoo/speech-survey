import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { termOf } from '@/lib/format'

vi.mock('@/lib/db', () => ({
  findClassCode: vi.fn(),
  findClassCodeById: vi.fn(),
  classResults: vi.fn(),
  listRoster: vi.fn(),
  listRosterAll: vi.fn(),
  setRosterRemoved: vi.fn(),
}))
vi.mock('@/lib/mail', () => ({
  resultsLinkMail: vi.fn((v: { resultsUrl: string }) => ({ to: '', subject: '결과지', html: `<a href="${v.resultsUrl}">x</a>` })),
  sendMail: vi.fn(),
}))
vi.mock('@/lib/env', () => ({ env: () => 'test-secret' }))
vi.mock('@/lib/pdf/report', () => ({
  renderReport: vi.fn(),
}))
vi.mock('pdf-lib', async () => {
  // 실제 병합은 pdf-lib이 하고 여기서는 "세션 수만큼 페이지가 붙었는가"만 본다.
  const pages: unknown[] = []
  const doc = {
    copyPages: vi.fn(async (_src: unknown, idx: number[]) => idx.map(i => ({ i }))),
    addPage: vi.fn((p: unknown) => pages.push(p)),
    getPageIndices: vi.fn(() => [0]),
    save: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, pages.length])),
  }
  return {
    PDFDocument: {
      create: vi.fn(async () => { pages.length = 0; return doc }),
      load: vi.fn(async () => doc),
    },
  }
})

import { POST as REQUEST } from '@/app/api/results/request/route'
import { GET as LIST } from '@/app/api/results/[token]/route'
import { POST as ROSTER } from '@/app/api/results/[token]/roster/route'
import { GET as SHEETS } from '@/app/api/results/[token]/sheets.pdf/route'
import { GET as ADMIN_SHEETS } from '@/app/api/admin/codes/[id]/sheets.pdf/route'
import { createResultsToken } from '@/lib/auth'
import { classSheetTag } from '@/lib/writing-sheet'
import { buildChildren } from '@/lib/results'
import { childVerdict } from '@/lib/results-view'
import * as db from '@/lib/db'
import * as mail from '@/lib/mail'
import * as pdf from '@/lib/pdf/report'

const CID = '755316e7-fe7c-43f9-a5c5-5c2d39da59d7'
const CODE_ROW = {
  id: CID, code: 'TEST24',
  school_region: 'daegu', school_id: 'B000002944', school_name: '대구가창초등학교',
  grade: 1, class_no: 2, teacher_name: '김서연',
  teacher_phone: null, teacher_email: 'kim@school.kr',
  created_at: '2026-09-21T00:00:00.000Z', status: 'active' as const, applied_at: null, apply_seq: 1, school_year: termOf(new Date().toISOString()).year, applicant_role: 'homeroom' as const, apply_batch: null,
}

let ipSeq = 0
const reqFor = (body: unknown, ip = `10.9.0.${++ipSeq}`) => new Request('http://x/api/results/request', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
  body: JSON.stringify(body),
})

// 결과는 학기별로 묶이고(lib/results termGroups) 「지금 학기」가 기본이다 — 「지금」을 2026학년도 2학기로 고정한다.
// 아래 픽스처의 2026-09 검사는 지금 학기, 2026-05 검사는 지난 학기다.
const NOW = '2026-11-05T03:00:00.000Z'
afterEach(() => { vi.useRealTimers() })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW))
  vi.clearAllMocks()
  vi.mocked(db.findClassCode).mockResolvedValue(CODE_ROW)
  vi.mocked(db.classResults).mockResolvedValue([])
  vi.mocked(db.listRoster).mockResolvedValue([])
  vi.mocked(db.listRosterAll).mockResolvedValue([])
  vi.mocked(mail.sendMail).mockResolvedValue({ ok: true, id: 'mail-1' })
})

describe('POST /api/results/request', () => {
  // 코드당 쿨다운은 모듈 상태라 테스트마다 다른 코드를 쓴다.
  // CODE_ALPHABET(lib/schema.ts)이 0·1·I·L·O를 뺀 집합이라 2~9만으로 만들어야 서로도, 형식 검증과도 부딪히지 않는다.
  // 2222 + n으로 만들면 테스트가 늘어 n이 8을 넘는 순간 0이 섞여(2230) 형식 오류 400이 난다 — 8진수 자리를 2~9로 옮긴다.
  const codeOf = (n: number) => `RQ${n.toString(8).padStart(4, '0').replace(/[0-7]/g, d => String(Number(d) + 2))}`
  let n = 0
  const fresh = () => {
    const code = codeOf(++n)
    vi.mocked(db.findClassCode).mockResolvedValue({ ...CODE_ROW, code })
    return code
  }

  it('등록된 이메일로 링크를 보내고 가린 주소·채점 수를 돌려준다', async () => {
    const res = await REQUEST(reqFor({ code: fresh() }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ sent: true, maskedEmail: 'k***@sch***.kr', scoredCount: 0 })
    expect(mail.sendMail).toHaveBeenCalledTimes(1)
    const call = vi.mocked(mail.sendMail).mock.calls[0][0]
    expect(call.to).toBe('kim@school.kr')
    // 링크는 /results/<classCodeId>.<exp>.<sig> — 주체가 코드 id다
    const url = vi.mocked(mail.resultsLinkMail).mock.calls[0][0].resultsUrl
    expect(url).toMatch(new RegExp(`^http://x/results/${CID}\\.\\d+\\.[0-9a-f]{64}$`))
  })
  it('[REGRESSION] 바디의 이메일은 무시한다 — 요청자가 주소를 정하면 코드가 곧 열쇠다', async () => {
    await REQUEST(reqFor({ code: fresh(), email: 'attacker@evil.com', teacherEmail: 'attacker@evil.com' }))
    expect(vi.mocked(mail.sendMail).mock.calls[0][0].to).toBe('kim@school.kr')
  })
  it('APP_URL이 있으면 Host 헤더 대신 그 origin을 쓴다', async () => {
    vi.stubEnv('APP_URL', 'https://survey.example.kr')
    await REQUEST(reqFor({ code: fresh() }))
    expect(vi.mocked(mail.resultsLinkMail).mock.calls[0][0].resultsUrl).toMatch(/^https:\/\/survey\.example\.kr\/results\//)
    vi.unstubAllEnvs()
  })
  it('코드가 없거나 pending이면 404 — 같은 문구(승인 여부를 새지 않게)', async () => {
    vi.mocked(db.findClassCode).mockResolvedValueOnce(null)
    // 'O'는 CODE_ALPHABET(lib/schema.ts)에 없다(0과 혼동 방지로 제외) — 형식 검증을 통과해야 하는
    // 자리라 'NADA22'를 쓴다.
    const a = await REQUEST(reqFor({ code: 'NADA22' }))
    vi.mocked(db.findClassCode).mockResolvedValueOnce({ ...CODE_ROW, status: 'pending' })
    const b = await REQUEST(reqFor({ code: 'PEND22' }))
    expect(a.status).toBe(404); expect(b.status).toBe(404)
    expect((await a.json()).error).toBe((await b.json()).error)
    expect(mail.sendMail).not.toHaveBeenCalled()
  })
  it('형식 밖 코드는 400', async () => {
    expect((await REQUEST(reqFor({ code: 'x' }))).status).toBe(400)
  })
  it('[REGRESSION] 같은 코드 60초 안 재요청은 429 + 남은 초 — IP가 달라도 막힌다(학교=IP 하나, 막을 것은 코드 연타)', async () => {
    const code = fresh()
    expect((await REQUEST(reqFor({ code }, '10.9.1.1'))).status).toBe(200)
    const res = await REQUEST(reqFor({ code }, '10.9.1.2'))
    expect(res.status).toBe(429)
    const json = await res.json()
    expect(json.retryAfterSec).toBeGreaterThan(0)
    expect(json.retryAfterSec).toBeLessThanOrEqual(60)
    expect(mail.sendMail).toHaveBeenCalledTimes(1)
  })
  it('teacher_email이 null이면 400 — 정상 흐름 미도달 방어선(발급 이메일 필수화)', async () => {
    vi.mocked(db.findClassCode).mockResolvedValueOnce({ ...CODE_ROW, code: fresh(), teacher_email: null })
    const res = await REQUEST(reqFor({ code: 'ANY222' }))
    expect(res.status).toBe(400)
    expect(mail.sendMail).not.toHaveBeenCalled()
  })
  it('메일 발송 실패는 502 — "보냈어요"를 거짓으로 말하지 않는다. 쿨다운도 소비하지 않는다', async () => {
    const code = fresh()
    vi.mocked(mail.sendMail).mockResolvedValueOnce({ ok: false, error: 'resend down' })
    const res = await REQUEST(reqFor({ code }))
    expect(res.status).toBe(502)
    expect((await res.json()).error).not.toMatch(/resend down/)
    // 실패 뒤 곧바로 다시 누르면 다시 시도할 수 있어야 한다
    vi.mocked(db.findClassCode).mockResolvedValue({ ...CODE_ROW, code })
    expect((await REQUEST(reqFor({ code }))).status).toBe(200)
  })
  it('scoredCount는 **받을 수 있는** 수 — 쓰기 스캔본을 기다리는 아이도 읽기 점수는 링크에서 볼 수 있다', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([{
      id: 's1', child_no: 1, child_name: '가', gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
      started_at: '2026-09-22T01:00:00.000Z', submitted_at: '2026-09-22T01:20:00.000Z',
      recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
      writing_mode: 'scan' as const, writing_scan: null,
    }])
    const json = await (await REQUEST(reqFor({ code: fresh() }))).json()
    expect(json.scoredCount).toBe(1)
  })
  it('[REGRESSION] scoredCount는 명단에서 뺀 아이를 세지 않는다 — 링크의 표에 없는 아이로 「받을 수 있어요」를 말하지 않게(2026-11-07)', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([{
      id: 's1', child_no: 1, child_name: '가', gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
      started_at: '2026-09-22T01:00:00.000Z', submitted_at: '2026-09-22T01:20:00.000Z',
      recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
      writing_mode: 'scan' as const, writing_scan: null,
    }])
    vi.mocked(db.listRosterAll).mockResolvedValueOnce([
      { child_no: 1, child_name: '가', gender: '여', birth_ymd: '190312', consented_at: null, removed: true },
    ])
    const json = await (await REQUEST(reqFor({ code: fresh() }))).json()
    expect(json.scoredCount).toBe(0)
  })
  // 담당자 요청(2026-10-22): 시작 화면에 「쓰기 스캔본 올리기」 블록 — 결과지처럼 담임 메일로 링크를 보낸다(코드만으로 올리게 하면
  // 아이 앞 기기에서 아동 기록에 그림을 올릴 수 있다 — 담당자 확정 같은 날, 사용자 제안에 「알겠어!!」).
  it('스캔본 올리기(purpose: scan)는 같은 결과지 화면 링크에 ?scan=1을 붙여 스캔본 메일로 보낸다', async () => {
    const res = await REQUEST(reqFor({ code: fresh(), purpose: 'scan' }))
    expect(res.status).toBe(200)
    const arg = vi.mocked(mail.resultsLinkMail).mock.calls[0][0]
    expect(arg.purpose).toBe('scan')
    expect(arg.resultsUrl).toMatch(new RegExp(`^http://x/results/${CID}\\.\\d+\\.[0-9a-f]{64}\\?scan=1$`))
  })
  it('purpose가 없으면 결과지 메일이다 — 옛 화면 호환', async () => {
    await REQUEST(reqFor({ code: fresh() }))
    expect(vi.mocked(mail.resultsLinkMail).mock.calls[0][0].purpose).toBe('results')
  })
  it('결과지와 스캔본은 쿨다운을 따로 센다 — 결과지를 받은 직후에도 스캔본 링크는 받는다. 같은 것을 다시 누르면 429', async () => {
    const code = fresh()
    expect((await REQUEST(reqFor({ code }))).status).toBe(200)
    expect((await REQUEST(reqFor({ code, purpose: 'scan' }))).status).toBe(200)
    expect((await REQUEST(reqFor({ code, purpose: 'scan' }))).status).toBe(429)
    expect(mail.sendMail).toHaveBeenCalledTimes(2)
  })
  it('모르는 purpose는 400', async () => {
    expect((await REQUEST(reqFor({ code: fresh(), purpose: 'admin' }))).status).toBe(400)
  })
  it('채점 완료 수를 함께 돌려준다 — 화면이 「아직 채점된 학생이 없어요」를 낼 근거', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([{
      id: 's1', child_no: 1, child_name: '가', gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
      started_at: '2026-09-22T01:00:00.000Z', submitted_at: '2026-09-22T01:20:00.000Z',
      recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
      writing_mode: 'screen' as const, writing_scan: null,
    }])
    const json = await (await REQUEST(reqFor({ code: fresh() }))).json()
    expect(json.scoredCount).toBe(1)
  })
  it('채점 수는 링크가 처음 보이는 학기의 수다 — 지금 학기에 검사가 있으면 지금 학기, 없으면 검사가 있는 최근 학기(2026-11-05)', async () => {
    const row = (id: string, started_at: string, submitted = true) => ({
      id, child_no: 1, child_name: '가', gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
      started_at, submitted_at: submitted ? started_at : null,
      recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
      writing_mode: 'screen' as const, writing_scan: null,
    })
    // 지난 학기에만 채점된 검사 → 링크는 지난 학기를 보인다 → 1
    vi.mocked(db.classResults).mockResolvedValueOnce([row('s1', '2026-05-01T01:00:00.000Z')])
    expect((await (await REQUEST(reqFor({ code: fresh() }))).json()).scoredCount).toBe(1)
    // 지금 학기에 진행 중인 검사가 있으면 지금 학기를 보인다 → 지난 학기 결과지는 세지 않는다
    vi.mocked(db.classResults).mockResolvedValueOnce([row('s1', '2026-05-01T01:00:00.000Z'), row('s2', '2026-10-01T01:00:00.000Z', false)])
    expect((await (await REQUEST(reqFor({ code: fresh() }))).json()).scoredCount).toBe(0)
  })
})

describe('GET /api/results/[token]', () => {
  const listReq = (token: string) => LIST(new Request(`http://x/api/results/${token}`), { params: Promise.resolve({ token }) })
  const SESSION = {
    id: 's1', child_no: 1, child_name: '김가나', gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
    started_at: '2026-09-22T01:00:00.000Z', submitted_at: '2026-09-22T01:20:00.000Z',
    recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
    writing_mode: 'screen' as const, writing_scan: null,
  }
  beforeEach(() => {
    vi.mocked(db.findClassCodeById).mockResolvedValue(CODE_ROW)
    vi.mocked(db.listRosterAll).mockResolvedValue([
      { child_no: 1, child_name: '김가나', gender: '여', birth_ymd: '190312', consented_at: null, removed: false },
      { child_no: 2, child_name: '김가나', gender: '남', birth_ymd: '190527', consented_at: null, removed: false },
    ])
    vi.mocked(db.classResults).mockResolvedValue([SESSION])
  })
  it('유효 토큰 → 학급 머리글·만점·아이별 행. 명단만 있는 아이는 sessions 빈 배열', async () => {
    const res = await listReq(await createResultsToken(CID, 'test-secret'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.cls).toEqual({ schoolName: '대구가창초등학교', grade: 1, classNo: 2, teacherName: '김서연' })
    // 문장 읽기는 만점이 없는 비율(어절/10초)이라 taskMax에 없다(lib/scoring CountTaskKey)
    expect(json.taskMax).toEqual({ wordReading: 14, writing: 10 })
    // 검사가 한 학기(지금 학기)에만 있으면 학기도 하나다
    expect(json.terms).toHaveLength(1)
    const [term] = json.terms
    expect(term).toMatchObject({ key: '2026-2', label: '2026학년도 2학기', current: true })
    expect(typeof term.provisional).toBe('boolean')
    expect(term.children).toHaveLength(2)
    const [tested, untested] = term.children
    expect(tested.childNo).toBe(1)
    expect(tested.sessions[0]).toMatchObject({ id: 's1', attemptNo: 1, status: 'scored',
      scores: { wordReading: 0, sentenceReading: 0, writing: 0 } })
    expect(untested).toMatchObject({ childNo: 2, sessions: [] })
    expect(db.findClassCodeById).toHaveBeenCalledWith(CID)
    expect(db.classResults).toHaveBeenCalledWith(CID)
  })
  it('쓰기 기록지 QR의 반 표시(sheetTag)와 세션마다 쓰기 방식·스캔 상태를 싣는다 — 스캔본 경로·그림은 싣지 않는다', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([{
      ...SESSION, writing_mode: 'scan', writing_scan: { uploaded_at: '2026-09-30T05:00:00.000Z' },
    }])
    const json = await (await listReq(await createResultsToken(CID, 'test-secret'))).json()
    expect(json.sheetTag).toBe(await classSheetTag(CID))
    expect(json.terms[0].children[0].sessions[0]).toMatchObject({ writingMode: 'scan', scanState: 'uploaded' })
    const text = JSON.stringify(json)
    expect(text).not.toContain('uploaded_at')
    expect(text).not.toContain('writing_scan')
  })
  it('[REGRESSION] 아동 정보가 담긴 응답을 캐시에 남기지 않는다(no-store)', async () => {
    const res = await listReq(await createResultsToken(CID, 'test-secret'))
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  it('[REGRESSION] 응답에 생년월일·전화·내부 경로가 실리지 않는다', async () => {
    const text = await (await listReq(await createResultsToken(CID, 'test-secret'))).text()
    expect(text).not.toContain('190312')
    expect(text).not.toContain('birth')
    expect(text).not.toContain('audio_path')
  })
  it('[REGRESSION] 전부 미녹음인 세션은 verdict가 null이고 complete.writing이 false다 — 치르지도 않은 쓰기의 0점으로 아동을 낙제시키지 않는다(A안, 사용자 확정 2026-09-22)', async () => {
    const res = await listReq(await createResultsToken(CID, 'test-secret'))
    const json = await res.json()
    const session = json.terms[0].children[0].sessions[0]
    expect(session.verdict).toBeNull()
    expect(session.complete.writing).toBe(false)
  })
  // 학급 코드는 만료가 없어 같은 반이 1학기 코드로 2학기에도 검사한다(2026-11-05 학기 구분, 사용자 확정)
  it('[REGRESSION] 학기마다 따로 묶는다 — 2학기 검사는 1학기 검사의 2차 재검사가 아니다. 최근 학기 먼저, 명단은 학기마다', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([
      { ...SESSION, id: 'spring', started_at: '2026-05-01T01:00:00.000Z', submitted_at: '2026-05-01T01:20:00.000Z' },
      { ...SESSION, id: 'fall' },
    ])
    const json = await (await listReq(await createResultsToken(CID, 'test-secret'))).json()
    expect(json.terms.map((t: { key: string; current: boolean }) => [t.key, t.current])).toEqual([['2026-2', true], ['2026-1', false]])
    for (const [t, id] of [[json.terms[0], 'fall'], [json.terms[1], 'spring']] as const) {
      expect(t.children.map((c: { childNo: number }) => c.childNo)).toEqual([1, 2])
      expect(t.children[0].sessions).toEqual([expect.objectContaining({ id, attemptNo: 1 })])
    }
  })
  it('지금 학기에 검사가 없어도 지금 학기 칸은 있다(명단만) — 새 학기에 검사할 반이다', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([
      { ...SESSION, started_at: '2026-05-01T01:00:00.000Z', submitted_at: '2026-05-01T01:20:00.000Z' },
    ])
    const json = await (await listReq(await createResultsToken(CID, 'test-secret'))).json()
    expect(json.terms.map((t: { key: string }) => t.key)).toEqual(['2026-2', '2026-1'])
    expect(json.terms[0].children.every((c: { sessions: unknown[] }) => c.sessions.length === 0)).toBe(true)
  })
  it('만료·변조·형식 오류는 전부 401 한 가지', async () => {
    expect((await listReq(await createResultsToken(CID, 'test-secret', -1))).status).toBe(401)
    expect((await listReq('garbage')).status).toBe(401)
    expect((await listReq(await createResultsToken(CID, 'other-secret'))).status).toBe(401)
    expect(db.classResults).not.toHaveBeenCalled()
  })
  it('코드 행이 삭제됐으면 404', async () => {
    vi.mocked(db.findClassCodeById).mockResolvedValueOnce(null)
    expect((await listReq(await createResultsToken(CID, 'test-secret'))).status).toBe(404)
  })
  it('DB 장애는 500 + 내부 문구 비노출', async () => {
    vi.mocked(db.classResults).mockRejectedValueOnce(new Error('relation missing'))
    const res = await listReq(await createResultsToken(CID, 'test-secret'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).not.toMatch(/relation/)
  })
})

describe('GET /api/results/[token]/sheets.pdf', () => {
  const sheetsReq = (token: string, qs = '') =>
    SHEETS(new Request(`http://x/api/results/${token}/sheets.pdf${qs}`), { params: Promise.resolve({ token }) })
  const scored = (id: string, child_no: number, started_at: string) => ({
    id, child_no, child_name: `아이${child_no}`, gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: ['none'],
    started_at, submitted_at: started_at,
    recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
    writing_mode: 'screen' as const, writing_scan: null,
  })
  const ROWS = [
    scored('a1', 1, '2026-09-21T01:00:00.000Z'),
    scored('a2', 1, '2026-09-22T01:00:00.000Z'),   // 1번의 재검사(최신)
    scored('b1', 3, '2026-09-22T02:00:00.000Z'),
    { ...scored('c1', 5, '2026-09-22T03:00:00.000Z'), submitted_at: null },   // 미제출
  ]
  beforeEach(() => {
    vi.mocked(db.findClassCodeById).mockResolvedValue(CODE_ROW)
    vi.mocked(db.classResults).mockResolvedValue(ROWS)
    vi.mocked(pdf.renderReport).mockResolvedValue(new Uint8Array([1]))
  })
  it('ids 없음 → 지금 학기 채점 완료 전부, 아이당 최신 1장, 번호순. 파일명 「1-2_2026-2학기_결과지_전체_날짜.pdf」', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toMatch(/1-2_2026-2학기_결과지_전체_\d{4}-\d{2}-\d{2}\.pdf/)
    // a2(1번 최신)·b1(3번) 두 장 — a1(옛 차수)·c1(미제출)은 빠진다
    const printed = vi.mocked(pdf.renderReport).mock.calls.map(c => c[0].session.child_name)
    expect(printed).toEqual(['아이1', '아이3'])
    expect(vi.mocked(pdf.renderReport).mock.calls[0][0].session).toMatchObject({ started_at: '2026-09-22T01:00:00.000Z' })
  })
  it('ids로 고르면 그 세션만 — 옛 차수도 고를 수 있다. 여럿이면 「N명」', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1,b1')
    expect(res.status).toBe(200)
    expect(vi.mocked(pdf.renderReport).mock.calls.map(c => c[0].session.started_at))
      .toEqual(['2026-09-21T01:00:00.000Z', '2026-09-22T02:00:00.000Z'])
    expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toContain('1-2_2026-2학기_결과지_2명_')
  })
  it('[REGRESSION] 같은 아이의 1·2차를 고르면 「2명」이 아니라 그 아이 이름 + 2장(2026-10-12 점검)', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1,a2')
    expect(res.status).toBe(200)
    const name = decodeURIComponent(res.headers.get('content-disposition') ?? '')
    expect(name).toMatch(/01_아이1_2장_\d{4}-\d{2}-\d{2}\.pdf/)
    expect(name).not.toContain('명_')
  })
  it('[REGRESSION] 같은 id를 두 번 주면 한 장만 — 같은 장이 두 번 붙고 「2명」이 되지 않게', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1,a1')
    expect(res.status).toBe(200)
    // 한 장이면 관리자 규약 파일명(「N명」이 아니다) — 렌더 함수가 바뀌어도 응답만으로 판정한다
    expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toContain('01_아이1_1차_2026-09-21.pdf')
  })
  it('한 장이면 관리자 규약 파일명 + 재검사가 있으면 차수', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1')
    expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toContain('01_아이1_1차_2026-09-21.pdf')
  })
  it('[REGRESSION] 다른 학급 세션 id를 끼워 넣으면 403 — 토큰 하나로 다른 반을 열 수 없다', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1,zz-other-class')
    expect(res.status).toBe(403)
    expect(pdf.renderReport).not.toHaveBeenCalled()
  })
  it('[REGRESSION] 명단에서 뺀 아이의 검사를 ids로 고르면 다른 학급 id처럼 403 — 화면 표에 없는 검사를 링크로 받지 않게(2026-11-07 통합 점검)', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValueOnce([
      { child_no: 3, child_name: '아이3', gender: '여', birth_ymd: '190312', consented_at: null, removed: true },
    ])
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1,b1')
    expect(res.status).toBe(403)
    expect(pdf.renderReport).not.toHaveBeenCalled()
  })
  it('채점 완료가 아닌 세션(미제출)을 고르면 400', async () => {
    expect((await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=c1')).status).toBe(400)
  })
  it('채점 완료 세션이 하나도 없으면 400', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([ROWS[3]])
    expect((await sheetsReq(await createResultsToken(CID, 'test-secret'))).status).toBe(400)
  })
  it('토큰 불량 401 · 코드 삭제 404', async () => {
    expect((await sheetsReq('bad')).status).toBe(401)
    vi.mocked(db.findClassCodeById).mockResolvedValueOnce(null)
    expect((await sheetsReq(await createResultsToken(CID, 'test-secret'))).status).toBe(404)
  })
  // 관리자 학급별 받기(담당자 요청 2026-10-24) — 같은 학급을 관리자가 받든 선생님이 받든 같은 파일이어야 한다
  const adminReq = (id: string, qs = '') =>
    ADMIN_SHEETS(new Request(`http://x/api/admin/codes/${id}/sheets.pdf${qs}`), { params: Promise.resolve({ id }) })
  it('관리자 학급별 받기는 선생님 [전체 PDF 다운로드]와 같은 파일 — 같은 장·같은 순서, 파일명은 앞에 학교만 붙는다', async () => {
    const printed = () => vi.mocked(pdf.renderReport).mock.calls.map(c => c[0])
    const teacher = await sheetsReq(await createResultsToken(CID, 'test-secret'))
    const teacherPages = printed()
    vi.mocked(pdf.renderReport).mockClear()
    // 관리자 경로는 고르지 않는다 — ids를 실어도 전체다
    const admin = await adminReq(CID, '?ids=a1')
    expect(admin.status).toBe(200)
    expect(db.findClassCodeById).toHaveBeenLastCalledWith(CID)
    expect(printed()).toEqual(teacherPages)
    // 여러 학교의 「1-2_결과지_전체」가 관리자 폴더 하나에 섞이지 않게
    const fileName = (r: Response) => decodeURIComponent(r.headers.get('content-disposition')!.split("''")[1])
    expect(fileName(admin)).toBe(`대구가창초등학교_${fileName(teacher)}`)
    expect(fileName(teacher)).toMatch(/^1-2_2026-2학기_결과지_전체_/)
    expect(admin.headers.get('cache-control')).toBe('no-store')
  })
  it('관리자 학급별 받기 — 잘못된 id는 400이고 DB를 읽지 않는다(가드 순서) · 채점된 아이가 없으면 400 · 코드가 없으면 404', async () => {
    expect((await adminReq('nope')).status).toBe(400)
    expect(db.classResults).not.toHaveBeenCalled()
    vi.mocked(db.classResults).mockResolvedValueOnce([ROWS[3]])
    const none = await adminReq(CID)
    expect(none.status).toBe(400)
    expect((await none.json()).error).toContain('내려받을 수 있는 결과지가 없어요')
    vi.mocked(db.findClassCodeById).mockResolvedValueOnce(null)
    expect((await adminReq(CID)).status).toBe(404)
  })
  // 학기 구분(2026-11-05, 사용자 확정 — 담당자 회신 아님)
  describe('학기', () => {
    const SPRING = [scored('p1', 1, '2026-05-01T01:00:00.000Z'), scored('p7', 7, '2026-05-02T01:00:00.000Z')]
    it('전체는 고른 학기 안에서만 — 기본은 지금 학기, ?term=으로 지난 학기', async () => {
      vi.mocked(db.classResults).mockResolvedValue([...SPRING, ...ROWS])
      const token = await createResultsToken(CID, 'test-secret')
      const kids = () => vi.mocked(pdf.renderReport).mock.calls.map(c => c[0].session.child_name)
      await sheetsReq(token)
      expect(kids()).toEqual(['아이1', '아이3'])            // 1학기의 7번은 섞이지 않는다
      vi.mocked(pdf.renderReport).mockClear()
      const res = await sheetsReq(token, '?term=2026-1')
      expect(kids()).toEqual(['아이1', '아이7'])
      expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toMatch(/1-2_2026-1학기_결과지_전체_/)
      // 관리자 학급별 받기도 같은 학기 규칙
      vi.mocked(pdf.renderReport).mockClear()
      await adminReq(CID, '?term=2026-1')
      expect(kids()).toEqual(['아이1', '아이7'])
    })
    it('형식이 아닌 학기는 400이고 DB를 읽지 않는다', async () => {
      expect((await sheetsReq(await createResultsToken(CID, 'test-secret'), '?term=2026-3')).status).toBe(400)
      expect((await adminReq(CID, '?term=x')).status).toBe(400)
      expect(db.classResults).not.toHaveBeenCalled()
    })
    it('[REGRESSION] 차수는 학기 안에서 센다 — 1학기·2학기에 한 번씩 검사한 아이의 한 장에는 「_N차」가 붙지 않는다', async () => {
      vi.mocked(db.classResults).mockResolvedValue([scored('p3', 3, '2026-05-01T01:00:00.000Z'), ...ROWS])
      const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=b1')
      expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toContain('03_아이3_2026-09-22.pdf')
    })
    it('고른 검사가 여러 학기면 파일 이름에 학기를 붙이지 않는다', async () => {
      vi.mocked(db.classResults).mockResolvedValue([...SPRING, ...ROWS])
      const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=p7,b1')
      expect(decodeURIComponent(res.headers.get('content-disposition') ?? '')).toMatch(/1-2_결과지_2명_/)
    })
  })
  // 아래 넷은 전수 점검(2026-09-22)에서 나온 것들이다.
  it('[REGRESSION] 최신이 중단된 재검사인 아이도 전체에 포함된다 — 채점된 앞 차수를 내보낸다', async () => {
    vi.mocked(db.classResults).mockResolvedValueOnce([
      scored('r1', 2, '2026-09-21T01:00:00.000Z'),
      { ...scored('r2', 2, '2026-09-22T01:00:00.000Z'), submitted_at: null },
    ])
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'))
    expect(res.status).toBe(200)
    expect(vi.mocked(pdf.renderReport).mock.calls.map(c => c[0].session.started_at)).toEqual(['2026-09-21T01:00:00.000Z'])
  })
  it('[REGRESSION] `?ids=`(빈 값)은 「아무도 고르지 않음」이다 — 전체로 해석해 반 전체를 내보내지 않는다', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=')
    expect(res.status).toBe(400)
    expect(pdf.renderReport).not.toHaveBeenCalled()
  })
  it('[REGRESSION] ids를 여러 번 실어도 전부 받는다 — 첫 값만 쓰면 나머지 아이가 조용히 빠진다', async () => {
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=a1&ids=b1')
    expect(res.status).toBe(200)
    expect(vi.mocked(pdf.renderReport).mock.calls).toHaveLength(2)
  })
  it('장수 상한을 넘으면 400 — 유효 토큰 하나로 함수 제한시간을 넘기지 못하게', async () => {
    // 서로 다른 세션 61개 — 같은 id를 되풀이하면 중복 제거로 한 장이 돼 상한을 시험하지 못한다
    const rows = Array.from({ length: 61 }, (_, i) => scored(`m${i}`, i + 1, '2026-09-22T01:00:00.000Z'))
    vi.mocked(db.classResults).mockResolvedValue(rows)
    const res = await sheetsReq(await createResultsToken(CID, 'test-secret'), `?ids=${rows.map(r => r.id).join(',')}`)
    expect(res.status).toBe(400)
    expect(pdf.renderReport).not.toHaveBeenCalled()
  })
  it('[REGRESSION] 쪽 순서는 번호순·차수순 — 화면의 「Fail 먼저」나 선생님이 체크한 순서를 따르지 않는다', async () => {
    // 5번은 Fail — 읽기는 전부 미녹음(X·0어절), 쓰기는 전부 「못 씀」
    const fail5 = { ...scored('f5', 5, '2026-09-22T04:00:00.000Z'),
      writing_answers: Array.from({ length: 10 }, (_, i) => ({ item_code: `ww${String(i + 1).padStart(2, '0')}`, can_write: false })) }
    const rows = [...ROWS.slice(0, 3), fail5]
    vi.mocked(db.classResults).mockResolvedValue(rows)
    const children = buildChildren([], rows)
    expect(childVerdict(children[0])).toBe('risk')   // 전제: 화면 목록에서는 5번이 맨 위다
    expect(children[0].childNo).toBe(5)
    const names = () => vi.mocked(pdf.renderReport).mock.calls.map(c => `${c[0].session.child_name}@${c[0].session.started_at.slice(8, 10)}`)

    await sheetsReq(await createResultsToken(CID, 'test-secret'))
    expect(names()).toEqual(['아이1@22', '아이3@22', '아이5@22'])

    vi.mocked(pdf.renderReport).mockClear()
    await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=f5,b1,a2,a1')
    expect(names()).toEqual(['아이1@21', '아이1@22', '아이3@22', '아이5@22'])
  })
  it('renderReport 입력은 관리자 PDF와 같다 — 제출된 세션은 미녹음 X·0점이 채워진다', async () => {
    await sheetsReq(await createResultsToken(CID, 'test-secret'), '?ids=b1')
    const input = vi.mocked(pdf.renderReport).mock.calls[0][0]
    expect(input.form.id).toBe('KODYS-G1')
    expect(input.marks.rw01).toBe(false)
    expect(input.sentences.rs01).toBe(0)
    expect(input.times.rs01).toBe(20)   // 녹음 없는 문장의 읽은 시간 = 제한 시간 — 관리자 PDF와 같은 기본값
    expect(input.session).toMatchObject({ school_name: '대구가창초등학교', grade: 1, child_name: '아이3',
      birth_ymd: '190312', checklist: ['none'] })   // 관리자 PDF와 같은 문서 — 머리글·체크리스트도 찍힌다
  })
})

describe('명단에서 뺀 아이 (사용자 확정 2026-11-05)', () => {
  const S = (id: string, childNo: number, started_at = '2026-09-22T01:00:00.000Z') => ({
    id, child_no: childNo, child_name: `아이${childNo}`, gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
    started_at, submitted_at: null,
    recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
    writing_mode: 'screen' as const, writing_scan: null,
  })
  beforeEach(() => {
    vi.mocked(db.findClassCodeById).mockResolvedValue(CODE_ROW)
    vi.mocked(db.listRosterAll).mockResolvedValue([
      { child_no: 1, child_name: '아이1', gender: '여', birth_ymd: '190312', consented_at: null, removed: false },
      { child_no: 2, child_name: '아이2', gender: '남', birth_ymd: '190527', consented_at: null, removed: true },
    ])
    vi.mocked(db.classResults).mockResolvedValue([S('s1', 1), S('s2', 2), S('s3', 2)])
  })
  it('목록: 뺀 아이는 표에서 빠지고 removed에 검사 수와 함께 온다(생년월일 없음)', async () => {
    const token = await createResultsToken(CID, 'test-secret')
    const json = await (await LIST(new Request('http://x'), { params: Promise.resolve({ token }) })).json()
    expect(json.terms).toHaveLength(1)
    const children = json.terms[0].children
    expect(children.map((c: { childNo: number }) => c.childNo)).toEqual([1])
    expect(children[0].inRoster).toBe(true)
    expect(json.removed).toEqual([{ childNo: 2, name: '아이2', gender: '남', tests: 2 }])
    expect(json.children).toBeUndefined()   // 표는 학기마다(terms)만 — 학기를 섞은 children은 싣지 않는다
  })
  it('학기가 여럿이어도: 뺀 아이는 어느 학기의 표에도 없고 removed에 한 번만(검사 수는 모든 학기 합)', async () => {
    vi.mocked(db.classResults).mockResolvedValue([
      S('s1', 1), S('s2', 2), S('p1', 1, '2026-05-12T01:00:00.000Z'), S('p2', 2, '2026-05-12T01:00:00.000Z'),
      // 뺀 아이 검사만 있던 학기(2025-2)는 빈 칸으로 생기지 않는다
      S('o2', 2, '2025-10-01T01:00:00.000Z'),
    ])
    const token = await createResultsToken(CID, 'test-secret')
    const json = await (await LIST(new Request('http://x'), { params: Promise.resolve({ token }) })).json()
    expect(json.terms.map((t: { key: string }) => t.key)).toEqual(['2026-2', '2026-1'])
    for (const t of json.terms as { children: { childNo: number; sessions: unknown[] }[] }[]) {
      expect(t.children.map(c => c.childNo)).toEqual([1])
      expect(t.children[0].sessions).toHaveLength(1)
    }
    expect(json.removed).toEqual([{ childNo: 2, name: '아이2', gender: '남', tests: 3 }])
  })
  it('빼기·되살리기 라우트: 토큰의 학급으로만, 없는 번호 404, 만료 토큰 401', async () => {
    const token = await createResultsToken(CID, 'test-secret')
    const post = (t: string, body: unknown) => ROSTER(new Request('http://x', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ token: t }) })
    vi.mocked(db.setRosterRemoved).mockResolvedValue('ok')
    expect((await post(token, { childNo: 2, removed: false })).status).toBe(200)
    expect(db.setRosterRemoved).toHaveBeenCalledWith(CID, 2, false)
    vi.mocked(db.setRosterRemoved).mockResolvedValue('missing')
    expect((await post(token, { childNo: 9, removed: true })).status).toBe(404)
    expect((await post('bad.token', { childNo: 2, removed: true })).status).toBe(401)
    expect((await post(token, { childNo: 2 })).status).toBe(400)
  })
})
