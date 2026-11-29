// POST /api/apply — 교사 신청 접수(공개). 반마다 pending 코드 + 명단을 만들고 관리자에게 알린다.
// 기초학습 담당은 한 신청서로 여러 반을 낸다(체크리스트 3.17·3.19 — 담당자 요청 2026-11-29) — 반마다 코드를 만들고 같은 묶음
// (`apply_batch`)으로 묶어 관리자가 한 번에 승인한다. 한 반이라도 실패하면 앞서 넣은 반을 지워 반쪽 신청이 남지 않게 한다.
// 응답에 코드를 넣지 않는다 — 승인 메일이 유일한 전달 경로여야 승인이 실제 관문이 된다(스펙).
import { after, NextResponse } from 'next/server'
import { deleteClassCode, insertApplication, type ClassCodeRow } from '@/lib/db'
import { generateClassCode } from '@/lib/class-code'
import { applyNoticeMail, sendMail } from '@/lib/mail'
import { applySchema } from '@/lib/schema'
import { APPLY_RATE_LIMIT, APPLY_RATE_WINDOW_MS, clientIp, createRateLimiter, jsonError } from '@/lib/request'

export const runtime = 'nodejs'

const rateLimited = createRateLimiter(APPLY_RATE_LIMIT, APPLY_RATE_WINDOW_MS)
const MAX_RETRY = 5   // admin/codes와 같은 관례 — 31^6 공간에서 연속 충돌은 사실상 장애

/** 관리자 알림 합치기 — 신청 한 건마다 메일을 보내면 공개 라우트가 곧 메일 발송기가 된다.
 *  Resend 무료 한도(일 100통)를 낯선 사람이 한 시간 안에 태울 수 있고, 그러면 같은 키를 쓰는
 *  **교사 승인 메일까지 함께 죽는다** — 이 라우트는 코드를 응답에 넣지 않으므로 교사에게는
 *  승인 메일이 유일한 전달 경로다. 관리자는 건당 알림이 필요하지 않고("대기 중 N건" 화면이
 *  실제 목록이다), 10분에 한 번이면 충분하다.
 *  ⚠️ 위 레이트리미터와 마찬가지로 인스턴스별(서버리스에서 전역 보장 아님) — best-effort. */
const NOTIFY_COALESCE_MS = 10 * 60_000
let lastNotifiedAt = 0

export async function POST(req: Request) {
  if (rateLimited(clientIp(req)))
    return jsonError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)

  const body = await req.json().catch(() => null)
  const parsed = applySchema.safeParse(body)
  if (!parsed.success) return jsonError('입력값을 다시 확인해 주세요.', 400)
  const d = parsed.data

  // 반이 둘 이상일 때만 묶음 id — 한 반 신청은 종전과 같이 null
  const batch = d.classes.length > 1 ? crypto.randomUUID() : null
  const made: ClassCodeRow[] = []
  try {
    for (const cls of d.classes) {
      let row: ClassCodeRow | null = null
      for (let i = 0; i < MAX_RETRY && !row; i++) {
        const r = await insertApplication({
          code: generateClassCode(),
          schoolRegion: d.region, schoolId: d.schoolId, schoolName: d.schoolName,
          grade: cls.grade, classNo: cls.classNo,
          teacherName: d.teacherName,
          teacherPhone: d.teacherPhone || null, teacherEmail: d.teacherEmail,
        }, cls.roster, { role: d.role, batch })
        if (r !== 'duplicate') row = r
      }
      if (!row) throw new Error('코드 unique 충돌 재시도 상한 도달')
      made.push(row)
    }
  } catch (e) {
    // 묶음의 일부만 들어가면 관리자가 반쪽 신청을 승인한다 — 앞서 넣은 반을 지운다(명단은 cascade로 함께 지워진다)
    for (const r of made) await deleteClassCode(r.id).catch(err => console.error(`[apply] 묶음 되돌리기 실패 — pending 코드 ${r.code} 수동 삭제 필요`, err))
    console.error('[apply] 접수 실패', e)
    return jsonError('접수하지 못했어요. 다시 시도해 주세요.', 502)
  }

  // 관리자 알림 — 실패해도 신청은 성공(관리자 화면의 대기 배지가 예비 채널)
  // 합치기 창 안이면 이번 신청은 조용히 접수만 되고 메일은 보내지 않는다 — 다음 창에 몰아 보내지도 않는다.
  // 관리자 목록 화면(/admin) 머리의 「승인 대기 신청 N건」 띠와 /admin/codes의 대기 목록이 알린다(2026-10-12 점검 X5).
  // 발송은 응답 **뒤**(after)로 미룬다 — 교사에게는 결과가 보이지 않는 메일인데, 기다리면 메일 서버가
  // 느릴 때 이미 접수된 신청이 시간 초과로 "실패"처럼 보이고, 다시 누르면 같은 학급이 두 번 접수된다.
  const adminTo = process.env.ADMIN_NOTIFY_EMAIL?.trim()
  const now = Date.now()
  if (adminTo && now - lastNotifiedAt >= NOTIFY_COALESCE_MS) {
    lastNotifiedAt = now
    // Host 헤더 기반 origin은 위조 가능 — APP_URL을 설정하면 그 값을 우선한다(아래 fallback은
    // Host 헤더를 신뢰한다는 뜻이다. .env.local.example 참고).
    const origin = process.env.APP_URL?.trim() || new URL(req.url).origin
    const first = d.classes[0]
    const mail = applyNoticeMail({
      schoolName: d.schoolName, grade: first.grade, classNo: first.classNo,
      teacherName: d.teacherName, childCount: d.classes.reduce((n, c) => n + c.roster.length, 0),
      classCount: d.classes.length, role: d.role,
      adminUrl: `${origin}/admin/codes`,
    })
    after(async () => {
      const sent = await sendMail({ ...mail, to: adminTo })
      if (!sent.ok) console.error('[apply] 관리자 알림 메일 실패', sent.error)
    })
  }
  return NextResponse.json({ ok: true }, { status: 201 })
}
