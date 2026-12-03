// lib/teacher.ts — 선생님 페이지 서버 도우미(서버 전용). 출입증 쿠키 읽기·쓰기와 비밀번호 링크 만들기.
// 출입증 모양과 서명은 lib/auth(`createTeacherToken`), 계정·링크 행은 lib/db(migration 013).
import { NextResponse } from 'next/server'
import { createTeacherToken, sha256Hex, TEACHER_COOKIE, TEACHER_TTL_MS, verifyTeacherToken } from './auth'
import { findTeacherAccount, insertTeacherLink, type TeacherAccountRow } from './db'
import { env } from './env'
import { sendMail, teacherLinkMail, type MailResult } from './mail'

/** 링크 수명 — 처음 정하기 7일(승인 메일을 며칠 뒤에 열어도 되게), 찾기 30분(사용자 확정 2026-11-29, 담당자에게 보낸 자료 2쪽) */
export const LINK_TTL_MS = { setup: 7 * 24 * 3600_000, reset: 30 * 60_000 } as const
/** 같은 이메일로 링크를 다시 보내는 최소 간격 — 버튼 연타로 메일함이 차지 않게. 간격은 DB의 마지막 발급 시각으로 잰다 */
export const LINK_RESEND_MS = 60_000

/** 요청 쿠키에서 한 값 — 라우트는 Request만 받으므로 헤더를 직접 읽는다 */
function cookieOf(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

/** 로그인한 선생님 계정과 출입증 만료 시각(ms). 출입증이 없거나 만료·변조됐거나, 그사이 비밀번호가 바뀌었으면(버전이 다르면) null */
export async function currentTeacher(req: Request): Promise<(TeacherAccountRow & { exp: number }) | null> {
  const raw = cookieOf(req, TEACHER_COOKIE)
  if (!raw) return null
  const t = await verifyTeacherToken(raw, env('SESSION_SECRET'))
  if (!t) return null
  const acc = await findTeacherAccount(t.email)
  if (!acc?.password_hash || acc.password_ver !== t.ver) return null
  return { ...acc, exp: t.exp }
}

/** 출입증 쿠키를 싣는다 — 관리자 쿠키와 같은 속성(httpOnly·lax·프로덕션 secure), 수명은 토큰 TTL 하나로 */
export async function withTeacherCookie(res: NextResponse, email: string, ver: number): Promise<NextResponse> {
  res.cookies.set(TEACHER_COOKIE, await createTeacherToken(email, ver, env('SESSION_SECRET')), {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge: TEACHER_TTL_MS / 1000,
    secure: process.env.NODE_ENV === 'production',
  })
  return res
}

export function clearTeacherCookie(res: NextResponse): NextResponse {
  res.cookies.set(TEACHER_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0, secure: process.env.NODE_ENV === 'production' })
  return res
}

/** 링크 토큰 — 32바이트 base64url(43자, lib/schema `TEACHER_LINK_TOKEN_RE`) */
export function newLinkToken(): string {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const linkTokenHash = (token: string) => sha256Hex(token)

/** 링크를 만들어 DB에 넣고 주소를 돌려준다 — 승인 메일(처음 정하기)과 「잊으셨나요?」 메일이 쓴다 */
export async function createTeacherLink(email: string, purpose: 'setup' | 'reset', origin: string): Promise<string> {
  const token = newLinkToken()
  await insertTeacherLink({
    tokenHash: await linkTokenHash(token), email, purpose,
    expiresAt: new Date(Date.now() + LINK_TTL_MS[purpose]).toISOString(),
  })
  return `${origin}/teacher/password?t=${token}`
}

/** 링크를 만들어 메일로 보낸다. 받는 주소는 호출부가 학급에 등록된 이메일인지 확인한 뒤 넘긴다 */
export async function sendTeacherLink(email: string, purpose: 'setup' | 'reset', origin: string): Promise<MailResult> {
  const mail = teacherLinkMail({ url: await createTeacherLink(email, purpose, origin), purpose })
  return sendMail({ ...mail, to: email })
}

/** 메일·화면에 싣는 앱 주소 — 승인 라우트와 같은 규칙(APP_URL 우선) */
export const appOrigin = (req: Request) => process.env.APP_URL?.trim() || new URL(req.url).origin

/** 아동 실명·학급 정보가 실리는 응답 — 중간 캐시·뒤로 가기 복원에 남기지 않는다(결과지 라우트와 같은 방침) */
export const NO_STORE = { 'cache-control': 'no-store' } as const

/** 선생님 페이지 반 목록 한 줄(GET /api/teacher/classes) — 화면은 `import type`으로만 쓴다 */
export interface TeacherClass {
  id: string; code: string
  schoolName: string; grade: number; classNo: number
  teacherName: string; role: 'homeroom' | 'basic'
  schoolYear: number
  /** 지난 학년도 학급 — 결과는 보고 새 검사는 못 한다(migration 012) */
  past: boolean
  /** 이 반의 결과지 토큰(3시간) */
  token: string
}
