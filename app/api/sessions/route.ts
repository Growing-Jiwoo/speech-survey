// POST /api/sessions — 검사 세션 생성(학급 코드 + 아동 정보) + 세션 스코프 토큰 발급.
// 학급 정보(학교·학년·반·담임·연락처)는 클라이언트가 보낸 값을 받지 않는다 —
// 코드를 다시 조회해 서버가 복사한다(스펙 2026-08-13). 이후 녹음 업로드·제출은 토큰 동봉 필수.
//
// 두 가지 아동 식별 모드가 있다(Task 13, 2026-08-18):
// - 직접 입력(`d`에 name/gender/birthYmd) — 검사자가 화면에서 입력한 값을 그대로 쓴다.
//   신원은 여전히 클라이언트가 보낸 그대로다 — 「명단에 없는 학생」 폴백 경로라 없앨 수 없고,
//   여기서는 변조를 막지 않는다.
// 연타·재전송 방어: 바디의 `idemKey`(확인 모달을 열 때 화면이 만든 UUID)가 세션 행에
// unique로 저장돼, 같은 키가 두 번 오면 새 행을 만들지 않고 첫 세션을 돌려준다.
// 시간 창으로 막지 않는 이유는 migration 004 주석 — 이 앱은 재검사를 허용하고, 정상
// 재검사가 짧은 간격으로 일어난다(마이크 문제로 나갔다 다시 시작하는 경우).
//
// - 명단 모드(`fromRoster:true`) — 신청 때 등록한 명단에서 번호로 찾아 서버가 이름·성별·
//   생년월일을 복사한다. 클라이언트는 번호만 보낸다. **이 모드가 막는 것은 전사(transcription)
//   오류(오타)뿐이다** — 명단에 있는 아동을 고른다는 전제에서 이름을 잘못 옮겨 적는 실수를
//   구조적으로 없앤다는 뜻이지, 신원 위조 자체를 막는 보안 장치가 아니다(위조하려는 클라이언트는
//   그냥 fromRoster를 빼고 직접 입력 경로로 보내면 그만이다 — 서버 복사 보장은 클라이언트가
//   이 모드를 선택했을 때만 성립하는 opt-in 보장이다).
import { NextResponse } from 'next/server'
import { addRosterChild, createSession, findClassCode, hasRoster, listRoster, removedRosterState } from '@/lib/db'
import { createSessionToken } from '@/lib/auth'
import { env } from '@/lib/env'
import { clientIp, createRateLimiter, jsonError, PUBLIC_RATE_LIMIT, PUBLIC_RATE_WINDOW_MS } from '@/lib/request'
import { sessionCreateSchema } from '@/lib/schema'
import { PAST_YEAR_MSG, pastSchoolYear } from '@/lib/format'

export const runtime = 'nodejs'

// verify-code보다 빡빡한 상한 — 방어 대상이 스팸 세션 행 생성이라서다. 두 라우트가 왜
// 다른 상한을 쓰는지는 lib/request.ts의 VERIFY_CODE_RATE_LIMIT 주석 참고.
const rateLimited = createRateLimiter(PUBLIC_RATE_LIMIT, PUBLIC_RATE_WINDOW_MS)

export async function POST(req: Request) {
  if (rateLimited(clientIp(req)))
    return jsonError('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', 429)

  const body = await req.json().catch(() => null)
  const parsed = sessionCreateSchema.safeParse(body)
  if (!parsed.success)
    return jsonError('입력값을 다시 확인해 주세요.', 400)

  const d = parsed.data
  try {
    // 서명 키를 **세션 행을 만들기 전에** 읽는다 — 설정이 빠진 배포에서 행부터 만들고 토큰에서 실패하면, 누를 때마다
    // 이어갈 수 없는 「진행 중」 세션이 쌓여 명단에 잘못된 배지가 붙었다(2026-10-12 점검)
    const secret = env('SESSION_SECRET')
    const classCode = await findClassCode(d.code)
    // pending도 미존재와 같은 404 — verify-code(Task 12)와 같은 이유: 승인 전 코드가
    // 실재한다는 사실을 노출하지 않기 위해서다. 이 검사가 없으면 verify-code가 막은
    // pending 코드로도 세션 생성(직접 입력이든 명단이든)이 그대로 통과해 버린다.
    if (!classCode || classCode.status !== 'active') return jsonError('코드를 확인해 주세요.', 404)
    if (pastSchoolYear(classCode.school_year)) return jsonError(PAST_YEAR_MSG, 403)

    let sessionId: string
    if ('fromRoster' in d) {
      const roster = await listRoster(classCode.id)
      const child = roster.find(r => r.child_no === d.childNo)
      if (!child) return jsonError('명단에서 이 학생을 찾지 못했어요. 직접 입력으로 진행해 주세요.', 400)
      sessionId = await createSession({
        classCode, childNo: child.child_no,
        birthYmd: child.birth_ymd, gender: child.gender, childName: child.child_name,
        // 검사할 때는 동의를 받지 않는다(담당자 요청 2026-10-22) — 명단 아동은 신청 때 확인했다(lib/db consentedAt).
        // 검사 중 명단에 추가한 아이는 추가할 때 확인한 시각이다(migration 009)
        consentedAt: child.consented_at ?? classCode.applied_at,
        idemKey: d.idemKey,
      })
    } else {
      // 「명단에 추가」(사용자 확정 2026-11-05): 명단이 있는 학급에서만, 그 번호가 명단에 없을 때만 넣는다 — 이미 있는 번호는
      // 덮지 않는다(addRosterChild 'exists'). 추가되면 그 시각이 이 아이의 동의 확인이다. 세션보다 먼저 넣는 것은 세션을 만든 뒤
      // 추가가 실패하면 검사는 시작됐는데 다음에도 드롭다운에 없어서다 — 거꾸로 추가만 되고 세션이 실패하면 다시 누를 때 드롭다운에 있다.
      // 명단에서 뺀 번호(사용자 확정 2026-11-07 — 담당자 회신 아님): 결과는 (학급, 번호)로 묶인다(lib/results). 그 번호에 검사가
      // 남아 있으면 새 아이의 검사가 뺀 아이의 기록과 섞이므로 「명단에 추가」를 켜도 막는다(세션도 명단도 건드리지 않는다).
      // 검사가 없으면 「명단에 추가」로 그 자리를 되살릴 수 있지만, 켜지 않으면 뺀 번호라 결과지 표에 보이지 않는 검사가 되므로 막는다.
      // 시작 화면 확인 창이 verify-code `removedNo`로 미리 알리고 시작을 막는다 — 여기가 실제 관문이다
      const removed = await removedRosterState(classCode.id, d.childNo)
      if (removed?.hasTests)
        return jsonError(`${d.childNo}번은 명단에서 뺀 학생의 번호예요. 검사 기록이 섞이지 않게 다른 번호로 입력해 주세요.`, 409)
      if (removed && !d.addToRoster)
        return jsonError(`${d.childNo}번은 명단에서 뺀 학생의 번호예요. 다른 번호로 입력하거나 「명단에 추가」를 켜 주세요.`, 409)
      let consentedAt: string | null = null
      if (d.addToRoster && await hasRoster(classCode.id)) {
        const at = new Date().toISOString()
        const r = await addRosterChild(classCode.id, { childNo: d.childNo, name: d.name, gender: d.gender, birthYmd: d.birthYmd }, at)
        if (r === 'added') consentedAt = at
      }
      sessionId = await createSession({
        classCode, childNo: d.childNo,
        birthYmd: d.birthYmd, gender: d.gender, childName: d.name,
        // 명단 밖 아동은 신청 때 확인한 대상이 아니다 — 확인 기록 없음(관리자 결과지 「보호자 동의 기록 없음」). 방금 명단에 넣은 아이는 그 확인 시각
        consentedAt,
        idemKey: d.idemKey,
      })
    }
    const sessionToken = await createSessionToken(sessionId, secret)
    // grade는 어떤 검사지(양식)로 진행할지 정한다 — 코드가 정한 값을 서버가 내려준다.
    return NextResponse.json({ sessionId, sessionToken, grade: classCode.grade })
  } catch (e) {
    // 이 try 블록은 코드 조회(findClassCode)와 세션 생성(createSession) 둘 다 감싼다 —
    // 라벨을 하나로 좁히면 장애 시 원인을 오인한다(예: DB 연결 장애를 "세션 생성 실패"로 오독).
    console.error('[sessions] 코드 조회 또는 세션 생성 실패', e)
    return jsonError('문제가 생겼어요. 잠시 후 다시 시도해 주세요.', 502)
  }
}
