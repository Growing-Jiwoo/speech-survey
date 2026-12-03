// POST /api/teacher/password/change — 로그인한 선생님의 [비밀번호 바꾸기](체크리스트 3.10). 지금 비밀번호를 한 번 더 받는다.
// 틀리면 로그인과 같은 잠금 키(이메일 + IP)에 센다 — 열어 둔 화면에서 비밀번호를 맞혀 보는 길이 되지 않게.
// 바꾸면 비밀번호 버전이 올라 다른 기기의 출입증은 끝나고, 이 기기에는 새 출입증을 싣는다.
import { NextResponse } from 'next/server'
import { hash, verify } from '@node-rs/argon2'
import { changeTeacherPassword, clearLoginFailures, isLoginLocked, recordLoginFailure } from '@/lib/db'
import { IP_MAX_FAILS, LOCKED_MSG, LOCK_MS } from '@/lib/login-policy'
import { clientIp, jsonError } from '@/lib/request'
import { teacherChangePasswordSchema } from '@/lib/schema'
import { currentTeacher, NO_STORE, withTeacherCookie } from '@/lib/teacher'

export const runtime = 'nodejs'

export async function POST(req: Request) {
  try {
    const acc = await currentTeacher(req)
    if (!acc?.password_hash) return jsonError('다시 로그인해 주세요.', 401)
    const parsed = teacherChangePasswordSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? '입력값을 다시 확인해 주세요.', 400)
    const key = `teacher:${acc.email}|${clientIp(req)}`
    if (await isLoginLocked(key, IP_MAX_FAILS)) return jsonError(LOCKED_MSG, 429)
    let ok = false
    try { ok = await verify(acc.password_hash, parsed.data.current) } catch (e) { console.error('[teacher/password/change] 해시 검증 오류', e) }
    if (!ok) {
      await recordLoginFailure(key, LOCK_MS)
      return jsonError('지금 비밀번호가 맞지 않아요.', 400)
    }
    await clearLoginFailures(key)
    const ver = await changeTeacherPassword(acc.email, acc.password_ver, await hash(parsed.data.password))
    if (ver === 'stale') return jsonError('다른 곳에서 비밀번호가 바뀌었어요. 다시 로그인해 주세요.', 409)
    return withTeacherCookie(NextResponse.json({ ok: true }, { headers: NO_STORE }), acc.email, ver)
  } catch (e) {
    console.error('[teacher/password/change] 실패', e)
    return jsonError('바꾸지 못했어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}
