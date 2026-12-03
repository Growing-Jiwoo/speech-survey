// POST /api/teacher/login — 선생님 페이지 로그인(이메일 + 비밀번호, 체크리스트 3.5·3.9). 이메일 로그인은 담당자 요청(2026-11-29).
// 잠금: 5번 틀리면 10분(관리자 로그인과 같은 값 — lib/login-policy). 키는 **이메일 + IP**다 — IP만으로 잠그면 학교 건물 하나가
// IP 하나라 한 선생님의 실수로 학교 전체가 잠긴다. 키는 login_attempts에 `teacher:` 접두사로 넣어 관리자 키와 섞이지 않는다.
// 오류 문구는 계정이 있든 없든, 비밀번호를 아직 정하지 않았든 같다 — 문구로 가입 여부가 드러나지 않게.
import { NextResponse } from 'next/server'
import { hash, verify } from '@node-rs/argon2'
import { clearLoginFailures, findTeacherAccount, isLoginLocked, recordLoginFailure } from '@/lib/db'
import { IP_MAX_FAILS, LOCKED_MSG, LOCK_MS } from '@/lib/login-policy'
import { clientIp, jsonError } from '@/lib/request'
import { teacherLoginSchema } from '@/lib/schema'
import { NO_STORE, withTeacherCookie } from '@/lib/teacher'

export const runtime = 'nodejs' // @node-rs/argon2는 네이티브 바인딩

// 뒷문장: 승인 메일의 [비밀번호 정하기]를 안 누르고 바로 로그인부터 해 보는 선생님이 흔하다 — 누구에게나 같은 문구라 가입 여부는 드러나지 않는다
const WRONG_MSG = '이메일 또는 비밀번호가 맞지 않아요.\n처음 오셨다면 아래 「처음 오셨거나 비밀번호를 잊으셨나요?」로 비밀번호를 먼저 정해 주세요.'

/** 계정이 없을 때도 같은 시간이 들게 하는 해시 — 응답 시간으로 가입 여부가 드러나지 않게(처음 한 번만 만든다) */
let dummy: Promise<string> | null = null

export async function POST(req: Request) {
  const parsed = teacherLoginSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonError('이메일과 비밀번호를 확인해 주세요.', 400)
  const { email, password } = parsed.data
  const key = `teacher:${email}|${clientIp(req)}`
  try {
    if (await isLoginLocked(key, IP_MAX_FAILS)) return jsonError(LOCKED_MSG, 429)
    const acc = await findTeacherAccount(email)
    let ok = false
    try { ok = await verify(acc?.password_hash ?? await (dummy ??= hash('kodys-teacher-dummy')), password) && !!acc?.password_hash }
    catch (e) { console.error('[teacher/login] 해시 검증 오류', e) }
    if (!ok || !acc) {
      await recordLoginFailure(key, LOCK_MS)
      return jsonError(WRONG_MSG, 401)
    }
    await clearLoginFailures(key)
    return withTeacherCookie(NextResponse.json({ ok: true }, { headers: NO_STORE }), acc.email, acc.password_ver)
  } catch (e) {
    console.error('[teacher/login] 실패', e)
    return jsonError('잠시 후 다시 시도해 주세요.', 502)
  }
}
