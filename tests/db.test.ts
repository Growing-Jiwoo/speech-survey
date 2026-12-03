import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// 라우트 테스트는 lib/db를 통째로 모킹하므로, 여기서는 supabase 클라이언트만 스텁해
// db.ts의 분기 로직(제출 상태 구분·업로드 재시도·삭제 페이지네이션·잠금 판정)을 실제로 실행한다.
//
// 스텁 설계: from(테이블) 호출마다 큐에 넣어 둔 응답을 순서대로 소비하는 체이너블(thenable) 프록시.
// 어떤 체인(.update().eq().is().select() / .select().maybeSingle() …)이든 await 시점에 준비된
// 응답이 나온다 — 쿼리 문법이 아니라 "결과에 따른 분기"를 검증하는 것이 목적.

const tableQueues = new Map<string, unknown[]>()
const fromCalls: string[] = []
/** storage.from(버킷) 호출 순서 — 녹음과 쓰기 기록지 스캔본이 다른 버킷이라 어느 쪽을 건드렸는지 가른다 */
const storageBuckets: string[] = []
const storage = {
  list: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
  createSignedUrl: vi.fn(),
}

// insert() 인자 캡처: 테이블별로 넘어온 insert payload를 그대로 쌓아 둔다.
// (createSession처럼 "어느 필드가 어느 컬럼으로 가는지"를 검증해야 하는 테스트가 읽는다.)
const insertCallsByTable = new Map<string, unknown[]>()
/** update() 인자 캡처. insert와 같은 이유다 — updateSessionIdentity처럼 "어느 값이 어느
 *  컬럼으로 가는지"와 "원본을 덮어쓰지 않는지"는 결과가 아니라 **인자**로만 검증된다. */
const updateCallsByTable = new Map<string, unknown[]>()
/** delete()·eq()·select() 인자 캡처. 이 세 개는 결과에 흔적을 남기지 않아 인자로만 검증된다 —
 *  "롤백이 정말 **삭제**였는지(조회로 바뀌지 않았는지)"와 "어느 행을 지웠는지",
 *  그리고 "어떤 컬럼을 골랐는지"가 그렇다. 컬럼 목록은 `as unknown as` 캐스팅 때문에
 *  타입으로는 전혀 안 잡힌다(컬럼을 빼도 tsc는 통과한다). */
const deleteCallsByTable = new Map<string, unknown[]>()
const eqCallsByTable = new Map<string, unknown[]>()
const selectCallsByTable = new Map<string, unknown[]>()
/** order() 인자 캡처. 정렬도 결과에 흔적을 남기지 않는다 — 스텁이 큐에 넣어 둔 배열을 그대로
 *  돌려주므로 `.order()`를 지워도 반환값은 같다. 명단 순서는 관리자가 교사 명렬표와 눈으로
 *  맞춰 보는 근거라, 인자로 못 박지 않으면 정렬이 사라진 것을 아무도 모른다. */
const orderCallsByTable = new Map<string, unknown[]>()
/** upsert() 페이로드·in() 인자 캡처. 채점 저장은 upsert 한 방이라 결과로는 **어느 열에 어떤 값이
 *  갔는지**(sentence_times.seconds)가 안 드러나고, 교체 삭제의 범위(in)도 인자로만 보인다. */
const upsertCallsByTable = new Map<string, unknown[]>()
const inCallsByTable = new Map<string, unknown[]>()

type Captured = 'insert' | 'update' | 'delete' | 'eq' | 'select' | 'order' | 'upsert' | 'in'
const BUCKETS: Record<Captured, Map<string, unknown[]>> = {
  insert: insertCallsByTable, update: updateCallsByTable,
  delete: deleteCallsByTable, eq: eqCallsByTable, select: selectCallsByTable,
  order: orderCallsByTable, upsert: upsertCallsByTable, in: inCallsByTable,
}

function chain(result: unknown, capture?: (kind: Captured, args: unknown[]) => void) {
  const target = () => {}
  const proxy: unknown = new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then')
        return (resolve: (v: unknown) => void) => resolve(result)
      if (typeof prop === 'string' && prop in BUCKETS && capture)
        return (...args: unknown[]) => { capture(prop as Captured, args); return proxy }
      return () => proxy
    },
    apply() { return proxy },
  })
  return proxy
}

vi.mock('@/lib/supabase', () => ({
  sb: () => ({
    from(table: string) {
      fromCalls.push(table)
      const queue = tableQueues.get(table)
      const result = queue && queue.length > 0 ? queue.shift() : { data: null, error: null }
      return chain(result, (kind, args) => {
        const bucket = BUCKETS[kind]
        const calls = bucket.get(table) ?? []
        // insert/update/upsert는 payload 한 덩이가 관심사, 나머지(delete/eq/select/order/in)는 인자 자체가 관심사다.
        calls.push(kind === 'insert' || kind === 'update' || kind === 'upsert' ? args[0] : args)
        bucket.set(table, calls)
      })
    },
    storage: { from: (bucket: string) => { storageBuckets.push(bucket); return storage } },
    rpc: vi.fn().mockResolvedValue({ error: null }),
  }),
}))

import {
  approveApplication, approveClassCode, childTestState, classResults, countSessionRecordings, createSession, deleteClassCode, deleteSession, exportSessions, findClassCode, findClassCodeById, insertApplication, insertClassCode, isLoginLocked, listClassCodes, listRoster, listSessions, rosterWithTested, saveScores, sessionDetail, sessionState, submitSession, updateClassCodeEmail, updateSessionIdentity, uploadRecording, addRosterChild, setRosterRemoved, listRosterAll,
  saveWriting, scanUploadTarget, latestSubmittedSessionId, uploadScanObject, upsertWritingScan, removeScanObjects, signedScanUrl, unlinkWritingScan,
  restoreWritingScan, scanUploadedAt,
  type ClassCodeRow,
} from '@/lib/db'

const SID = '11111111-1111-4111-8111-111111111111'
/** submitSession 호출 헬퍼 — 테스트가 신경 쓰는 필드만 넘긴다 */
const submit = (over: Partial<Parameters<typeof submitSession>[0]> = {}) => submitSession({
  sessionId: SID, writingMode: 'screen', writing: [], sentenceWriting: [], checklist: [],
  ...over,
})

const enqueue = (table: string, result: unknown) => {
  const q = tableQueues.get(table) ?? []
  q.push(result)
  tableQueues.set(table, q)
}

beforeEach(() => {
  tableQueues.clear()
  fromCalls.length = 0
  storageBuckets.length = 0
  insertCallsByTable.clear()
  updateCallsByTable.clear()
  deleteCallsByTable.clear()
  eqCallsByTable.clear()
  selectCallsByTable.clear()
  orderCallsByTable.clear()
  upsertCallsByTable.clear()
  inCallsByTable.clear()
  vi.clearAllMocks()
  storage.upload.mockResolvedValue({ error: null })
  storage.remove.mockResolvedValue({ error: null })
  storage.list.mockResolvedValue({ data: [], error: null })
})


/** 학기 구분 테스트의 「지금」(2026학년도 2학기)과 같은 학기·지난 학기의 검사 시각 */
const NOW = '2026-11-05T03:00:00Z'
const NOW_TERM = '2026-10-01T01:00:00Z'
const LAST_TERM = '2026-05-01T01:00:00Z'
/** 「지금」을 NOW로 고정하고 부른다 */
async function atNow<T>(fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW))
  try { return await fn() } finally { vi.useRealTimers() }
}

describe('submitSession — 쓰기 답을 먼저 넣고 submitted_at을 마지막에 확정한다', () => {
  /** 선행 상태 조회(sessionState) 응답 — 모든 케이스가 이걸 먼저 소비한다 */
  const openSession = () => enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })

  it('낱말쓰기 있음 → writing_answers upsert 뒤 sessions 확정 순서로 ok', async () => {
    openSession()
    enqueue('writing_answers', { error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    const result = await submit({ writing: [{ itemCode: 'ww01', canWrite: true }], checklist: ['none'] })
    expect(result).toBe('ok')
    // 확정(sessions 두 번째)이 답 저장보다 **뒤**여야 한다 — 순서가 이 함수의 요점이다
    expect(fromCalls).toEqual(['sessions', 'writing_answers', 'sessions'])
  })

  it('문장쓰기(G2)도 확정보다 먼저 저장된다', async () => {
    openSession()
    enqueue('sentence_scores', { error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({ sentenceWriting: [{ itemCode: 'sw01', words: 2 }] })).toBe('ok')
    expect(fromCalls).toEqual(['sessions', 'sentence_scores', 'sessions'])
  })

  it('쓰기 답이 비어 있으면 답 테이블을 건드리지 않는다', async () => {
    openSession()
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({})).toBe('ok')
    expect(fromCalls).toEqual(['sessions', 'sessions'])
  })

  it('[REGRESSION] 쓰기 답 저장이 실패하면 submitted_at을 확정하지 않는다 — 재시도가 409로 막히면 그 점수는 영구 유실이다', async () => {
    openSession()
    enqueue('writing_answers', { error: { message: 'duplicate key' } })
    await expect(submit({ writing: [{ itemCode: 'ww01', canWrite: false }] })).rejects.toThrow('duplicate key')
    // sessions 확정 호출이 일어나지 않았어야 한다(선행 조회 1회뿐)
    expect(fromCalls).toEqual(['sessions', 'writing_answers'])
  })

  it('이미 제출된 세션은 답을 덮어쓰지 않고 already_submitted (409 신호)', async () => {
    enqueue('sessions', { data: { submitted_at: '2026-07-15T00:00:00Z', grade: 1 }, error: null })
    expect(await submit({ writing: [{ itemCode: 'ww01', canWrite: true }] })).toBe('already_submitted')
    expect(fromCalls).toEqual(['sessions'])   // 제출 잠금 — 쓰기 테이블에 손대지 않는다
  })

  it('미존재 세션은 답을 넣지 않고 not_found (404 신호)', async () => {
    enqueue('sessions', { data: null, error: null })
    expect(await submit({ writing: [{ itemCode: 'ww01', canWrite: true }] })).toBe('not_found')
    expect(fromCalls).toEqual(['sessions'])   // FK 위반으로 던지는 대신 404를 준다
  })

  it('확정 직전에 다른 기기가 제출하면(0건) 상태를 다시 읽어 already_submitted', async () => {
    openSession()
    enqueue('sessions', { data: [], error: null })                                       // 확정 0건
    enqueue('sessions', { data: { submitted_at: '2026-07-15T00:00:00Z' }, error: null })  // 재조회
    expect(await submit({})).toBe('already_submitted')
  })

  it('확정 직전에 세션이 삭제되면(0건) not_found', async () => {
    openSession()
    enqueue('sessions', { data: [], error: null })
    enqueue('sessions', { data: null, error: null })
    expect(await submit({})).toBe('not_found')
  })
})

describe('sessionDetail — 7개 병렬 조회 결과가 각자 올바른 필드로 배선된다', () => {
  it('sessions/recordings/writing_answers/reading_marks/sentence_scores/sentence_times/writing_scans 응답이 교차되지 않고 그대로 매핑된다', async () => {
    enqueue('sessions', { data: { id: SID, child_name: '세션전용이름' }, error: null })
    enqueue('recordings', { data: [{ item_code: 'rc01', attempt_no: 1, audio_path: 'p/rc01-1.webm', duration_sec: 3, created_at: '2026-08-01T00:00:00Z' }], error: null })
    enqueue('writing_answers', { data: [{ item_code: 'ww01', can_write: true }], error: null })
    enqueue('reading_marks', { data: [{ item_code: 'rw01', correct: true }, { item_code: 'rw02', correct: false }], error: null })
    enqueue('sentence_scores', { data: [{ item_code: 'rs01', words: 7 }], error: null })
    enqueue('sentence_times', { data: [{ item_code: 'rs01', seconds: 4.5 }], error: null })
    const SCAN = { session_id: SID, path: `${SID}/1.jpg`, content_type: 'image/jpeg', bytes: 10, uploaded_at: '2026-09-30T00:00:00Z' }
    enqueue('writing_scans', { data: SCAN, error: null })

    const result = await sessionDetail(SID)

    expect(fromCalls).toEqual(['sessions', 'recordings', 'writing_answers', 'reading_marks', 'sentence_scores', 'sentence_times', 'writing_scans'])
    expect(result.scan).toEqual(SCAN)
    expect(result.session).toEqual({ id: SID, child_name: '세션전용이름' })
    expect(result.recordings).toEqual([{ item_code: 'rc01', attempt_no: 1, audio_path: 'p/rc01-1.webm', duration_sec: 3, created_at: '2026-08-01T00:00:00Z' }])
    expect(result.writing).toEqual([{ item_code: 'ww01', can_write: true }])
    expect(result.marks).toEqual([{ item_code: 'rw01', correct: true }, { item_code: 'rw02', correct: false }])
    expect(result.sentences).toEqual([{ item_code: 'rs01', words: 7 }])
    expect(result.times).toEqual([{ item_code: 'rs01', seconds: 4.5 }])
    expect(selectCallsByTable.get('sentence_times')).toEqual([['item_code, seconds']])
  })
  it('스캔본이 없으면 scan은 null(화면 방식이거나 아직 안 올렸다)', async () => {
    enqueue('sessions', { data: { id: SID }, error: null })
    expect((await sessionDetail(SID)).scan).toBeNull()
  })
})

describe('sessionDetail — 읽은 시간 조회 실패', () => {
  it('[REGRESSION] sentence_times 조회가 실패하면(마이그레이션 005 미실행 등) 던진다 — 「시간 없음」으로 조용히 넘기지 않는다', async () => {
    // 조용히 빈 배열로 넘기면 모든 검사가 「채점 전」으로 보이고, 채점자가 넣은 시간은 저장에서 사라진다.
    enqueue('sessions', { data: { id: SID }, error: null })
    enqueue('sentence_times', { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.sentence_times'" } })
    await expect(sessionDetail(SID)).rejects.toThrow()
  })
})

describe('sessionState', () => {
  it('행 없음 → missing', async () => {
    enqueue('sessions', { data: null, error: null })
    expect((await sessionState(SID)).state).toBe('missing')
  })
  it('submitted_at null → open', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    expect((await sessionState(SID)).state).toBe('open')
  })
  it('submitted_at 존재 → submitted', async () => {
    enqueue('sessions', { data: { submitted_at: '2026-07-15T00:00:00Z', grade: 2 }, error: null })
    expect((await sessionState(SID)).state).toBe('submitted')
  })
  it('학년을 함께 돌려준다 — 라우트가 세션의 검사지로 문항 코드를 검증한다', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 2 }, error: null })
    expect((await sessionState(SID)).grade).toBe(2)
  })
})

describe('uploadRecording — 스토리지 업로드 1회 자동 재시도', () => {
  it('1차 실패 후 재시도 성공 → 예외 없이 완료(업로드 2회 호출)', async () => {
    storage.upload
      .mockResolvedValueOnce({ error: { message: 'timeout' } })
      .mockResolvedValueOnce({ error: null })
    await uploadRecording('p/a.webm', Buffer.from([1]), 'audio/webm')
    expect(storage.upload).toHaveBeenCalledTimes(2)
  })

  it('2회 연속 실패 → "녹음 업로드 실패" 예외', async () => {
    storage.upload.mockResolvedValue({ error: { message: 'boom' } })
    await expect(uploadRecording('p/a.webm', Buffer.from([1]), 'audio/webm'))
      .rejects.toThrow(/녹음 업로드 실패/)
    expect(storage.upload).toHaveBeenCalledTimes(2)
  })
})

describe('deleteSession — PII 파기는 스토리지 전체 페이지네이션 후 행 삭제', () => {
  const obj = (name: string) => ({ name })

  it('[REGRESSION] 100개 초과 녹음도 전부 수집해 한 번에 제거한다 (list 기본 상한 100 함정)', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => obj(`a${i}.webm`))
    const page2 = Array.from({ length: 40 }, (_, i) => obj(`b${i}.webm`))
    storage.list
      .mockResolvedValueOnce({ data: page1, error: null })
      .mockResolvedValueOnce({ data: page2, error: null })
    enqueue('sessions', { data: null, error: null }) // delete().eq()

    await deleteSession(SID)

    // 녹음 두 쪽 + 쓰기 기록지 스캔본 한 쪽(비어 있음)
    expect(storage.list).toHaveBeenCalledTimes(3)
    expect(storage.list).toHaveBeenNthCalledWith(1, SID, { limit: 100, offset: 0 })
    expect(storage.list).toHaveBeenNthCalledWith(2, SID, { limit: 100, offset: 100 })
    expect(storage.list).toHaveBeenNthCalledWith(3, SID, { limit: 100, offset: 0 })
    expect(storageBuckets).toEqual(['recordings', 'recordings', 'recordings', 'writing-scans'])
    expect(storage.remove).toHaveBeenCalledTimes(1)
    expect(storage.remove.mock.calls[0][0]).toHaveLength(140)
    expect(storage.remove.mock.calls[0][0][0]).toBe(`${SID}/a0.webm`)
    expect(fromCalls).toEqual(['sessions'])
  })

  it('그 검사 하나만 지운다 — 행은 id 하나로만 거르고 스토리지는 그 id 폴더만 본다(같은 아이의 다른 회차는 남는다, 담당자 질문 2026-10-24)', async () => {
    enqueue('sessions', { data: null, error: null })
    await deleteSession(SID)
    expect(deleteCallsByTable.get('sessions')).toHaveLength(1)
    expect(eqCallsByTable.get('sessions')).toEqual([['id', SID]])
    expect(storage.list.mock.calls.map(c => c[0])).toEqual([SID, SID])
  })

  it('쓰기 기록지 스캔본(아이 필적)도 행보다 먼저 지운다 — 버킷이 달라 녹음만 지우면 남는다', async () => {
    storage.list
      .mockResolvedValueOnce({ data: [obj('p_rw_meaning_1.webm')], error: null })
      .mockResolvedValueOnce({ data: [obj('1727650000000.jpg'), obj('1727651111111.jpg')], error: null })
    enqueue('sessions', { data: null, error: null })
    await deleteSession(SID)
    expect(storage.remove).toHaveBeenCalledTimes(2)
    expect(storage.remove.mock.calls[1][0]).toEqual([`${SID}/1727650000000.jpg`, `${SID}/1727651111111.jpg`])
    expect(storageBuckets.at(-1)).toBe('writing-scans')
    expect(fromCalls).toEqual(['sessions'])
  })

  it('스캔본 목록 조회가 실패해도 행 삭제로 진행하지 않는다(고아 필적 방지)', async () => {
    storage.list
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'scan bucket down' } })
    await expect(deleteSession(SID)).rejects.toThrow('scan bucket down')
    expect(fromCalls).toEqual([])
  })

  it('녹음이 없으면 remove 없이 행만 삭제', async () => {
    storage.list.mockResolvedValueOnce({ data: [], error: null })
    enqueue('sessions', { data: null, error: null })
    await deleteSession(SID)
    expect(storage.remove).not.toHaveBeenCalled()
    expect(fromCalls).toEqual(['sessions'])
  })

  it('스토리지 목록 조회 실패 시 행 삭제로 진행하지 않는다 (고아 오디오 방지)', async () => {
    storage.list.mockResolvedValueOnce({ data: null, error: { message: 'storage down' } })
    await expect(deleteSession(SID)).rejects.toThrow('storage down')
    expect(fromCalls).toEqual([]) // sessions delete 미도달 → 관리자가 재시도 가능
  })
})

describe('isLoginLocked — 임계 도달 + 잠금 시각 이내일 때만 true', () => {
  const future = new Date(Date.now() + 60_000).toISOString()
  const past = new Date(Date.now() - 60_000).toISOString()

  it('기록 없음 → false', async () => {
    enqueue('login_attempts', { data: null, error: null })
    expect(await isLoginLocked('1.2.3.4', 5)).toBe(false)
  })
  it('실패 수 임계 미달 → false', async () => {
    enqueue('login_attempts', { data: { fail_count: 4, locked_until: future }, error: null })
    expect(await isLoginLocked('1.2.3.4', 5)).toBe(false)
  })
  it('임계 도달했지만 잠금 만료 → false', async () => {
    enqueue('login_attempts', { data: { fail_count: 9, locked_until: past }, error: null })
    expect(await isLoginLocked('1.2.3.4', 5)).toBe(false)
  })
  it('임계 도달 + 잠금 유효 → true', async () => {
    enqueue('login_attempts', { data: { fail_count: 5, locked_until: future }, error: null })
    expect(await isLoginLocked('1.2.3.4', 5)).toBe(true)
  })
})

describe('countSessionRecordings', () => {
  it('count 값 그대로, null이면 0', async () => {
    enqueue('recordings', { count: 7, error: null })
    expect(await countSessionRecordings(SID)).toBe(7)
    enqueue('recordings', { count: null, error: null })
    expect(await countSessionRecordings(SID)).toBe(0)
  })
})

/** insertClassCode 유효 픽스처(NewClassCodeInput 형태) */
const NEW_CODE_INPUT = {
  code: 'ABCDEF',
  schoolRegion: '서울특별시교육청', schoolId: 'S001', schoolName: '테스트초등학교',
  grade: 1, classNo: 2,
  teacherName: '김교사', teacherPhone: '01012345678', teacherEmail: null,
}

describe('class_codes', () => {
  it('insertClassCode: unique 충돌(23505)이면 duplicate를 돌려준다 (던지지 않는다)', async () => {
    enqueue('class_codes', { data: null, error: { message: 'dup', code: '23505' } })
    expect(await insertClassCode(NEW_CODE_INPUT)).toBe('duplicate')
  })
  it('deleteClassCode: FK 위반(23503)이면 in_use', async () => {
    enqueue('class_codes', { data: null, error: { message: 'fk', code: '23503' } })
    expect(await deleteClassCode('11111111-1111-1111-1111-111111111111')).toBe('in_use')
  })
  it('childTestState: 제출본이 있으면 submitted가 미제출보다 우선', async () => {
    enqueue('sessions', { data: [{ started_at: NOW_TERM, submitted_at: null }, { started_at: NOW_TERM, submitted_at: NOW_TERM }], error: null })
    expect(await atNow(() => childTestState('cc-1', 3))).toBe('submitted')
  })
  it('childTestState: 미제출만 있으면 inProgress', async () => {
    enqueue('sessions', { data: [{ started_at: NOW_TERM, submitted_at: null }], error: null })
    expect(await atNow(() => childTestState('cc-1', 3))).toBe('inProgress')
  })
  it('[REGRESSION] childTestState: 지난 학기 검사는 세지 않는다 — 1학기에 검사한 아이를 2학기에 검사하는 것은 재검사가 아니다(2026-11-05)', async () => {
    enqueue('sessions', { data: [{ started_at: LAST_TERM, submitted_at: LAST_TERM }], error: null })
    expect(await atNow(() => childTestState('cc-1', 3))).toBeNull()
    enqueue('sessions', { data: [{ started_at: LAST_TERM, submitted_at: LAST_TERM }, { started_at: NOW_TERM, submitted_at: null }], error: null })
    expect(await atNow(() => childTestState('cc-1', 3))).toBe('inProgress')
    expect(selectCallsByTable.get('sessions')).toContainEqual(['started_at, submitted_at'])
  })
  it('childTestState: 행이 없으면 null', async () => {
    enqueue('sessions', { data: [], error: null })
    expect(await childTestState('cc-1', 3)).toBeNull()
  })
})

// 필드마다 값을 다르게 둔다 — 같은 값을 쓰면 컬럼이 뒤바뀌어도 단언이 통과해버려 못 잡는다.
// 특히 grade(3)↔class_no(5), school_region↔school_id처럼 "타입이 같아 뒤바뀌어도 안 들키는 쌍"을
// 서로 다른 값으로 채워 명시적으로 구분한다.
const CLASS_CODE: ClassCodeRow = {
  id: 'cc-1111-aaaa', code: 'K7M2P9',
  school_region: '서울특별시교육청', school_id: 'S001', school_name: '테스트초등학교',
  grade: 3, class_no: 5,
  teacher_name: '김담임', teacher_phone: '01011112222', teacher_email: 'teacher@test.kr',
  created_at: '2026-01-01T00:00:00Z',
  status: 'active', applied_at: null, apply_seq: 1, school_year: 2026, applicant_role: 'homeroom', apply_batch: null,
}

describe('insertApplication — pending 코드 + 명단', () => {
  const ROSTER = [{ childNo: 1, name: '김서아', gender: '여' as const, birthYmd: '190304' }]

  it('pending 코드와 명단을 함께 넣는다', async () => {
    enqueue('class_codes', { data: CLASS_CODE, error: null })
    enqueue('class_roster', { error: null })

    const row = await insertApplication(NEW_CODE_INPUT, ROSTER)

    expect(row).toEqual(CLASS_CODE)
    // 명단 행은 방금 만든 코드 행의 id를 참조해야 한다 — 여기가 틀리면 승인 화면이 빈 학급을 본다.
    expect(insertCallsByTable.get('class_roster')).toEqual([[{
      class_code_id: CLASS_CODE.id, child_no: 1, child_name: '김서아',
      gender: '여', birth_ymd: '190304',
    }]])
    const code = (insertCallsByTable.get('class_codes') as Record<string, unknown>[])[0]
    // 신청은 반드시 pending으로 들어가야 한다 — active로 새면 승인 없이 검사가 시작된다.
    expect(code.status).toBe('pending')
    expect(code.applied_at).toEqual(expect.any(String))
  })

  it('[REGRESSION] 명단 삽입이 실패하면 코드 행을 지운다 — 명단 없는 pending이 남으면 안 된다', async () => {
    enqueue('class_codes', { data: CLASS_CODE, error: null })
    enqueue('class_roster', { data: null, error: { message: 'boom' } })

    await expect(insertApplication(NEW_CODE_INPUT, ROSTER)).rejects.toThrow('boom')
    // "한 번 더 건드렸다"(fromCalls)로는 부족하다 — 조회로 바꿔치기해도 통과한다.
    // 되돌리기가 정말 **삭제**였고, 방금 만든 그 행을 지목했는지를 인자로 못 박는다.
    expect(deleteCallsByTable.get('class_codes')).toHaveLength(1)
    expect(eqCallsByTable.get('class_codes')).toEqual([['id', CLASS_CODE.id]])
  })

  it('[REGRESSION] 롤백 삭제까지 실패하면 수동 정리가 필요함을 에러에 남긴다', async () => {
    enqueue('class_codes', { data: CLASS_CODE, error: null })
    enqueue('class_roster', { data: null, error: { message: 'boom' } })
    enqueue('class_codes', { error: { message: 'delete failed' } })

    // 남은 pending 코드를 사람이 찾을 수 있어야 한다 — 자동 정리 경로가 없다.
    await expect(insertApplication(NEW_CODE_INPUT, ROSTER)).rejects.toThrow(/boom.*K7M2P9/)
  })

  it('코드 unique 충돌은 duplicate를 돌려준다 (호출부가 재시도)', async () => {
    enqueue('class_codes', { data: null, error: { message: 'dup', code: '23505' } })

    expect(await insertApplication(NEW_CODE_INPUT, ROSTER)).toBe('duplicate')
    // 코드가 없으면 참조할 FK도 없다 — 명단을 건드려선 안 된다.
    expect(fromCalls).toEqual(['class_codes'])
  })
})

describe('approveClassCode — pending → active (멱등)', () => {
  const APPROVED = { ...CLASS_CODE, status: 'active' as const, applied_at: '2026-08-14T00:00:00Z' }

  it('pending을 active로 바꾸고 행을 돌려준다', async () => {
    enqueue('class_codes', { data: [APPROVED], error: null })

    expect(await approveClassCode(CLASS_CODE.id)).toEqual({ row: APPROVED, already: false })
    expect(updateCallsByTable.get('class_codes')).toEqual([{ status: 'active' }])
    // 멱등 가드의 본체 — 업데이트가 **pending 행만** 겨냥해야 한다. 반환값만 단언하면
    // `.eq('status','pending')`을 지워도 테스트가 초록이라, 두 번째 클릭이 0건이 아니라
    // 1건으로 잡히고 승인 메일이 다시 나간다.
    expect(eqCallsByTable.get('class_codes')).toEqual([['id', CLASS_CODE.id], ['status', 'pending']])
    // 업데이트가 잡혔으면 상태를 다시 물어볼 이유가 없다.
    expect(fromCalls).toEqual(['class_codes'])
  })

  it('[REGRESSION] 이미 active면 already:true — 재클릭이 메일을 다시 보내지 않게', async () => {
    enqueue('class_codes', { data: [], error: null })          // pending 필터에 걸려 0건
    enqueue('class_codes', { data: APPROVED, error: null })     // 현재 상태 재조회

    expect(await approveClassCode(CLASS_CODE.id)).toEqual({ row: APPROVED, already: true })
    expect(eqCallsByTable.get('class_codes')).toEqual([
      ['id', CLASS_CODE.id], ['status', 'pending'], ['id', CLASS_CODE.id],
    ])
  })

  it('[REGRESSION] 0건인데 행이 여전히 pending이면 던진다 — 승인 안 된 코드를 already로 속이지 않게', async () => {
    enqueue('class_codes', { data: [], error: null })
    enqueue('class_codes', { data: { ...CLASS_CODE, status: 'pending' }, error: null })

    // already:true로 돌려주면 라우트가 메일을 건너뛴다 — 교사는 코드를 못 받고 관리자는
    // 보냈다고 생각한다. 실패로 알려 관리자가 다시 누르게 하는 편이 낫다.
    await expect(approveClassCode(CLASS_CODE.id)).rejects.toThrow(/승인/)
  })

  it('행이 없으면 null', async () => {
    enqueue('class_codes', { data: [], error: null })
    enqueue('class_codes', { data: null, error: null })
    expect(await approveClassCode(CLASS_CODE.id)).toBeNull()
  })
})

describe('approveApplication — 묶음 승인(체크리스트 3.19)', () => {
  it('묶음이면 누른 반과 함께 나머지 pending 반도 active로 바꾸고, 모든 반을 학년·반 순으로 돌려준다', async () => {
    const A = { ...CLASS_CODE, status: 'active' as const, apply_batch: 'b1' }
    const B = { ...A, id: '22222222-2222-4222-8222-222222222222', code: 'ZZZ999', grade: 2 }
    enqueue('class_codes', { data: [A], error: null })            // 누른 반(approveClassCode)
    enqueue('class_codes', { data: [{ id: B.id }], error: null })  // 묶음의 나머지 pending
    enqueue('class_codes', { data: [A, B], error: null })         // 묶음 전체
    expect(await approveApplication(CLASS_CODE.id)).toEqual({ rows: [A, B], already: false })
    expect(eqCallsByTable.get('class_codes')).toEqual([
      ['id', CLASS_CODE.id], ['status', 'pending'], ['apply_batch', 'b1'], ['status', 'pending'], ['apply_batch', 'b1'],
    ])
  })
  it('묶음이 아니면 그 반 하나', async () => {
    const A = { ...CLASS_CODE, status: 'active' as const }
    enqueue('class_codes', { data: [A], error: null })
    expect(await approveApplication(CLASS_CODE.id)).toEqual({ rows: [A], already: false })
  })
  it('[REGRESSION] 이미 모두 승인된 묶음이면 already:true — 메일을 다시 보내지 않는다', async () => {
    const A = { ...CLASS_CODE, status: 'active' as const, apply_batch: 'b1' }
    enqueue('class_codes', { data: [], error: null })     // 누른 반은 이미 active
    enqueue('class_codes', { data: A, error: null })      // 재조회
    enqueue('class_codes', { data: [], error: null })     // 나머지도 이미 active
    enqueue('class_codes', { data: [A], error: null })
    expect((await approveApplication(CLASS_CODE.id))?.already).toBe(true)
  })
})

describe('listRoster', () => {
  it('학급의 명단을 번호 순으로 돌려준다', async () => {
    const rows = [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304' },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712' },
    ]
    enqueue('class_roster', { data: rows, error: null })

    expect(await listRoster(CLASS_CODE.id)).toEqual(rows)
    expect(eqCallsByTable.get('class_roster')).toEqual([['class_code_id', CLASS_CODE.id]])
    // 컬럼 목록도 인자로만 검증된다(findClassCode와 같은 이유 — `as unknown as` 캐스팅이
    // 빠진 컬럼을 tsc에서 숨긴다). 이름이 빠지면 승인 검토 화면이 빈 칸을 렌더한다 —
    // 그 화면이 존재하는 이유가 바로 아동 이름 확인이다.
    for (const col of ['child_no', 'child_name', 'gender', 'birth_ymd'])
      expect(selectCallsByTable.get('class_roster')?.[0]).toEqual([expect.stringContaining(col)])
    // 번호 순 정렬은 스텁 반환값에 흔적이 없다 — 인자로 못 박는다(관리자가 교사 명렬표와
    // 눈으로 맞춰 보는 순서라, 조용히 사라지면 검토가 어긋난다).
    expect(orderCallsByTable.get('class_roster')).toEqual([['child_no']])
  })

  it('명단이 없으면 빈 배열', async () => {
    enqueue('class_roster', { data: null, error: null })
    expect(await listRoster(CLASS_CODE.id)).toEqual([])
  })
})

describe('명단 빼기·되살리기·추가 (migration 009, 사용자 확정 2026-11-05)', () => {
  it('listRosterAll: removed_at을 removed 불리언으로 펴고 원본 키는 내리지 않는다', async () => {
    enqueue('class_roster', { data: [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304', consented_at: null, removed_at: null },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712', consented_at: null, removed_at: '2026-11-05T00:00:00Z' },
    ], error: null })
    const rows = await listRosterAll(CLASS_CODE.id)
    expect(rows.map(r => r.removed)).toEqual([false, true])
    expect(rows[0]).not.toHaveProperty('removed_at')
  })
  it('setRosterRemoved: 빼면 시각, 되살리면 null — 행이 없으면 missing', async () => {
    enqueue('class_roster', { data: [{ child_no: 3 }], error: null })
    expect(await setRosterRemoved(CLASS_CODE.id, 3, true)).toBe('ok')
    expect((updateCallsByTable.get('class_roster')![0] as { removed_at: string | null }).removed_at).toEqual(expect.any(String))
    enqueue('class_roster', { data: [{ child_no: 3 }], error: null })
    await setRosterRemoved(CLASS_CODE.id, 3, false)
    expect((updateCallsByTable.get('class_roster')![1] as { removed_at: string | null }).removed_at).toBeNull()
    enqueue('class_roster', { data: [], error: null })
    expect(await setRosterRemoved(CLASS_CODE.id, 40, true)).toBe('missing')
  })
  const KID = { childNo: 12, name: '새친구', gender: '여' as const, birthYmd: '190901' }
  it('addRosterChild: 뺀 자리면 그 행을 덮어 되살린다(insert 없음)', async () => {
    enqueue('class_roster', { data: [{ child_no: 12 }], error: null })
    expect(await addRosterChild(CLASS_CODE.id, KID, '2026-11-05T01:00:00Z')).toBe('added')
    expect(updateCallsByTable.get('class_roster')).toEqual([{
      child_name: '새친구', gender: '여', birth_ymd: '190901', removed_at: null, consented_at: '2026-11-05T01:00:00Z',
    }])
    expect(insertCallsByTable.get('class_roster')).toBeUndefined()
  })
  it('addRosterChild: 빈 번호면 새로 넣는다', async () => {
    enqueue('class_roster', { data: [], error: null })
    enqueue('class_roster', { data: null, error: null })
    expect(await addRosterChild(CLASS_CODE.id, KID, '2026-11-05T01:00:00Z')).toBe('added')
    expect(insertCallsByTable.get('class_roster')).toEqual([expect.objectContaining({ class_code_id: CLASS_CODE.id, child_no: 12 })])
  })
  it('addRosterChild: 명단에 있는 번호(unique 충돌)는 덮지 않고 exists', async () => {
    enqueue('class_roster', { data: [], error: null })
    enqueue('class_roster', { data: null, error: { code: '23505', message: 'dup' } })
    expect(await addRosterChild(CLASS_CODE.id, KID, '2026-11-05T01:00:00Z')).toBe('exists')
  })
})

/** 낱말 쓰기(G1) 문항 코드 판정 — rosterWithTested가 sentence_scores에서 쓰기 채점을 가려내는 데 쓴다 */
const isWw = (c: string) => c.startsWith('ww')

describe('rosterWithTested', () => {
  // 지금 학기 검사만 센다(2026-11-05) — 「지금」을 2026학년도 2학기로 고정한다
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(NOW)) })
  afterEach(() => { vi.useRealTimers() })

  it('submitted가 있으면 행 순서와 무관하게 submitted가 이긴다 — childTestState와 같은 판정', async () => {
    const rows = [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304' },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712' },
    ]
    enqueue('class_roster', { data: rows, error: null })
    // 1번: submitted 행이 먼저 온다 / 2번: submitted 행이 나중에 온다 — 어느 쪽이든 submitted가 이겨야 한다.
    enqueue('sessions', {
      data: [
        { child_no: 1, started_at: NOW_TERM, submitted_at: NOW_TERM },
        { child_no: 1, started_at: NOW_TERM, submitted_at: null },
        { child_no: 2, started_at: NOW_TERM, submitted_at: null },
        { child_no: 2, started_at: NOW_TERM, submitted_at: NOW_TERM },
      ],
      error: null,
    })

    expect((await rosterWithTested(CLASS_CODE.id, isWw)).roster).toEqual([
      { childNo: 1, name: '김서아', gender: '여', birthYmd: '190304', tested: 'submitted', writing: 'screen' },
      { childNo: 2, name: '박도윤', gender: '남', birthYmd: '190712', tested: 'submitted', writing: 'screen' },
    ])
  })

  it('미제출 세션만 있으면 inProgress, 세션이 없으면 null', async () => {
    const rows = [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304' },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712' },
    ]
    enqueue('class_roster', { data: rows, error: null })
    enqueue('sessions', { data: [{ child_no: 1, started_at: NOW_TERM, submitted_at: null }], error: null })

    expect((await rosterWithTested(CLASS_CODE.id, isWw)).roster).toEqual([
      { childNo: 1, name: '김서아', gender: '여', birthYmd: '190304', tested: 'inProgress', writing: 'unsubmitted' },
      { childNo: 2, name: '박도윤', gender: '남', birthYmd: '190712', tested: null, writing: null },
    ])
  })

  // 학급 코드는 만료가 없어 같은 반이 1학기 코드로 2학기에도 검사한다 — 「검사함」·「검사 완료 N명」·스캔 대기는 지금 학기만(2026-11-05)
  // 「검사함」은 지금 학기만, 쓰기 상태·스캔 대기는 학기를 가리지 않는다(사용자 확정 2026-11-07 — 8월 말 검사의 기록지를 9월에 올린다)
  it('[REGRESSION] 지난 학기 검사는 「검사함」에 세지 않지만 스캔 대기는 센다(기록지는 가장 최근 제출 검사에 붙는다)', async () => {
    const rows = [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304' },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712' },
    ]
    enqueue('class_roster', { data: rows, error: null })
    const scanWait = { writing_mode: 'scan', writing_answers: [], sentence_scores: [], writing_scans: null }
    enqueue('sessions', {
      data: [
        { child_no: 1, started_at: LAST_TERM, submitted_at: LAST_TERM, ...scanWait },   // 1학기에만 검사(스캔 대기로 남음)
        { child_no: 2, started_at: LAST_TERM, submitted_at: LAST_TERM, ...scanWait },
        { child_no: 2, started_at: NOW_TERM, submitted_at: null, ...scanWait },          // 2학기 검사 진행 중
      ],
      error: null,
    })
    const r = await rosterWithTested(CLASS_CODE.id, isWw)
    // 2번은 2학기 검사가 진행 중이지만 제출 전이라, 기록지는 여전히 1학기 제출 검사로 간다
    expect(r.roster.map(c => [c.tested, c.writing])).toEqual([[null, 'wait'], ['inProgress', 'wait']])
    expect(r.scanPending).toBe(2)
  })

  // 쓰기 기록지 스캔본(2026-09-30) — 인쇄 창의 배지와 시작 화면 「스캔 대기 N명」의 근거
  describe('쓰기 상태 · 스캔 대기 수', () => {
    const ROSTER = [
      { child_no: 1, child_name: '김서아', gender: '여', birth_ymd: '190304' },
      { child_no: 2, child_name: '박도윤', gender: '남', birth_ymd: '190712' },
      { child_no: 3, child_name: '이하윤', gender: '여', birth_ymd: '190901' },
      { child_no: 4, child_name: '최지우', gender: '남', birth_ymd: '190505' },
    ]
    const S = '2026-09-30T01:00:00Z'
    const sess = (child_no: number, over: Record<string, unknown> = {}) => ({
      child_no, started_at: S, submitted_at: S, writing_mode: 'scan',
      writing_answers: [], sentence_scores: [], writing_scans: null, ...over,
    })
    const stateOf = async (sessions: unknown[], pred = isWw) => {
      enqueue('class_roster', { data: ROSTER, error: null })
      enqueue('sessions', { data: sessions, error: null })
      return rosterWithTested(CLASS_CODE.id, pred)
    }

    it('스캔 대기(안 올림) · 스캔 올림 · 담당자 채점 시작 · 화면 입력을 가른다', async () => {
      const r = await stateOf([
        sess(1),
        sess(2, { writing_scans: { session_id: 'x' } }),
        sess(3, { writing_scans: [{ session_id: 'y' }], writing_answers: [{ item_code: 'ww01' }] }),
        sess(4, { writing_mode: 'screen' }),
      ])
      expect(r.roster.map(c => c.writing)).toEqual(['wait', 'uploaded', 'scored', 'screen'])
      expect(r.scanPending).toBe(1)
    })

    it('문장 쓰기(G2)는 sentence_scores의 **쓰기 코드만** 채점으로 센다 — 읽기 점수(rs..)는 아니다', async () => {
      const isSw = (c: string) => c.startsWith('sw')
      const r = await stateOf([
        sess(1, { sentence_scores: [{ item_code: 'rs01' }] }),
        sess(2, { sentence_scores: [{ item_code: 'sw01' }] }),
      ], isSw)
      expect(r.roster.slice(0, 2).map(c => c.writing)).toEqual(['wait', 'scored'])
    })

    it('그만둔(제출 전) 재검사가 앞 차수의 스캔 대기를 가리지 않는다 — 가장 최근에 **제출된** 검사 기준', async () => {
      const r = await stateOf([
        sess(1),
        sess(1, { started_at: '2026-09-30T02:00:00Z', submitted_at: null, writing_mode: 'screen' }),
      ])
      expect(r.roster[0]).toMatchObject({ tested: 'submitted', writing: 'wait' })
      expect(r.scanPending).toBe(1)
    })

    it('더 나중에 제출된 재검사가 있으면 그 검사가 기준 — 앞 차수의 스캔 대기는 세지 않는다', async () => {
      const r = await stateOf([
        sess(1),
        sess(1, { started_at: '2026-09-30T02:00:00Z', writing_mode: 'screen' }),
      ])
      expect(r.roster[0].writing).toBe('screen')
      expect(r.scanPending).toBe(0)
    })

    it('[REGRESSION] 명단에서 뺀 아이의 스캔 대기는 세지 않는다 — 결과지 올리기 대상이 아니라 줄일 길이 없다(2026-11-07 통합 점검)', async () => {
      enqueue('class_roster', { data: [...ROSTER, { child_no: 5, child_name: '정민준', gender: '남', birth_ymd: '190606', removed_at: '2026-11-06T00:00:00Z' }], error: null })
      enqueue('sessions', { data: [sess(1), sess(5)], error: null })
      const r = await rosterWithTested(CLASS_CODE.id, isWw)
      expect(r.roster.map(c => c.childNo)).toEqual([1, 2, 3, 4])
      expect(r.scanPending).toBe(1)
    })

    it('명단 밖(직접 입력) 아이의 스캔 대기도 센다 — 시작 화면 배너는 반 전체 기준', async () => {
      const r = await stateOf([sess(9)])
      expect(r.roster.every(c => c.writing === null)).toBe(true)
      expect(r.scanPending).toBe(1)
    })

    it('쓰기 방식이 비어 오면(옛 행) 화면 방식으로 읽는다 — 스캔 대기로 잘못 세지 않는다', async () => {
      const r = await stateOf([sess(1, { writing_mode: undefined })])
      expect(r.roster[0].writing).toBe('screen')
      expect(r.scanPending).toBe(0)
    })

    it('쓰기 상태 재료를 한 번에 고르고 started_at 순으로 받는다(뒤에 올수록 최근 — 규칙이 이 순서에 기댄다)', async () => {
      await stateOf([])
      const [cols] = selectCallsByTable.get('sessions')!.at(-1) as [string]
      for (const c of ['child_no', 'started_at', 'submitted_at', 'writing_mode', 'writing_answers(item_code)', 'sentence_scores(item_code)', 'writing_scans(session_id)'])
        expect(cols).toContain(c)
      expect(orderCallsByTable.get('sessions')!.at(-1)).toEqual(['started_at'])
    })
  })
})

describe('listClassCodes — 목록에 세션 수·명단 수를 함께 싣는다', () => {
  it('class_roster(count)를 조인해 온다 — 승인 화면이 "몇 명 신청"을 보여줄 근거', async () => {
    const row = { ...CLASS_CODE, sessions: [{ count: 2 }], class_roster: [{ count: 24 }] }
    enqueue('class_codes', { data: [row], error: null })

    const rows = await listClassCodes()
    expect(rows[0].sessions).toEqual([{ count: 2 }])
    expect(rows[0].class_roster).toEqual([{ count: 24 }])
    // 컬럼 목록은 `as unknown as` 캐스팅 탓에 타입으로 전혀 안 잡힌다 — 인자로 확인한다.
    expect(String((selectCallsByTable.get('class_codes') as unknown[][])[0][0]))
      .toContain('class_roster(count)')
  })

  it('[REGRESSION] apply_seq까지 select한다 — 빠지면 관리자 화면의 #순번이 「#undefined」가 된다', async () => {
    enqueue('class_codes', { data: [], error: null })
    await listClassCodes()
    expect(String((selectCallsByTable.get('class_codes') as unknown[][])[0][0])).toContain('apply_seq')
  })
})

describe('listSessions — 관리자 목록은 페이지를 넘기며 전부 받는다(2026-10-22)', () => {
  // Supabase는 한 요청에 Max Rows(기본 1000)까지만 돌려주고 나머지를 오류 없이 자른다 — 스텁이 그 모양으로 페이지를 준다
  const srow = (i: number) => ({
    id: `s-${i}`, grade: 1, form_id: 'KODYS-G1-S2', writing_mode: 'screen', started_at: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00Z`,
    recordings: [{ item_code: 'p_rw_meaning' }], writing_answers: [], sentence_scores: [], reading_marks: [], sentence_times: [], writing_scans: null,
  })
  const page = (from: number, n: number) => ({ data: Array.from({ length: n }, (_, k) => srow(from + k)), error: null })

  it('[REGRESSION] 1000건이 넘어도 잘리지 않는다 — 한 번에 받던 때는 오래된 검사가 목록·KPI에서 조용히 사라졌다', async () => {
    enqueue('sessions', page(0, 1000)); enqueue('sessions', page(1000, 3)); enqueue('sessions', page(0, 0))
    const rows = await listSessions()
    expect(rows).toHaveLength(1003)
    expect(fromCalls.filter(t => t === 'sessions').length).toBeGreaterThanOrEqual(2)
  })

  it('서버가 주는 행 수가 1000보다 작아도(Max Rows 설정) 받은 만큼 넘겨 끝까지 받는다', async () => {
    enqueue('sessions', page(0, 500)); enqueue('sessions', page(500, 500)); enqueue('sessions', page(1000, 2)); enqueue('sessions', page(0, 0))
    expect(await listSessions()).toHaveLength(1002)
  })

  it('넘기는 사이 새 검사가 생겨 경계의 행이 두 번 와도 한 번만 싣는다', async () => {
    enqueue('sessions', page(0, 3)); enqueue('sessions', { data: [srow(2), srow(3)], error: null }); enqueue('sessions', page(0, 0))
    expect((await listSessions()).map(r => r.id)).toEqual(['s-0', 's-1', 's-2', 's-3'])
  })

  it('진행률·최종결과는 계산해 싣고 재료(녹음·채점 배열)는 응답에서 뺀다 — 화면은 progress·final만 쓴다', async () => {
    enqueue('sessions', page(0, 1)); enqueue('sessions', page(0, 0))
    const [r] = await listSessions()
    expect(r.progress.recorded).toBe(1)
    expect(r).toMatchObject({ final: null, provisional: false })   // 진행 중 · 2학기 1학년 양식(확정 기준)
    for (const k of ['recordings', 'writing_answers', 'sentence_scores', 'reading_marks', 'sentence_times', 'writing_scans'])
      expect(r).not.toHaveProperty(k)
  })

  it('최종결과 재료(낱말 O/X·읽은 시간)를 같은 조회로 받는다 — 빠지면 채점한 검사도 전부 「채점 전」이 된다', async () => {
    enqueue('sessions', page(0, 1)); enqueue('sessions', page(0, 0))
    await listSessions()
    const [cols] = selectCallsByTable.get('sessions')![0] as [string]
    expect(cols).toContain('reading_marks(item_code, correct)')
    expect(cols).toContain('sentence_times(item_code, seconds)')
  })

  it('제출됐는데 채점이 남았으면 「채점 전」, 1학기 양식은 임시 기준', async () => {
    enqueue('sessions', { data: [{ ...srow(0), form_id: 'KODYS-G1', submitted_at: '2026-10-02T00:00:00Z', reading_marks: [], sentence_times: [] }], error: null })
    enqueue('sessions', page(0, 0))
    const [r] = await listSessions()
    expect(r).toMatchObject({ final: 'unscored', provisional: true })
  })

  it('조회가 실패하면 던진다(라우트가 500)', async () => {
    enqueue('sessions', { data: null, error: { message: 'boom' } })
    await expect(listSessions()).rejects.toThrow('boom')
  })
})

describe('exportSessions — 엑셀 내보내기 재료(담당자 확정 2026-11-06 「아동 코드만」)', () => {
  const erow = (i: number, cc: unknown = { apply_seq: 17 }) => ({
    id: `e-${i}`, class_code_id: 'C1', child_no: i + 1, gender: '여', grade: 1, form_id: 'KODYS-G1-S2', checklist: [],
    started_at: '2026-10-05T01:00:00Z', submitted_at: '2026-10-05T01:20:00Z',
    recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [], class_codes: cc,
  })

  it('[REGRESSION] 이름·생년월일·학교·담임은 select하지 않는다 — 엑셀은 아동 코드만이고, 읽지 않으면 샐 수도 없다', async () => {
    enqueue('sessions', { data: [], error: null })
    await exportSessions()
    const [cols] = selectCallsByTable.get('sessions')![0] as [string]
    for (const pii of ['child_name', 'birth_ymd', 'school_name', 'teacher_name', 'teacher_phone', 'teacher_email'])
      expect(cols).not.toContain(pii)
    expect(cols).toContain('class_codes(apply_seq)')
    expect(cols).toContain('sentence_times(item_code, seconds)')
  })

  it('학급 신청 순번을 행에 펴서 싣는다(객체·배열 어느 모양으로 와도)', async () => {
    enqueue('sessions', { data: [erow(0), erow(1, [{ apply_seq: 9 }])], error: null })
    enqueue('sessions', { data: [], error: null })
    const rows = await exportSessions()
    expect(rows.map(r => r.apply_seq)).toEqual([17, 9])
    expect(rows[0]).not.toHaveProperty('class_codes')
  })

  it('페이지를 넘기며 끝까지 받는다(Max Rows가 오류 없이 자른다 — listSessions와 같은 이유)', async () => {
    enqueue('sessions', { data: Array.from({ length: 1000 }, (_, i) => erow(i)), error: null })
    enqueue('sessions', { data: [erow(1000), erow(1001)], error: null })
    enqueue('sessions', { data: [], error: null })
    expect(await exportSessions()).toHaveLength(1002)
  })

  it('학급 순번이 없으면 던진다(아동 코드를 만들 수 없다) · 조회 실패도 던진다', async () => {
    enqueue('sessions', { data: [erow(0, null)], error: null })
    await expect(exportSessions()).rejects.toThrow()
    enqueue('sessions', { data: null, error: { message: 'boom' } })
    await expect(exportSessions()).rejects.toThrow('boom')
  })
})

describe('findClassCode', () => {
  it('[REGRESSION] status·applied_at까지 select한다 — 빠지면 승인 게이트가 undefined를 읽는다', async () => {
    enqueue('class_codes', { data: CLASS_CODE, error: null })

    await findClassCode('K7M2P9')

    // 컬럼 목록은 인자로만 검증된다 — 반환값은 `as unknown as ClassCodeRow`로 캐스팅돼
    // 컬럼이 빠져도 타입 검사가 통과하고, status가 조용히 undefined로 온다.
    // (승인 게이트를 `=== 'pending'`으로 쓰면 열린 채 실패하고, `!== 'active'`면 전부 막힌다.)
    expect(selectCallsByTable.get('class_codes')?.[0]).toEqual([expect.stringContaining('status')])
    expect(selectCallsByTable.get('class_codes')?.[0]).toEqual([expect.stringContaining('applied_at')])
  })
})

describe('createSession — 학급 코드 필드가 sessions 컬럼에 올바르게 배선된다', () => {
  it('코드 행의 각 필드가 올바른 컬럼으로 가고, 아동 정보·guardian_consented_at도 함께 기록된다', async () => {
    enqueue('sessions', { data: { id: SID }, error: null })

    const id = await createSession({
      classCode: CLASS_CODE, childNo: 7,
      birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: '2026-10-20T01:00:00.000Z',
    })

    expect(id).toBe(SID)
    const inserted = insertCallsByTable.get('sessions')
    expect(inserted).toHaveLength(1)
    const row = inserted![0] as Record<string, unknown>

    // grade ↔ class_no: 둘 다 int라 뒤바뀌어도 타입 에러가 안 난다 — 값으로 구분해야 잡힌다.
    expect(row.grade).toBe(3)
    expect(row.class_no).toBe(5)
    // school_id ↔ school_region: 둘 다 string이라 마찬가지.
    expect(row.school_region).toBe('서울특별시교육청')
    expect(row.school_id).toBe('S001')
    expect(row.school_name).toBe('테스트초등학교')

    expect(row.teacher_name).toBe('김담임')
    expect(row.teacher_phone).toBe('01011112222')
    expect(row.teacher_email).toBe('teacher@test.kr')

    expect(row.class_code_id).toBe('cc-1111-aaaa')
    expect(row.child_no).toBe(7)
    expect(row.birth_ymd).toBe('180101')
    expect(row.gender).toBe('여')
    expect(row.child_name).toBe('아무개')

    // 법정대리인 동의 확인 시각(제22조의2) — 라우트가 정한 값 그대로(명단 아동은 학급 신청 시각). 검사할 때는 동의를
    // 받지 않으므로(담당자 요청 2026-10-22) 세션을 만든 시각을 찍으면 확인하지 않은 것을 확인했다고 남긴다.
    expect(row.guardian_consented_at).toBe('2026-10-20T01:00:00.000Z')
  })
  it('동의 확인 기록이 없는 아동(직접 입력·직접 발급 학급)은 guardian_consented_at이 null이다', async () => {
    enqueue('sessions', { data: { id: SID }, error: null })
    await createSession({
      classCode: CLASS_CODE, childNo: 7, birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null,
    })
    expect((insertCallsByTable.get('sessions')![0] as Record<string, unknown>).guardian_consented_at).toBeNull()
  })
  it('검사지를 지금 정해 form_id로 적는다 — 학년 + 검사일의 학기(3~8월 1학기 · 9~2월 2학기, KST)', async () => {
    // CLASS_CODE는 3학년 — 담당 양식이 없어 같은 학기의 2학년 양식이다(lib/forms formFor, 담당자 확정 2026-11-29)
    const at = async (iso: string) => {
      vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso))
      try {
        enqueue('sessions', { data: { id: SID }, error: null })
        await createSession({ classCode: CLASS_CODE, childNo: 7, birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null })
        const rows = insertCallsByTable.get('sessions')!
        return (rows[rows.length - 1] as Record<string, unknown>).form_id
      } finally { vi.useRealTimers() }
    }
    expect(await at('2026-10-20T01:00:00.000Z')).toBe('KODYS-G2-S2')
    expect(await at('2027-03-02T01:00:00.000Z')).toBe('KODYS-G2')
    expect(await at('2026-08-31T15:00:00.000Z')).toBe('KODYS-G2-S2')   // KST 9월 1일 00:00
    expect(await at('2026-08-31T14:59:00.000Z')).toBe('KODYS-G2')      // KST 8월 31일 23:59
  })
  it('idemKey를 주면 idem_key 컬럼으로 실린다', async () => {
    enqueue('sessions', { data: { id: SID }, error: null })
    await createSession({
      classCode: CLASS_CODE, childNo: 7,
      birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null, idemKey: 'key-1',
    })
    const row = insertCallsByTable.get('sessions')![0] as Record<string, unknown>
    expect(row.idem_key).toBe('key-1')
  })

  it('idemKey가 없으면 idem_key 컬럼을 아예 보내지 않는다 (null 행이 unique를 다투지 않게)', async () => {
    enqueue('sessions', { data: { id: SID }, error: null })
    await createSession({
      classCode: CLASS_CODE, childNo: 7, birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null,
    })
    const row = insertCallsByTable.get('sessions')![0] as Record<string, unknown>
    expect('idem_key' in row).toBe(false)
  })

  it('[REGRESSION] 같은 idemKey로 두 번째 요청이 오면 새 행을 만들지 않고 첫 세션 id를 돌려준다', async () => {
    // insert가 unique 충돌(23505) → 같은 키의 기존 행을 조회해 그 id를 반환해야 한다
    enqueue('sessions', { data: null, error: { code: '23505', message: 'duplicate key value' } })
    enqueue('sessions', { data: { id: 'first-session' }, error: null })
    const id = await createSession({
      classCode: CLASS_CODE, childNo: 7,
      birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null, idemKey: 'key-1',
    })
    expect(id).toBe('first-session')
    expect(fromCalls).toEqual(['sessions', 'sessions'])   // insert 시도 1 + 조회 1
  })

  it('[REGRESSION] 23505인데 그 키의 행이 없으면 삼키지 않고 던진다 — 다른 unique 제약이 깨진 것이다', async () => {
    enqueue('sessions', { data: null, error: { code: '23505', message: 'sessions_pkey 위반' } })
    enqueue('sessions', { data: null, error: null })   // 조회 결과 없음
    await expect(createSession({
      classCode: CLASS_CODE, childNo: 7,
      birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null, idemKey: 'key-1',
    })).rejects.toThrow('sessions_pkey 위반')
  })

  it('idemKey가 없으면 23505도 그대로 던진다 (멱등 해석 대상이 아니다)', async () => {
    enqueue('sessions', { data: null, error: { code: '23505', message: 'duplicate key value' } })
    await expect(createSession({
      classCode: CLASS_CODE, childNo: 7, birthYmd: '180101', gender: '여', childName: '아무개', consentedAt: null,
    })).rejects.toThrow('duplicate key value')
  })

})

const RS = ['rs01', 'rs02', 'rs03', 'rs04']

describe('saveScores — 관리자 채점 저장', () => {
  it('낱말 O/X는 reading_marks에, 문장 어절 수는 sentence_scores에 upsert한다', async () => {
    enqueue('reading_marks', { error: null })
    enqueue('sentence_scores', { error: null })
    await saveScores(SID,
      [{ itemCode: 'rw01', correct: true }, { itemCode: 'rw08', correct: false }],
      [{ itemCode: 'rs01', words: 7 }], RS)
    expect(fromCalls).toContain('reading_marks')
    expect(fromCalls).toContain('sentence_scores')
  })

  it('낱말이 빈 배열이면 reading_marks를 건드리지 않는다', async () => {
    enqueue('sentence_scores', { error: null })
    await saveScores(SID, [], [{ itemCode: 'rs01', words: 7 }], RS)
    expect(fromCalls).not.toContain('reading_marks')
  })

  it('문장 점수는 통째로 교체한다 — 빈 배열이면 기존 행을 지우기만 한다', async () => {
    // 채점자가 화면에서 지운 칸의 옛 값이 DB에 남지 않아야 한다(화면·저장값 불일치 방지).
    enqueue('reading_marks', { error: null })
    enqueue('sentence_scores', { error: null })   // delete
    await saveScores(SID, [{ itemCode: 'rw01', correct: true }], [], RS)
    expect(fromCalls.filter(t => t === 'sentence_scores')).toHaveLength(1)
  })

  it('문장 점수가 있으면 삭제 후 삽입한다 (sentence_scores 두 번 접근)', async () => {
    enqueue('sentence_scores', { error: null })   // delete
    enqueue('sentence_scores', { error: null })   // insert
    await saveScores(SID, [], [{ itemCode: 'rs01', words: 7 }], RS)
    expect(fromCalls.filter(t => t === 'sentence_scores')).toHaveLength(2)
  })

  it('times를 넘기면 sentence_times에 seconds 열로 upsert하고, 안 보낸 문장만 문장 읽기 범위 안에서 지운다', async () => {
    await saveScores(SID, [], [], RS, [{ itemCode: 'rs01', seconds: 4.5 }])
    expect(upsertCallsByTable.get('sentence_times')).toEqual([[{ session_id: SID, item_code: 'rs01', seconds: 4.5 }]])
    expect(deleteCallsByTable.get('sentence_times')).toHaveLength(1)
    expect(inCallsByTable.get('sentence_times')).toEqual([['item_code', RS]])
  })

  it('times가 빈 배열이면 기존 시간을 지우기만 한다', async () => {
    await saveScores(SID, [], [], RS, [])
    expect(upsertCallsByTable.get('sentence_times')).toBeUndefined()
    expect(deleteCallsByTable.get('sentence_times')).toHaveLength(1)
  })

  it('[REGRESSION] times가 undefined면 sentence_times를 아예 건드리지 않는다 — 옛 화면의 저장이 시간을 지우지 않게', async () => {
    await saveScores(SID, [], [{ itemCode: 'rs01', words: 7 }], RS)
    expect(fromCalls).not.toContain('sentence_times')
  })

  it('저장 실패는 삼키지 않고 throw한다 (채점 결과의 조용한 손실 방지)', async () => {
    enqueue('reading_marks', { error: { message: 'boom' } })
    await expect(saveScores(SID, [{ itemCode: 'rw01', correct: true }], [], RS))
      .rejects.toThrow('boom')
  })
})

// 검사자가 아동 번호를 잘못 입력한 세션을 바로잡는 경로.
// 여기서 검증하는 것은 결과가 아니라 **update에 실린 값**이다 — 원본 보존 로직은
// 반환값에 드러나지 않아 인자를 보지 않으면 조용히 망가진다.
describe('updateSessionIdentity', () => {
  const cur = {
    id: SID, child_no: 13, child_name: '김지우', gender: '남', birth_ymd: '190303',
    edited_at: null, original_identity: null,
  }
  const NEXT = { childNo: 3, name: '김지우', gender: '남', birthYmd: '190303' }
  const lastUpdate = () => {
    const calls = updateCallsByTable.get('sessions') ?? []
    return calls[calls.length - 1] as Record<string, unknown>
  }

  it('없는 세션은 null — 호출부가 404와 500을 구분할 수 있어야 한다', async () => {
    enqueue('sessions', { data: null, error: null })
    expect(await updateSessionIdentity(SID, NEXT)).toBeNull()
    // 존재를 확인하기 전에는 쓰지 않는다
    expect(updateCallsByTable.get('sessions') ?? []).toHaveLength(0)
  })

  it('첫 수정이면 수정 직전 값을 original_identity에 남긴다', async () => {
    enqueue('sessions', { data: cur, error: null })          // 현재 값 조회
    enqueue('sessions', { data: { ...cur, child_no: 3 }, error: null }) // update 결과
    await updateSessionIdentity(SID, NEXT)
    const u = lastUpdate()
    expect(u.child_no).toBe(3)
    expect(u.original_identity).toEqual({
      child_no: 13, child_name: '김지우', gender: '남', birth_ymd: '190303',
    })
    expect(u.edited_at).toEqual(expect.any(String))
  })

  // 두 번째 수정에서 덮어쓰면 "처음 들어온 값"을 잃어, 잘못 고친 것을 되돌릴 근거가 사라진다.
  it('[REGRESSION] 두 번째 수정은 original_identity·edited_at을 덮어쓰지 않는다', async () => {
    const already = {
      ...cur, child_no: 3, edited_at: '2026-08-15T00:00:00.000Z',
      original_identity: { child_no: 13, child_name: '김지우', gender: '남', birth_ymd: '190303' },
    }
    enqueue('sessions', { data: already, error: null })
    enqueue('sessions', { data: { ...already, child_no: 5 }, error: null })
    await updateSessionIdentity(SID, { ...NEXT, childNo: 5 })
    const u = lastUpdate()
    expect(u.child_no).toBe(5)
    expect(u.original_identity).toEqual(already.original_identity)
    expect(u.edited_at).toBe('2026-08-15T00:00:00.000Z')
  })

  // 학년·학급을 건드리면 저장된 점수가 다른 양식의 문항을 가리키게 된다.
  it('[REGRESSION] 학년·학급·학교 컬럼은 update에 실리지 않는다', async () => {
    enqueue('sessions', { data: cur, error: null })
    enqueue('sessions', { data: cur, error: null })
    await updateSessionIdentity(SID, NEXT)
    for (const col of ['grade', 'class_no', 'school_name', 'class_code_id', 'teacher_name'])
      expect(lastUpdate()).not.toHaveProperty(col)
  })
})

describe('findClassCodeById · classResults · updateClassCodeEmail (교사 결과지)', () => {
  const CID = '755316e7-fe7c-43f9-a5c5-5c2d39da59d7'
  it('findClassCodeById는 없으면 null(.maybeSingle 관례)', async () => {
    enqueue('class_codes', { data: null, error: null })
    expect(await findClassCodeById(CID)).toBeNull()
  })
  it('classResults는 학급 세션을 관계 select로 한 번에 읽고 started_at 오름차순으로 정렬한다', async () => {
    enqueue('sessions', { data: [{ id: 's1' }], error: null })
    const rows = await classResults(CID)
    expect(rows).toEqual([{ id: 's1', writing_scan: null }])
    const sel = (selectCallsByTable.get('sessions') ?? [])[0] as string[]
    expect(sel[0]).toContain('birth_ymd, checklist')   // PDF 머리글·체크리스트를 찍어야 관리자 PDF와 같은 문서다
    expect(sel[0]).toContain('recordings(item_code)')
    expect(sel[0]).toContain('reading_marks(item_code, correct)')
    expect(sel[0]).toContain('sentence_scores(item_code, words, marks)')
    expect(sel[0]).toContain('sentence_times(item_code, seconds)')
    expect(sel[0]).toContain('writing_answers(item_code, can_write)')
    expect(sel[0]).toContain('writing_mode')
    expect(sel[0]).toContain('writing_scans(uploaded_at)')
    expect(eqCallsByTable.get('sessions')).toEqual([['class_code_id', CID]])
    expect(orderCallsByTable.get('sessions')).toEqual([['started_at']])
  })
  it('classResults는 스캔본 관계(객체·배열 어느 쪽으로 와도)를 writing_scan 한 칸으로 맞춘다', async () => {
    enqueue('sessions', { data: [
      { id: 'a', writing_scans: { uploaded_at: 'T1' } },
      { id: 'b', writing_scans: [{ uploaded_at: 'T2' }] },
      { id: 'c', writing_scans: [] },
    ], error: null })
    expect(await classResults(CID)).toEqual([
      { id: 'a', writing_scan: { uploaded_at: 'T1' } },
      { id: 'b', writing_scan: { uploaded_at: 'T2' } },
      { id: 'c', writing_scan: null },
    ])
  })
  it('updateClassCodeEmail은 teacher_email 한 컬럼만 갱신하고 갱신된 행을 돌려준다', async () => {
    enqueue('class_codes', { data: { id: CID, teacher_email: 'new@school.kr' }, error: null })
    const row = await updateClassCodeEmail(CID, 'new@school.kr')
    expect(row?.teacher_email).toBe('new@school.kr')
    expect(updateCallsByTable.get('class_codes')).toEqual([{ teacher_email: 'new@school.kr' }])
    expect(eqCallsByTable.get('class_codes')).toEqual([['id', CID]])
  })
  it('updateClassCodeEmail은 행이 없으면 null', async () => {
    enqueue('class_codes', { data: null, error: null })
    expect(await updateClassCodeEmail(CID, 'x@y.kr')).toBeNull()
  })
})

// ---------- 쓰기 기록지 스캔본(migration 006) ----------

describe('sessionState — 쓰기 방식', () => {
  it('writing_mode를 함께 읽는다 — 관리자 채점 라우트가 「스캔본 검사만 쓰기를 고친다」를 판정한다', async () => {
    enqueue('sessions', { data: { submitted_at: 'T', grade: 1, writing_mode: 'scan' }, error: null })
    expect((await sessionState(SID)).writingMode).toBe('scan')
    expect((selectCallsByTable.get('sessions')![0] as string[])[0]).toContain('writing_mode')
  })
  it('scan이 아니면(비어 있거나 옛 행) screen — 쓰기를 고칠 수 있는 쪽으로 잘못 열지 않는다', async () => {
    enqueue('sessions', { data: { submitted_at: 'T', grade: 1 }, error: null })
    expect((await sessionState(SID)).writingMode).toBe('screen')
    enqueue('sessions', { data: null, error: null })
    expect((await sessionState(SID)).writingMode).toBe('screen')
  })
})

describe('submitSession — 쓰기 방식 확정', () => {
  it('writing_mode를 submitted_at과 **같은 업데이트**로 쓴다 — 따로 쓰면 둘 사이 실패에서 방식이 기본값으로 남는다', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({ writingMode: 'scan' })).toBe('ok')
    const upd = updateCallsByTable.get('sessions')![0] as Record<string, unknown>
    expect(upd.writing_mode).toBe('scan')
    expect(upd.submitted_at).toEqual(expect.any(String))
  })
})

describe('submitSession — 녹음 저장 실패(upload_failed, 2026-10-08)', () => {
  it('[REGRESSION] 시도했는데 녹음이 없는 페이지만 upload_failed로, 제출 확정과 **같은 업데이트**로 쓴다', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    enqueue('recordings', { data: [{ item_code: 'p_rw_meaning' }], error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({ attempted: ['p_rw_meaning', 'p_rw_nonsense'] })).toBe('ok')
    expect(inCallsByTable.get('recordings')).toEqual([['item_code', ['p_rw_meaning', 'p_rw_nonsense']]])
    const upd = updateCallsByTable.get('sessions')![0] as Record<string, unknown>
    expect(upd.upload_failed).toEqual(['p_rw_nonsense'])
    expect(upd.submitted_at).toBeTruthy()
  })
  it('시도 기록이 없으면 녹음을 조회하지 않고 빈 배열', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({})).toBe('ok')
    expect(fromCalls).toEqual(['sessions', 'sessions'])
    expect((updateCallsByTable.get('sessions')![0] as Record<string, unknown>).upload_failed).toEqual([])
  })
})

describe('saveWriting — 담당자의 스캔본 쓰기 채점', () => {
  const WW = ['ww01', 'ww02', 'ww03']
  it('낱말 쓰기(G1)는 writing_answers.can_write(1 이상 = 정반응)로 넣고, 안 보낸 칸은 지운다(보낸 것이 전부)', async () => {
    await saveWriting(SID, 'word', [{ itemCode: 'ww01', words: 1 }, { itemCode: 'ww02', words: 0 }], WW)
    expect(upsertCallsByTable.get('writing_answers')).toEqual([[
      { session_id: SID, item_code: 'ww01', can_write: true },
      { session_id: SID, item_code: 'ww02', can_write: false },
    ]])
    expect(deleteCallsByTable.get('writing_answers')).toHaveLength(1)
    expect(inCallsByTable.get('writing_answers')).toEqual([['item_code', WW]])
  })
  it('문장 쓰기(G2)는 sentence_scores.words·marks로 넣고, 지우는 범위는 **쓰기 코드만**이다(문장 읽기 점수는 남는다)', async () => {
    const SW = ['sw01', 'sw02']
    // marks가 없는 값도 marks: null을 실어 옛 O/X를 지운다 — 빼면 upsert가 옛 O/X를 남겨 words와 어긋난다
    await saveWriting(SID, 'sentence', [{ itemCode: 'sw01', words: 1, marks: 'XO' }, { itemCode: 'sw02', words: 2 }], SW)
    expect(upsertCallsByTable.get('sentence_scores')).toEqual([[
      { session_id: SID, item_code: 'sw01', words: 1, marks: 'XO' }, { session_id: SID, item_code: 'sw02', words: 2, marks: null },
    ]])
    expect(inCallsByTable.get('sentence_scores')).toEqual([['item_code', SW]])
  })
  it('빈 목록이면 쓰기 칸을 지우기만 한다(연결 해제)', async () => {
    await saveWriting(SID, 'word', [], WW)
    expect(upsertCallsByTable.get('writing_answers')).toBeUndefined()
    expect(deleteCallsByTable.get('writing_answers')).toHaveLength(1)
  })
  it('저장 실패는 던진다', async () => {
    enqueue('writing_answers', { error: { message: 'boom' } })
    await expect(saveWriting(SID, 'word', [{ itemCode: 'ww01', words: 1 }], WW)).rejects.toThrow('boom')
  })
})

describe('scanUploadTarget — 올릴 수 있는지 판단할 재료', () => {
  it('없는 세션이면 null', async () => {
    enqueue('sessions', { data: null, error: null })
    expect(await scanUploadTarget(SID)).toBeNull()
  })
  it('스캔본 관계가 배열로 와도 한 장으로 맞추고, 쓰기 채점 행을 함께 싣는다', async () => {
    const scan = { session_id: SID, path: `${SID}/1.jpg`, content_type: 'image/jpeg', bytes: 3, uploaded_at: 'T' }
    enqueue('sessions', { data: {
      class_code_id: 'c1', child_no: 5, grade: 1, started_at: 'S', submitted_at: 'T', writing_mode: 'scan',
      writing_answers: [{ item_code: 'ww01' }], sentence_scores: null, writing_scans: [scan],
    }, error: null })
    // started_at — 올리기 라우트가 지금 학기 검사인지 가린다(2026-11-05)
    expect(await scanUploadTarget(SID)).toStrictEqual({
      class_code_id: 'c1', child_no: 5, grade: 1, form_id: null, started_at: 'S', submitted_at: 'T', writing_mode: 'scan',
      writing_answers: [{ item_code: 'ww01' }], sentence_scores: [], scan,
    })
  })
})

describe('latestSubmittedSessionId — 스캔본이 붙을 검사(같은 학급·번호의 가장 최근 제출)', () => {
  it('학급·번호로 걸러 started_at 내림차순 첫 행 — 화면의 scanTargetSession과 같은 규칙', async () => {
    enqueue('sessions', { data: [{ id: 's-new' }], error: null })
    expect(await latestSubmittedSessionId('c1', 5)).toBe('s-new')
    expect(eqCallsByTable.get('sessions')).toEqual([['class_code_id', 'c1'], ['child_no', 5]])
    expect(orderCallsByTable.get('sessions')).toEqual([['started_at', { ascending: false }]])
  })
  it('제출된 검사가 없으면 null', async () => {
    enqueue('sessions', { data: [], error: null })
    expect(await latestSubmittedSessionId('c1', 5)).toBeNull()
  })
  it('조회 실패는 던진다(라우트가 502)', async () => {
    enqueue('sessions', { data: null, error: { message: 'boom' } })
    await expect(latestSubmittedSessionId('c1', 5)).rejects.toThrow('boom')
  })
})

describe('스캔본 스토리지·행', () => {
  it('uploadScanObject는 writing-scans 버킷에 덮어쓰기 없이(upsert:false) 올리고, 일시 오류는 한 번 더 시도한다', async () => {
    storage.upload.mockResolvedValueOnce({ error: { message: 'flaky' } }).mockResolvedValueOnce({ error: null })
    await uploadScanObject(`${SID}/1.jpg`, Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg')
    expect(storage.upload).toHaveBeenCalledTimes(2)
    expect(storage.upload.mock.calls[0][2]).toEqual({ contentType: 'image/jpeg', upsert: false })
    expect(storageBuckets).toEqual(['writing-scans', 'writing-scans'])
  })
  it('uploadScanObject는 두 번 다 실패하면 던진다', async () => {
    storage.upload.mockResolvedValue({ error: { message: 'down' } })
    await expect(uploadScanObject(`${SID}/1.jpg`, Buffer.from([1]), 'image/jpeg')).rejects.toThrow('down')
  })
  it('upsertWritingScan은 세션당 한 장(onConflict session_id)으로 넣거나 바꾼다', async () => {
    await upsertWritingScan({ sessionId: SID, path: `${SID}/2.jpg`, contentType: 'image/jpeg', bytes: 99 })
    const [row] = upsertCallsByTable.get('writing_scans')! as Record<string, unknown>[]
    expect(row).toMatchObject({ session_id: SID, path: `${SID}/2.jpg`, content_type: 'image/jpeg', bytes: 99 })
    expect(row.uploaded_at).toEqual(expect.any(String))
  })
  it('removeScanObjects는 빈 목록이면 스토리지를 부르지 않는다', async () => {
    await removeScanObjects([])
    expect(storage.remove).not.toHaveBeenCalled()
  })
  it('signedScanUrl은 1시간짜리 서명 URL', async () => {
    storage.createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://s/x' }, error: null })
    expect(await signedScanUrl(`${SID}/1.jpg`)).toBe('https://s/x')
    expect(storage.createSignedUrl).toHaveBeenCalledWith(`${SID}/1.jpg`, 3600)
  })
})

describe('unlinkWritingScan — 담당자의 연결 해제', () => {
  it('쓰기 채점 → 스캔본 행 → 파일 순서로 지운다 — 어디서 멈춰도 행이 가리키는 파일은 남는다', async () => {
    storage.list.mockResolvedValueOnce({ data: [{ name: '1.jpg' }], error: null })
    await unlinkWritingScan(SID, 'word', ['ww01', 'ww02'])
    expect(fromCalls).toEqual(['writing_answers', 'writing_scans'])
    expect(inCallsByTable.get('writing_answers')).toEqual([['item_code', ['ww01', 'ww02']]])
    expect(eqCallsByTable.get('writing_scans')).toEqual([['session_id', SID]])
    expect(storage.remove).toHaveBeenCalledWith([`${SID}/1.jpg`])
  })
  it('[REGRESSION] 행 삭제가 실패하면 파일을 지우지 않는다 — 행이 없는 파일을 가리키면 결과지가 서명 URL부터 실패했다', async () => {
    enqueue('writing_answers', { error: null })
    enqueue('writing_scans', { error: { message: 'row fail' } })
    await expect(unlinkWritingScan(SID, 'word', ['ww01'])).rejects.toThrow('row fail')
    expect(storage.remove).not.toHaveBeenCalled()
  })
  it('마지막 파일 정리가 실패해도 해제는 성공이다(고아 파일 — 검사를 지울 때 폴더째 정리된다)', async () => {
    storage.list.mockResolvedValueOnce({ data: [{ name: '1.jpg' }], error: null })
    storage.remove.mockResolvedValueOnce({ error: { message: 'rm fail' } })
    await expect(unlinkWritingScan(SID, 'word', ['ww01'])).resolves.toBeUndefined()
  })
})

describe('submitSession — 스캔본이면 앞선 시도가 남긴 쓰기 답을 지운다', () => {
  it('[REGRESSION] 화면 방식 제출이 확정 직전에 실패한 뒤 스캔본으로 다시 제출해도 쓰기 답이 남지 않는다', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    enqueue('writing_answers', { error: null })   // 지우기(보낸 것이 없음 = 쓰기 코드 전부)
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({ writingMode: 'scan', writingTask: { kind: 'word', codes: ['ww01', 'ww02'] } })).toBe('ok')
    // 확정(sessions update)이 통과한 **뒤에** 지운다 — 두 탭 경쟁에서 화면 방식의 쓰기를 지우지 않게
    expect(fromCalls).toEqual(['sessions', 'sessions', 'writing_answers'])
    expect(deleteCallsByTable.get('writing_answers')).toHaveLength(1)
    expect(inCallsByTable.get('writing_answers')).toEqual([['item_code', ['ww01', 'ww02']]])
  })
  it('문장 쓰기(G2)는 sentence_scores의 쓰기 코드(sw..)만 지운다 — 문장 읽기(rs..) 점수·낱말 쓰기 표는 건드리지 않는다', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 2 }, error: null })
    enqueue('sentence_scores', { error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    expect(await submit({ writingMode: 'scan', writingTask: { kind: 'sentence', codes: ['sw01', 'sw02'] } })).toBe('ok')
    expect(fromCalls).toEqual(['sessions', 'sessions', 'sentence_scores'])
    expect(deleteCallsByTable.get('sentence_scores')).toHaveLength(1)
    expect(inCallsByTable.get('sentence_scores')).toEqual([['item_code', ['sw01', 'sw02']]])
    expect(deleteCallsByTable.get('writing_answers')).toBeUndefined()
  })
  it('화면 방식은 지우지 않는다(보낸 답만 upsert)', async () => {
    enqueue('sessions', { data: { submitted_at: null, grade: 1 }, error: null })
    enqueue('sessions', { data: [{ id: SID }], error: null })
    await submit({ writingMode: 'screen', writingTask: { kind: 'word', codes: ['ww01'] } })
    expect(deleteCallsByTable.get('writing_answers')).toBeUndefined()
  })
})

describe('스캔본 — 업로드 재시도·되돌리기·올린 시각', () => {
  it('재시도가 「이미 있음」이면 첫 시도가 저장된 것이라 성공으로 본다(경로가 매번 새것)', async () => {
    storage.upload.mockResolvedValueOnce({ error: { message: 'network' } })
      .mockResolvedValueOnce({ error: { message: 'The resource already exists' } })
    await expect(uploadScanObject(`${SID}/9.jpg`, Buffer.from([1]), 'image/jpeg')).resolves.toBeUndefined()
  })
  it('restoreWritingScan은 옛 행이 있으면 그 값으로 되돌리고, 없었으면 지운다', async () => {
    const prev = { session_id: SID, path: `${SID}/1.jpg`, content_type: 'image/jpeg', bytes: 3, uploaded_at: 'T' }
    await restoreWritingScan(SID, prev)
    expect(upsertCallsByTable.get('writing_scans')).toEqual([prev])
    await restoreWritingScan(SID, null)
    expect(deleteCallsByTable.get('writing_scans')).toHaveLength(1)
  })
  it('scanUploadedAt — 붙어 있는 스캔본의 올린 시각, 없으면 null', async () => {
    enqueue('writing_scans', { data: { uploaded_at: '2026-09-30T05:00:00Z' }, error: null })
    expect(await scanUploadedAt(SID)).toBe('2026-09-30T05:00:00Z')
    enqueue('writing_scans', { data: null, error: null })
    expect(await scanUploadedAt(SID)).toBeNull()
  })
})

