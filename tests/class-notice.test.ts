// 학급 완료 알림(lib/class-notice, 2026-12-15) — 명단 전원 제출 + 스캔본 모두 올라옴(2026-12-28) → 관리자, 명단 전원 채점 완료 → 선생님. 학기마다 한 번.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db', () => ({
  sessionClassOf: vi.fn(), findClassCodeById: vi.fn(), listRosterAll: vi.fn(), classResults: vi.fn(),
  claimClassNotice: vi.fn(), releaseClassNotice: vi.fn(),
}))
vi.mock('@/lib/mail', () => ({
  sendMail: vi.fn(),
  classTestedMail: vi.fn(() => ({ to: '', subject: 'tested', html: '' })),
  scoredNoticeMail: vi.fn(() => ({ to: '', subject: 'scored', html: '' })),
}))

import { classDone, notifyAfterRosterRemoval, notifyIfClassDone } from '@/lib/class-notice'
import * as db from '@/lib/db'
import { sendMail } from '@/lib/mail'
import type { ResultsChild, ResultsSession } from '@/lib/results'

const STARTED = '2026-12-10T01:00:00.000Z'
const CLS = { id: 'c1', school_name: '예시초', grade: 1, class_no: 2, teacher_name: '김담임', teacher_email: 't@school.kr', applicant_role: 'homeroom' }
const rosterRow = (no: number, removed = false) => ({ child_no: no, child_name: `아이${no}`, gender: '남', birth_ymd: '20190101', removed })
const sessionRow = (no: number, submitted: boolean, scanned = submitted) => ({
  id: `s${no}`, child_no: no, child_name: `아이${no}`, gender: '남', grade: 1, form_id: null, birth_ymd: '20190101', checklist: [],
  started_at: STARTED, submitted_at: submitted ? STARTED : null, writing_mode: 'scan',
  recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [], writing_scan: scanned ? { uploaded_at: STARTED } : null,
})
const child = (inRoster: boolean, sessions: Partial<ResultsSession>[]): ResultsChild =>
  ({ childNo: 1, name: 'a', gender: '남', inRoster, sessions: sessions as ResultsSession[] })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('ADMIN_NOTIFY_EMAIL', 'admin@t.kr')
  vi.mocked(db.sessionClassOf).mockResolvedValue({ class_code_id: 'c1', started_at: STARTED })
  vi.mocked(db.findClassCodeById).mockResolvedValue(CLS as never)
  vi.mocked(db.claimClassNotice).mockResolvedValue(true)
  vi.mocked(sendMail).mockResolvedValue({ ok: true, id: 'm' })
})

describe('classDone', () => {
  it('명단 아이만 본다 — 명단이 없으면 끝을 알 수 없다', () => {
    expect(classDone([child(false, [{ submittedAt: STARTED }])], 'tested')).toBe(false)
    expect(classDone([child(true, [{ submittedAt: STARTED }]), child(false, [])], 'tested')).toBe(true)
  })
  it('tested는 스캔본까지 — 스캔 대기면 아직이고, 올림·채점됨·화면 방식이면 끝이다(담당자 확정 2026-12-28)', () => {
    const s = (scanState: ResultsSession['scanState']) => ({ submittedAt: STARTED, scanState })
    expect(classDone([child(true, [s('wait')])], 'tested')).toBe(false)
    for (const st of ['uploaded', 'scored', 'screen'] as const) expect(classDone([child(true, [s(st)])], 'tested')).toBe(true)
    // 대표 검사(가장 최근 제출)만 본다 — 재검사로 대체된 앞 차수의 스캔 대기는 기다리지 않고, 그만둔 재검사는 막지 않는다
    expect(classDone([child(true, [s('wait'), s('uploaded')])], 'tested')).toBe(true)
    expect(classDone([child(true, [s('uploaded'), s('wait')])], 'tested')).toBe(false)
    expect(classDone([child(true, [s('uploaded'), { submittedAt: null, scanState: 'unsubmitted' }])], 'tested')).toBe(true)
  })
  it('scored는 대표 검사(가장 최근 제출)의 판정이 있어야 한다 — 재검사를 제출하고 채점 전이면 아직이다', () => {
    const scored = { submittedAt: STARTED, status: 'scored' as const, verdict: 'good' as const }
    expect(classDone([child(true, [scored])], 'scored')).toBe(true)
    expect(classDone([child(true, [scored, { submittedAt: STARTED, status: 'scoring', verdict: null }])], 'scored')).toBe(false)
  })
})

describe('notifyIfClassDone', () => {
  it('명단 전원이 제출하고 스캔본도 다 올라오면 관리자에게 한 통 — 뺀 학생은 세지 않는다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1), rosterRow(2), rosterRow(3, true)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true), sessionRow(2, true)] as never)
    await notifyIfClassDone('s2', 'tested', 'https://x.test')
    expect(db.claimClassNotice).toHaveBeenCalledWith('c1', 'tested', '2026-2')
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'admin@t.kr' }))
  })
  it('남은 아이가 있으면 보내지 않는다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1), rosterRow(2)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true), sessionRow(2, false)] as never)
    await notifyIfClassDone('s1', 'tested', 'https://x.test')
    expect(db.claimClassNotice).not.toHaveBeenCalled()
    expect(sendMail).not.toHaveBeenCalled()
  })
  it('전원이 제출했어도 스캔본이 하나라도 없으면 보내지 않는다(담당자 확정 2026-12-28)', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1), rosterRow(2)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true), sessionRow(2, true, false)] as never)
    await notifyIfClassDone('s2', 'tested', 'https://x.test')
    expect(db.claimClassNotice).not.toHaveBeenCalled()
    expect(sendMail).not.toHaveBeenCalled()
  })
  it('이 학기에 이미 보냈으면(잡기 실패) 보내지 않고, 발송이 실패하면 잡은 것을 놓는다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true)] as never)
    vi.mocked(db.claimClassNotice).mockResolvedValueOnce(false)
    await notifyIfClassDone('s1', 'tested', 'https://x.test')
    expect(sendMail).not.toHaveBeenCalled()
    vi.mocked(sendMail).mockResolvedValueOnce({ ok: false, error: 'x' })
    await notifyIfClassDone('s1', 'tested', 'https://x.test')
    expect(db.releaseClassNotice).toHaveBeenCalledWith('c1', 'tested', '2026-2')
  })
  it('채점이 남았으면 선생님에게 보내지 않는다(제출만 한 검사)', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true)] as never)
    await notifyIfClassDone('s1', 'scored', 'https://x.test')
    expect(sendMail).not.toHaveBeenCalled()
  })
  it('DB 오류에도 던지지 않는다', async () => {
    vi.mocked(db.sessionClassOf).mockRejectedValueOnce(new Error('down'))
    await expect(notifyIfClassDone('s1', 'tested', 'https://x.test')).resolves.toBeUndefined()
  })
})

describe('notifyAfterRosterRemoval', () => {
  it('남은 결석생을 빼서 학급이 끝나면 관리자에게 한 통 — 학기는 남은 학생의 최근 검사로 본다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1), rosterRow(2, true)] as never)
    vi.mocked(db.classResults).mockResolvedValue([sessionRow(1, true)] as never)
    await notifyAfterRosterRemoval('c1', 'https://x.test')
    expect(db.claimClassNotice).toHaveBeenCalledWith('c1', 'tested', '2026-2')
    expect(sendMail).toHaveBeenCalledTimes(1)
  })
  it('남은 학생이 스캔 대기이거나 검사가 하나도 없으면 보내지 않는다', async () => {
    vi.mocked(db.listRosterAll).mockResolvedValue([rosterRow(1), rosterRow(2, true)] as never)
    vi.mocked(db.classResults).mockResolvedValueOnce([sessionRow(1, true, false)] as never).mockResolvedValueOnce([])
    await notifyAfterRosterRemoval('c1', 'https://x.test')
    await notifyAfterRosterRemoval('c1', 'https://x.test')
    expect(sendMail).not.toHaveBeenCalled()
  })
  it('DB 오류에도 던지지 않는다', async () => {
    vi.mocked(db.listRosterAll).mockRejectedValueOnce(new Error('down'))
    await expect(notifyAfterRosterRemoval('c1', 'https://x.test')).resolves.toBeUndefined()
  })
})
