// /api/teacher/password — 메일의 [비밀번호 정하기] 링크(체크리스트 3.6·3.10).
//  GET ?t=<토큰>: 링크가 쓸 수 있는지와 이메일·종류만 알려 준다. **소진하지 않는다** — 메일 보안 검사기가 링크를 미리 연다.
//  POST { token, password }: [저장] — 링크 소진과 비밀번호 저장을 한 트랜잭션으로(migration 013 consume_teacher_link) 하고 바로 로그인시킨다.
import { NextResponse } from 'next/server'
import { hash } from '@node-rs/argon2'
import { consumeTeacherLink, findTeacherAccount, teacherLinkInfo } from '@/lib/db'
import { jsonError } from '@/lib/request'
import { TEACHER_LINK_TOKEN_RE, teacherSetPasswordSchema } from '@/lib/schema'
import { linkTokenHash, NO_STORE, withTeacherCookie } from '@/lib/teacher'

export const runtime = 'nodejs'

const EXPIRED_MSG = '링크가 만료됐거나 이미 쓴 링크예요.'

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') ?? ''
  if (!TEACHER_LINK_TOKEN_RE.test(t)) return jsonError(EXPIRED_MSG, 410)
  try {
    const info = await teacherLinkInfo(await linkTokenHash(t))
    if (!info) return jsonError(EXPIRED_MSG, 410)
    return NextResponse.json(info, { headers: NO_STORE })
  } catch (e) {
    console.error('[teacher/password] 조회 실패', e)
    return jsonError('잠시 후 다시 시도해 주세요.', 502)
  }
}

export async function POST(req: Request) {
  const parsed = teacherSetPasswordSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    const msg = parsed.error.issues.find(i => i.path[0] === 'password')?.message
    return jsonError(msg ?? EXPIRED_MSG, msg ? 400 : 410)
  }
  try {
    const email = await consumeTeacherLink(await linkTokenHash(parsed.data.token), await hash(parsed.data.password))
    if (!email) return jsonError(EXPIRED_MSG, 410)
    const acc = await findTeacherAccount(email)
    if (!acc) throw new Error('비밀번호를 정한 계정이 없습니다')
    return withTeacherCookie(NextResponse.json({ ok: true }, { headers: NO_STORE }), acc.email, acc.password_ver)
  } catch (e) {
    console.error('[teacher/password] 저장 실패', e)
    return jsonError('저장하지 못했어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}
