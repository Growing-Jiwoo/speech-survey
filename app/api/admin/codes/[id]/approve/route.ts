// POST /api/admin/codes/[id]/approve — 신청 승인 + 교사에게 코드 안내 메일. 인증은 proxy.
//
// 멱등: 이미 active면(already:true) 메일을 다시 시도하지 않는다. `already:true`는 "행이
// active"라는 사실만 보장하고 "메일이 나갔다"는 사실은 보장하지 않는다(관리자 발급 코드는
// 애초에 active로 태어나고, 메일 발송 실패 후 재시도해도 이후 매번 already:true다) — 그래서
// 이 값으로 "메일을 보냈는가"를 되짚어 판단하지 않는다. 대신 `mailed`를 이 호출이 실제로
// 보냈는지로 정직하게 채우고, already:true에는 재발송을 시도하지 않는다: 재발송은 무료
// 한도(Resend)를 다시 태우고 이미 코드를 받은 교사에게 같은 메일을 또 보낼 수 있어 득보다
// 실이 크다. 대신 화면의 [안내 문구 복사] 버튼이 "메일이 안 갔을 수 있다"는 두 경로(관리자
// 코드·메일 실패 후 재시도) 모두의 예비 경로다 — mail_sent_at 컬럼을 두지 않고 이 버튼으로
// 해결하는 쪽을 택했다(DB 마이그레이션 없이 항상 쓸 수 있는 수동 경로가 더 단순하다).
//
// 메일 실패에도 승인은 유지한다(status 갱신을 롤백하지 않는다) — 응답에는 항상 `code`와
// `surveyUrl`을 실어 관리자가 [안내 문구 복사]로 직접 전달할 수 있게 한다(이 응답의 청자는
// 인증된 관리자이지, /api/apply가 코드를 감추는 낯선 신청자가 아니다).
//
// `surveyUrl`을 내려주는 이유: 화면이 `window.location.origin`으로 같은 값을 만들면 그건 서버의
// **fallback**을 흉내낸 것이지 서버가 실제로 쓴 값(APP_URL 우선)이 아니다. 프리뷰·대체 호스트
// 배포에서 둘이 갈라지면 **메일이 실패했을 때** 교사가 받는 주소만 틀리게 되는데, 그건 그 학급이
// 검사를 시작할 수 없다는 뜻이다. 그래서 origin의 단일 소스를 이 응답으로 못박는다.
// 묶음(기초학습 담당이 한 신청서로 낸 여러 반, migration 013)은 한 번에 승인하고 메일 한 통에 반별 코드를 싣는다(체크리스트 3.19·3.20).
// 아직 비밀번호를 정하지 않은 선생님에게는 메일에 [비밀번호 정하기] 링크(7일)를 넣는다(3.21) — 이미 정한 선생님은 같은 비밀번호로
// 들어오면 새 반이 함께 보인다. 링크는 메일에만 있고 응답(관리자 [안내 문구 복사])에는 싣지 않는다 — 복사 문구는 카톡·문자로 퍼진다.
import { NextResponse } from 'next/server'
import { approveApplication, ensureTeacherAccount } from '@/lib/db'
import { semesterOf, type WritingNotice } from '@/lib/format'
import { formFor, writingPrompts } from '@/lib/forms'
import { approvedMail, sendMail } from '@/lib/mail'
import { jsonError, UUID_RE } from '@/lib/request'
import { createTeacherLink } from '@/lib/teacher'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return jsonError('코드 정보가 올바르지 않아요.', 400)

  try {
    const result = await approveApplication(id)
    if (!result) return jsonError('존재하지 않는 코드예요.', 404)
    const { rows, already } = result
    const row = rows[0]

    // 메일을 보내지 않는 경로(already·이메일 없음)에서도 응답에 실어야 하므로 밖에서 정한다.
    const origin = process.env.APP_URL?.trim() || new URL(req.url).origin
    // 받아쓰기 문항 — 승인한 날의 학기 양식(새 세션이 고르는 규칙과 같다, lib/forms formFor). 메일과 [안내 문구 복사]가 같은 값을
    // 쓰도록 응답에도 싣는다(화면 코드는 양식을 import하지 않는다 — 실제 문항이 공개 번들에 실린다). 반이 여럿이면 쓰기 과제(낱말·문장)마다 하나
    const semester = semesterOf(new Date().toISOString())
    const byKind = new Map<string, WritingNotice>()
    for (const r of rows) {
      const form = formFor(r.grade, semester)
      if (!byKind.has(form.writing.kind)) byKind.set(form.writing.kind, { semester, kind: form.writing.kind, items: writingPrompts(form) })
    }
    const writings = [...byKind.values()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'word' ? -1 : 1))
    const classes = rows.map(r => ({ grade: r.grade, classNo: r.class_no, code: r.code }))

    let mailed = false
    if (!already && row.teacher_email) {
      // 비밀번호를 아직 정하지 않았으면 [비밀번호 정하기] 링크 — 계정 행은 여기서 처음 생긴다. 실패해도 코드 메일은 보낸다
      // (선생님은 로그인 화면의 「처음 오셨거나 비밀번호를 잊으셨나요?」로 받을 수 있다)
      let passwordUrl: string | undefined
      try {
        const acc = await ensureTeacherAccount(row.teacher_email)
        if (!acc.password_hash) passwordUrl = await createTeacherLink(acc.email, 'setup', origin)
      } catch (e) { console.error('[admin/codes/:id/approve] 비밀번호 링크 만들기 실패', e) }
      const mail = approvedMail({
        teacherName: row.teacher_name, schoolName: row.school_name,
        classes, surveyUrl: origin, writings, passwordUrl,
      })
      const sent = await sendMail({ ...mail, to: row.teacher_email })
      if (sent.ok) mailed = true
      else console.error('[admin/codes/:id/approve] 승인 메일 발송 실패', sent.error)
    }

    return NextResponse.json({ ok: true, already, mailed, code: row.code, classes, surveyUrl: origin, writings })
  } catch (e) {
    console.error('[admin/codes/:id/approve] 승인 실패', e)
    return jsonError('승인하지 못했어요.', 502)
  }
}
