// 선생님 페이지 [학생 추가](체크리스트 3.14) — POST /api/results/<토큰>/roster { add, consent }
import { describe, it, expect, vi, beforeEach } from 'vitest'

// 학급 완료 알림은 응답 뒤(after)에 돈다 — 여기서는 부르는지만 본다(판정은 tests/class-notice.test.ts)
vi.mock('@/lib/class-notice', () => ({ notifyIfClassDone: vi.fn(), notifyAfterRosterRemoval: vi.fn() }))
vi.mock('next/server', async orig => ({ ...(await orig<typeof import('next/server')>()), after: (f: () => unknown) => { f() } }))
vi.mock('@/lib/db', () => ({
  addRosterChild: vi.fn(), removedRosterState: vi.fn(), setRosterRemoved: vi.fn(),
}))
vi.mock('@/lib/env', () => ({ env: () => 'secret' }))

import { createResultsToken } from '@/lib/auth'
import * as db from '@/lib/db'
import { notifyAfterRosterRemoval } from '@/lib/class-notice'
import { POST } from '@/app/api/results/[token]/roster/route'

const CID = '11111111-1111-4111-8111-111111111111'
const CHILD = { childNo: 9, name: '윤하준', gender: '남', birthYmd: '190521' }
const call = async (body: unknown) => {
  const token = await createResultsToken(CID, 'secret')
  return POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ token }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(db.removedRosterState).mockResolvedValue(null)
  vi.mocked(db.addRosterChild).mockResolvedValue('added')
})

describe('학생 추가', () => {
  it('동의 확인이 있으면 넣고, 동의 시각을 남긴다', async () => {
    expect((await call({ add: CHILD, consent: true })).status).toBe(200)
    expect(db.addRosterChild).toHaveBeenCalledWith(CID, CHILD, expect.any(String))
  })
  it('동의 확인이 없으면 400 — 넣지 않는다', async () => {
    const res = await call({ add: CHILD, consent: false })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('법정대리인 동의')
    expect(db.addRosterChild).not.toHaveBeenCalled()
  })
  it('명단에 있는 번호는 409', async () => {
    vi.mocked(db.addRosterChild).mockResolvedValue('exists')
    expect((await call({ add: CHILD, consent: true })).status).toBe(409)
  })
  it('뺀 아이 자리에 검사가 남았으면 409 — 기록이 한 번호로 섞이지 않게', async () => {
    vi.mocked(db.removedRosterState).mockResolvedValue({ hasTests: true })
    expect((await call({ add: CHILD, consent: true })).status).toBe(409)
    expect(db.addRosterChild).not.toHaveBeenCalled()
  })
  it('빼기·되살리기는 그대로 — 뺄 때만 학급 완료 알림을 부른다', async () => {
    vi.mocked(db.setRosterRemoved).mockResolvedValue('ok')
    expect((await call({ childNo: 3, removed: false })).status).toBe(200)
    expect(notifyAfterRosterRemoval).not.toHaveBeenCalled()
    expect((await call({ childNo: 3, removed: true })).status).toBe(200)
    expect(notifyAfterRosterRemoval).toHaveBeenCalledWith(CID, expect.any(String))
  })
})
