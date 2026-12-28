// POST /api/results/[token]/roster — 교사 결과지에서 명단 빼기·되살리기, 선생님 페이지의 [학생 추가](체크리스트 3.14). 인증은 학급 스코프 토큰(담임 메일 링크).
// 전학 간 아이를 명단에서 빼고 검사 기록은 남기는 것은 담당자 확정(2026-11-06, 답장에 대한 회신 원문 「오케이 고마워!!」)이고,
// 담임·관리자 **둘 다** 할 수 있게 한 것은 사용자가 정했다(관리자만이면 담임이 매번 연락해야 하고, 담임만이면 담임이
// 자리에 없을 때 대신할 사람이 없다). 시작 화면에는 두지 않는다 — 학급 코드만 알면 아이도 들어오는 공용 기기다.
// 검사 기록(sessions)은 건드리지 않는다 — 세션은 명단이 아니라 학급 코드에 붙어 있다(lib/db setRosterRemoved).
import { after, NextResponse } from 'next/server'
import { verifyResultsToken } from '@/lib/auth'
import { addRosterChild, removedRosterState, setRosterRemoved } from '@/lib/db'
import { notifyAfterRosterRemoval } from '@/lib/class-notice'
import { env } from '@/lib/env'
import { createRateLimiter, jsonError } from '@/lib/request'
import { rosterAddSchema, rosterRemovedSchema } from '@/lib/schema'

export const dynamic = 'force-dynamic'

/** 학급(토큰)당 — 한 반을 몇 번 오가도 넉넉하다. IP가 아닌 이유는 스캔본 올리기 라우트와 같다(학교 건물은 IP 하나). */
const rateLimited = createRateLimiter(200, 60 * 60 * 1000)

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const classCodeId = await verifyResultsToken(token, env('SESSION_SECRET'))
  if (!classCodeId) return jsonError('링크가 만료됐거나 올바르지 않아요.', 401)
  if (rateLimited(classCodeId)) return jsonError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)
  const body = await req.json().catch(() => null)
  if (body && typeof body === 'object' && 'add' in body) return addChild(classCodeId, body)
  const parsed = rosterRemovedSchema.safeParse(body)
  if (!parsed.success) return jsonError('입력값을 다시 확인해 주세요.', 400)
  try {
    const r = await setRosterRemoved(classCodeId, parsed.data.childNo, parsed.data.removed)
    if (r === 'missing') return jsonError('명단에 없는 번호예요.', 404)
    // 남은 한 명(결석생)을 빼서 학급이 끝났으면 관리자에게 검사 완료 메일(lib/class-notice). 응답 뒤에
    const origin = process.env.APP_URL?.trim() || new URL(req.url).origin
    if (parsed.data.removed) after(() => notifyAfterRosterRemoval(classCodeId, origin))
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[results/:token/roster] 명단 변경 실패', e)
    return jsonError('바꾸지 못했어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}

/** [학생 추가] — 검사 중 「명단에 추가」(app/api/sessions)와 같은 규칙: 명단에 있는 번호는 받지 않고, 명단에서 뺀 아이 자리는
 *  그 아이의 검사가 남아 있으면 막는다(새 아이의 기록이 전학 간 아이 기록과 한 번호로 섞인다). 검사가 없는 뺀 자리는 새 아이로 되살린다. */
async function addChild(classCodeId: string, body: unknown) {
  const parsed = rosterAddSchema.safeParse(body)
  if (!parsed.success) {
    const consent = parsed.error.issues.some(i => i.path[0] === 'consent')
    return jsonError(consent ? '법정대리인 동의를 받은 학생만 추가할 수 있어요.' : '입력값을 다시 확인해 주세요.', 400)
  }
  const child = parsed.data.add
  try {
    if ((await removedRosterState(classCodeId, child.childNo))?.hasTests)
      return jsonError(`${child.childNo}번은 명단에서 뺀 학생의 검사 기록이 남아 있어요. 다른 번호로 넣어 주세요.`, 409)
    if (await addRosterChild(classCodeId, child, new Date().toISOString()) === 'exists')
      return jsonError(`${child.childNo}번은 이미 명단에 있어요.`, 409)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[results/:token/roster] 학생 추가 실패', e)
    return jsonError('추가하지 못했어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}
