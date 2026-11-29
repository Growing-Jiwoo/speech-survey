// 선생님 페이지 인증(체크리스트 3.4·3.5·3.6·3.26) — 출입증 분리, 로그인 잠금 키, 링크 응답, 비밀번호 저장, 반 목록.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { hash } from '@node-rs/argon2'

vi.mock('@/lib/db', () => ({
  isLoginLocked: vi.fn().mockResolvedValue(false),
  recordLoginFailure: vi.fn().mockResolvedValue(undefined),
  clearLoginFailures: vi.fn().mockResolvedValue(undefined),
  findTeacherAccount: vi.fn(),
  ensureTeacherAccount: vi.fn(),
  teacherClasses: vi.fn(),
  latestTeacherLinkAt: vi.fn(),
  insertTeacherLink: vi.fn().mockResolvedValue(undefined),
  teacherLinkInfo: vi.fn(),
  consumeTeacherLink: vi.fn(),
  changeTeacherPassword: vi.fn(),
}))
vi.mock('@/lib/env', () => ({ env: () => 'secret' }))
vi.mock('@/lib/mail', async orig => ({ ...(await orig<typeof import('@/lib/mail')>()), sendMail: vi.fn().mockResolvedValue({ ok: true, id: 'm1' }) }))

import { createResultsToken, createTeacherToken, createToken, TEACHER_COOKIE, verifyResultsToken, verifyTeacherToken, verifyToken } from '@/lib/auth'
import * as db from '@/lib/db'
import * as mail from '@/lib/mail'
import { POST as LOGIN } from '@/app/api/teacher/login/route'
import { POST as LINK } from '@/app/api/teacher/link/route'
import { GET as LINK_INFO, POST as SET_PW } from '@/app/api/teacher/password/route'
import { POST as CHANGE_PW } from '@/app/api/teacher/password/change/route'
import { GET as CLASSES } from '@/app/api/teacher/classes/route'
import { termOf } from '@/lib/format'

const EMAIL = 'kim@school.kr'
const PW = 'correct-horse'
let HASH = ''

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const cookieFrom = (res: Response) => /teacher_token=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? ''
const withCookie = async (ver = 1) => ({ cookie: `${TEACHER_COOKIE}=${await createTeacherToken(EMAIL, ver, 'secret')}` })
const CLASS = {
  id: '11111111-1111-4111-8111-111111111111', code: 'K7M2P9', school_region: '대구', school_id: 'S1', school_name: '예시초',
  grade: 1, class_no: 2, teacher_name: '김서연', teacher_phone: null, teacher_email: EMAIL, created_at: '2026-09-01T00:00:00.000Z',
  status: 'active' as const, applied_at: null, apply_seq: 1, school_year: termOf(new Date().toISOString()).year,
  applicant_role: 'homeroom' as const, apply_batch: null,
}

beforeEach(async () => {
  HASH ||= await hash(PW)
  vi.clearAllMocks()
  vi.mocked(db.isLoginLocked).mockResolvedValue(false)
  vi.mocked(db.findTeacherAccount).mockResolvedValue({ email: EMAIL, password_hash: HASH, password_ver: 1 })
  vi.mocked(db.teacherClasses).mockResolvedValue([CLASS])
  vi.mocked(db.latestTeacherLinkAt).mockResolvedValue(null)
  vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: EMAIL, password_hash: null, password_ver: 0 })
})

describe('출입증 분리 — 같은 키로 만든 토큰끼리 서로 통과하지 않는다(3.4)', () => {
  it('선생님 출입증은 관리자·결과지 검증을 통과하지 못한다', async () => {
    const t = await createTeacherToken(EMAIL, 1, 'secret')
    expect(await verifyToken(t, 'secret')).toBe(false)
    expect(await verifyResultsToken(t, 'secret')).toBeNull()
    expect(await verifyTeacherToken(t, 'secret')).toMatchObject({ email: EMAIL, ver: 1 })
  })
  it('관리자 쿠키·결과지 토큰은 선생님 출입증으로 통과하지 못한다', async () => {
    expect(await verifyTeacherToken(await createToken('secret'), 'secret')).toBeNull()
    expect(await verifyTeacherToken(await createResultsToken(CLASS.id, 'secret'), 'secret')).toBeNull()
  })
  it('만료·변조·다른 키는 null', async () => {
    expect(await verifyTeacherToken(await createTeacherToken(EMAIL, 1, 'secret', -1), 'secret')).toBeNull()
    const t = await createTeacherToken(EMAIL, 1, 'secret')
    expect(await verifyTeacherToken(t.replace('.1.', '.2.'), 'secret')).toBeNull()
    expect(await verifyTeacherToken(t, 'other')).toBeNull()
  })
})

describe('POST /api/teacher/login', () => {
  it('맞으면 200과 출입증 쿠키, 잠금 키는 이메일+IP', async () => {
    const res = await LOGIN(post('/api/teacher/login', { email: ' Kim@School.kr ', password: PW }, { 'x-real-ip': '1.2.3.4' }))
    expect(res.status).toBe(200)
    expect(await verifyTeacherToken(cookieFrom(res), 'secret')).toMatchObject({ email: EMAIL, ver: 1 })
    expect(db.findTeacherAccount).toHaveBeenCalledWith(EMAIL)  // 소문자로 찾는다
    expect(db.clearLoginFailures).toHaveBeenCalledWith(`teacher:${EMAIL}|1.2.3.4`)
  })
  it('틀린 비밀번호, 없는 계정, 비밀번호를 아직 정하지 않은 계정은 모두 같은 401 문구', async () => {
    const msgs: string[] = []
    for (const acc of [{ email: EMAIL, password_hash: HASH, password_ver: 1 }, null, { email: EMAIL, password_hash: null, password_ver: 0 }]) {
      vi.mocked(db.findTeacherAccount).mockResolvedValue(acc)
      const res = await LOGIN(post('/api/teacher/login', { email: EMAIL, password: acc?.password_hash ? 'wrong' : PW }, { 'x-real-ip': '1.2.3.4' }))
      expect(res.status).toBe(401)
      msgs.push((await res.json()).error)
    }
    expect(new Set(msgs).size).toBe(1)
    expect(db.recordLoginFailure).toHaveBeenCalledWith(`teacher:${EMAIL}|1.2.3.4`, expect.any(Number))
  })
  it('잠겼으면 429이고 비밀번호를 보지 않는다', async () => {
    vi.mocked(db.isLoginLocked).mockResolvedValue(true)
    expect((await LOGIN(post('/api/teacher/login', { email: EMAIL, password: PW }))).status).toBe(429)
    expect(db.findTeacherAccount).not.toHaveBeenCalled()
  })
})

describe('POST /api/teacher/link — 「처음 오셨거나 비밀번호를 잊으셨나요?」', () => {
  it('등록된 이메일이든 아니든 응답이 같다', async () => {
    const a = await LINK(post('/api/teacher/link', { email: EMAIL }, { 'x-real-ip': '7.7.7.1' }))
    vi.mocked(db.teacherClasses).mockResolvedValue([])
    const b = await LINK(post('/api/teacher/link', { email: 'nobody@x.kr' }, { 'x-real-ip': '7.7.7.2' }))
    expect([a.status, b.status]).toEqual([200, 200])
    expect(await a.json()).toEqual(await b.json())
    expect(mail.sendMail).toHaveBeenCalledTimes(1)
    expect(vi.mocked(mail.sendMail).mock.calls[0][0].to).toBe(EMAIL)
  })
  it('비밀번호가 없으면 처음 정하기(7일), 있으면 찾기(30분) 링크', async () => {
    await LINK(post('/api/teacher/link', { email: EMAIL }, { 'x-real-ip': '7.7.7.3' }))
    vi.mocked(db.ensureTeacherAccount).mockResolvedValue({ email: EMAIL, password_hash: HASH, password_ver: 1 })
    await LINK(post('/api/teacher/link', { email: EMAIL }, { 'x-real-ip': '7.7.7.3' }))
    const [setup, reset] = vi.mocked(db.insertTeacherLink).mock.calls.map(c => c[0])
    expect([setup.purpose, reset.purpose]).toEqual(['setup', 'reset'])
    const days = (Date.parse(setup.expiresAt) - Date.now()) / 86_400_000
    const mins = (Date.parse(reset.expiresAt) - Date.now()) / 60_000
    expect(days).toBeGreaterThan(6.9); expect(mins).toBeLessThanOrEqual(30)
    expect(setup.tokenHash).toMatch(/^[0-9a-f]{64}$/)  // 원문이 아니라 해시만 DB에
    expect(vi.mocked(mail.sendMail).mock.calls[0][0].html).toContain('/teacher/password?t=')
  })
  it('1분 안에 다시 누르면 보내지 않는다(간격은 DB 시각)', async () => {
    vi.mocked(db.latestTeacherLinkAt).mockResolvedValue(new Date(Date.now() - 10_000).toISOString())
    expect((await LINK(post('/api/teacher/link', { email: EMAIL }, { 'x-real-ip': '7.7.7.4' }))).status).toBe(200)
    expect(mail.sendMail).not.toHaveBeenCalled()
  })
})

describe('/api/teacher/password — 링크로 비밀번호 정하기', () => {
  const T = 'A'.repeat(43)
  it('GET은 소진하지 않고 이메일만 알려 준다', async () => {
    vi.mocked(db.teacherLinkInfo).mockResolvedValue({ email: EMAIL, purpose: 'setup' })
    const res = await LINK_INFO(new Request(`http://x/api/teacher/password?t=${T}`))
    expect(await res.json()).toEqual({ email: EMAIL, purpose: 'setup' })
    expect(db.consumeTeacherLink).not.toHaveBeenCalled()
  })
  it('POST는 소진하며 저장하고 바로 로그인시킨다', async () => {
    vi.mocked(db.consumeTeacherLink).mockResolvedValue(EMAIL)
    const res = await SET_PW(post('/api/teacher/password', { token: T, password: 'new-password' }))
    expect(res.status).toBe(200)
    expect(await verifyTeacherToken(cookieFrom(res), 'secret')).toMatchObject({ email: EMAIL, ver: 1 })
  })
  it('쓴 링크·만료 링크는 410, 짧은 비밀번호는 400', async () => {
    vi.mocked(db.consumeTeacherLink).mockResolvedValue(null)
    expect((await SET_PW(post('/api/teacher/password', { token: T, password: 'new-password' }))).status).toBe(410)
    const short = await SET_PW(post('/api/teacher/password', { token: T, password: 'short' }))
    expect(short.status).toBe(400)
    expect((await short.json()).error).toContain('8자')
  })
})

describe('출입증이 있어야 하는 라우트', () => {
  it('반 목록 — 없으면 401, 있으면 반마다 결과지 토큰', async () => {
    expect((await CLASSES(new Request('http://x/api/teacher/classes'))).status).toBe(401)
    const res = await CLASSES(new Request('http://x/api/teacher/classes', { headers: await withCookie() }))
    const j = await res.json()
    expect(j.classes).toHaveLength(1)
    expect(await verifyResultsToken(j.classes[0].token, 'secret')).toBe(CLASS.id)
    expect(j.classes[0]).toMatchObject({ code: 'K7M2P9', past: false, role: 'homeroom' })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  it('반의 결과지 토큰은 출입증이 끝나는 시각에 함께 끝난다 — 로그아웃 뒤 화면에 남은 토큰이 살지 않게', async () => {
    const cookie = `${TEACHER_COOKIE}=${await createTeacherToken(EMAIL, 1, 'secret', 60_000)}`  // 1분 남은 출입증
    const j = await (await CLASSES(new Request('http://x/api/teacher/classes', { headers: { cookie } }))).json()
    const exp = Number(j.classes[0].token.split('.')[1])
    expect(exp - Date.now()).toBeLessThanOrEqual(60_000)
  })
  it('비밀번호를 바꾼 뒤의 옛 출입증은 401(버전이 다르다)', async () => {
    vi.mocked(db.findTeacherAccount).mockResolvedValue({ email: EMAIL, password_hash: HASH, password_ver: 2 })
    expect((await CLASSES(new Request('http://x/api/teacher/classes', { headers: await withCookie(1) }))).status).toBe(401)
  })
  it('비밀번호 바꾸기 — 지금 비밀번호가 틀리면 400과 잠금 기록, 맞으면 새 버전 출입증', async () => {
    const wrong = await CHANGE_PW(new Request('http://x/api/teacher/password/change', {
      method: 'POST', headers: { ...(await withCookie()), 'x-real-ip': '5.5.5.5' }, body: JSON.stringify({ current: 'nope', password: 'brand-new-pw' }) }))
    expect(wrong.status).toBe(400)
    expect(db.recordLoginFailure).toHaveBeenCalledWith(`teacher:${EMAIL}|5.5.5.5`, expect.any(Number))
    vi.mocked(db.changeTeacherPassword).mockResolvedValue(2)
    const ok = await CHANGE_PW(new Request('http://x/api/teacher/password/change', {
      method: 'POST', headers: await withCookie(), body: JSON.stringify({ current: PW, password: 'brand-new-pw' }) }))
    expect(ok.status).toBe(200)
    expect(await verifyTeacherToken(cookieFrom(ok), 'secret')).toMatchObject({ email: EMAIL, ver: 2 })
  })
})
