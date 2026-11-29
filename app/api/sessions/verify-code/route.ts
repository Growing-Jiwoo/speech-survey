// POST /api/sessions/verify-code — 학급 코드 조회(검사 시작 전 확인 모달 데이터).
// 공개 라우트 — 코드가 곧 접근 수단이므로 코드 열거를 막기 위해 레이트리밋을 둔다.
// 단, sessions 라우트보다 훨씬 높은 전용 상한을 쓴다 — 학교 건물 전체가 IP 하나(NAT)를
// 공유하고, 확인 모달 재시도(오타·[아니에요])마다 이 상한을 소비하며, 여러 PC 동시 검사가
// 전제이기 때문이다. 이유 전문은 lib/request.ts의 VERIFY_CODE_RATE_LIMIT 주석 참고.
// ⚠️ pending 코드는 미존재 코드와 **완전히 같은** 404를 돌려준다 — "코드는 있는데 승인 전"이라고
// 구분하면 그 자체로 코드가 실재한다는 사실이 열거 공격에 샌다. PR A/B가 만든 승인 관문이
// 여기서 뚫리지 않게 하는 것이 이 검사의 존재 이유다.
// 옛 방침 "검사한 번호 목록은 반환하지 않는다"(사용자 확정 2026-08-13 — 시작 화면은 아동
// 앞의 PC이고 학급 안에서 번호는 사실상 이름이라는 근거)는 명단 드롭다운 도입으로
// 뒤집혔다(사용자 확정 2026-08-18 — 명단 드롭다운이 스펙에 포함되며 뒤집기가 그로부터
// 필연적으로 따라 나온다) — childNo 없이 부르면 명단 전체(번호별 검사 상태 포함)를 돌려준다.
// 코드 소지가 이미 학급 접근을 의미하는 이상, 명단은 주면서 검사 여부만 감추는 것은
// 의미가 없다(근거는 lib/db.ts의 rosterWithTested docblock). childNo와 함께 부르는 옛
// 경로("명단에 없는 학생" 폴백)는 그대로 물어본 번호 하나의 상태(alreadyTested)만 답한다.
// 쓰기 기록지(스캔본 방식, 2026-09-30): 명단과 함께 **기록지 인쇄에 필요한 것**을 싣는다 — 반 표시(QR용,
// 학급 id의 해시라 비밀이 아니다)·쓰는 칸의 종류와 개수(문항은 싣지 않는다)·아이마다 쓰기 상태·스캔 대기 수.
// 코드 소지가 곧 학급 접근이라는 전제는 그대로다 — 명단 외에 새로 드러나는 개인정보는 없다.
import { NextResponse } from 'next/server'
import { childTestState, findClassCode, removedRosterState, rosterWithTested } from '@/lib/db'
import { formFor } from '@/lib/forms'
import { PAST_YEAR_MSG, pastSchoolYear, semesterOf } from '@/lib/format'
import { itemsFor } from '@/lib/items'
import { classSheetTag, type SheetLayout } from '@/lib/writing-sheet'
import { verifyCodeSchema } from '@/lib/schema'
import { clientIp, createRateLimiter, jsonError, VERIFY_CODE_RATE_LIMIT, VERIFY_CODE_RATE_WINDOW_MS } from '@/lib/request'

export const runtime = 'nodejs'

const rateLimited = createRateLimiter(VERIFY_CODE_RATE_LIMIT, VERIFY_CODE_RATE_WINDOW_MS)

export async function POST(req: Request) {
  if (rateLimited(clientIp(req)))
    return jsonError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)
  const body = await req.json().catch(() => null)
  const parsed = verifyCodeSchema.safeParse(body)
  if (!parsed.success) return jsonError('코드를 확인해 주세요.', 400)
  try {
    const row = await findClassCode(parsed.data.code)
    // pending도 "코드를 확인해 주세요." 404로 뭉뚱그린다 — 사유를 밝히면 미승인 코드가
    // 실재한다는 사실이 새어 나가 열거 공격에 쓰인다.
    if (!row || row.status !== 'active') return jsonError('코드를 확인해 주세요.', 404)
    if (pastSchoolYear(row.school_year)) return jsonError(PAST_YEAR_MSG, 403)
    const base = {
      schoolName: row.school_name, grade: row.grade, classNo: row.class_no,
      teacherName: row.teacher_name, teacherPhone: row.teacher_phone, teacherEmail: row.teacher_email,
      role: row.applicant_role,
    }
    if (parsed.data.childNo === undefined) {
      // 지금 시작하면 받을 양식 — 기록지 칸의 종류·개수와 쓰기 코드는 학기가 달라도 같은 학년이면 같다(ww01~10 / sw01~05)
      const f = itemsFor(formFor(row.grade, semesterOf(new Date().toISOString())))
      const writingCodes = new Set(f.writingItems.map(i => i.code))
      const [{ roster, scanPending }, tag] = await Promise.all([
        rosterWithTested(row.id, c => writingCodes.has(c)), classSheetTag(row.id),
      ])
      const layout: SheetLayout = { kind: f.writingSection === 'word_writing' ? 'word' : 'sentence', count: f.writingItems.length }
      return NextResponse.json({ ...base, roster, scanPending, sheet: { tag, layout } })
    }
    // removedNo — 그 번호가 명단에서 뺀 아이 자리면 { hasTests }(사용자 확정 2026-11-07, 담당자 회신 아님). 확인 창이 경고하고,
    // 검사가 남은 번호는 시작을 막고, 없는 번호는 「명단에 추가」를 켜야 시작할 수 있다 — 세션 생성(app/api/sessions)이 같은 규칙으로 막는다
    const [alreadyTested, removedNo] = await Promise.all([
      childTestState(row.id, parsed.data.childNo), removedRosterState(row.id, parsed.data.childNo),
    ])
    return NextResponse.json({ ...base, alreadyTested, removedNo })
  } catch (e) {
    console.error('[verify-code] 조회 실패', e)
    return jsonError('확인하지 못했어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}
