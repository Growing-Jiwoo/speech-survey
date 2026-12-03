// POST /api/teacher/link — 「처음 오셨거나 비밀번호를 잊으셨나요?」(체크리스트 3.6·3.9). 학급에 등록된 이메일이면 [비밀번호 정하기]
// 링크를 보낸다 — 비밀번호가 없으면 처음 정하기(7일), 있으면 찾기(30분). 이미 승인된 학급의 선생님도 이 길로 들어온다(일괄 발송 안 함).
// **응답은 등록 여부와 상관없이 같다** — 이 화면으로 어떤 이메일이 등록됐는지 알아낼 수 없게. 같은 이메일로 1분 안에 다시 누르면
// 보내지 않는다(간격은 DB의 마지막 발급 시각 — 서버리스라 인스턴스 메모리는 믿지 않는다).
import { NextResponse } from 'next/server'
import { ensureTeacherAccount, latestTeacherLinkAt, teacherClasses } from '@/lib/db'
import { clientIp, createRateLimiter, jsonError } from '@/lib/request'
import { teacherLinkRequestSchema } from '@/lib/schema'
import { appOrigin, LINK_RESEND_MS, NO_STORE, sendTeacherLink } from '@/lib/teacher'

export const runtime = 'nodejs'

/** IP당 — 학교 건물이나 교사 연수장은 IP 하나를 수십 명이 함께 쓴다(연수 중 한꺼번에 누른다). 같은 이메일로의 재발송은 DB가
 *  1분에 한 번으로 막으므로, 이 상한은 낯선 사람이 이메일을 대량으로 넣어 보는 것만 늦추면 된다 */
const rateLimited = createRateLimiter(200, 15 * 60_000)

export async function POST(req: Request) {
  if (rateLimited(clientIp(req))) return jsonError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)
  const parsed = teacherLinkRequestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonError('이메일 형식으로 입력해 주세요.', 400)
  const { email } = parsed.data
  try {
    if ((await teacherClasses(email)).length > 0) {
      const last = await latestTeacherLinkAt(email)
      if (!last || Date.now() - Date.parse(last) >= LINK_RESEND_MS) {
        const acc = await ensureTeacherAccount(email)
        const sent = await sendTeacherLink(email, acc.password_hash ? 'reset' : 'setup', appOrigin(req))
        if (!sent.ok) console.error('[teacher/link] 메일 발송 실패', sent.error)
      }
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (e) {
    console.error('[teacher/link] 실패', e)
    return jsonError('잠시 후 다시 시도해 주세요.', 502)
  }
}
