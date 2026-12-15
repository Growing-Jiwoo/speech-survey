// lib/class-notice.ts — 학급 완료 알림(서버 전용). 담당자 질문(2026-12-15) 두 가지에 대한 답이다:
//   tested — 학급 명단 전원이 검사를 제출하면 관리자(ADMIN_NOTIFY_EMAIL)에게 ④ classTestedMail
//   scored — 학급 명단 전원의 채점(읽기, 쓰기 세 과제)이 끝나면 그 학급 선생님에게 ⑤ scoredNoticeMail
// 기준은 학급이다(담당자 회신 2026-12-15 「기초학력 담당 교사는 여러 반이니 학급이 완료되는 기준」). 자동 발송과 받는 사람은
// 사용자 확정(2026-12-15). 학기마다 한 번만 보낸다(migration 014 — 조건부 update로 먼저 잡은 요청만 보낸다).
// 명단 없이 발급된 학급은 끝을 알 수 없어 보내지 않는다. 명단에서 뺀 학생은 세지 않는다. 학기는 알림을 부른 검사의 학기다
// (2월에 검사하고 3월에 채점해도 그 학기로 본다). 제출 라우트와 채점 저장 라우트가 응답 뒤(after)에 부른다 — 실패는 로그만.
import { claimClassNotice, classResults, findClassCodeById, listRosterAll, releaseClassNotice, sessionClassOf } from './db'
import { termKeyOf } from './format'
import { classTestedMail, scoredNoticeMail, sendMail } from './mail'
import { buildChildren, childVerdict, type ResultsChild } from './results'

export type ClassNoticeKind = 'tested' | 'scored'

/** 학급이 끝났는지 — 명단 아이(`inRoster`)만 본다. tested: 모두 이 학기에 제출한 검사가 있다. scored: 모두 대표 검사(가장 최근
 *  제출)의 세 과제 채점이 끝나 판정이 있다(교사 결과지와 같은 판정 — 재검사를 제출하고 채점 전이면 아직이다). */
export function classDone(children: ResultsChild[], kind: ClassNoticeKind): boolean {
  const roster = children.filter(c => c.inRoster)
  if (roster.length === 0) return false
  return kind === 'tested'
    ? roster.every(c => c.sessions.some(s => s.submittedAt))
    : roster.every(c => childVerdict(c) !== null)
}

/** 검사 하나가 제출되거나 채점이 저장된 뒤 부른다. 그 검사의 학급이 막 끝났으면 메일 한 통. 던지지 않는다. */
export async function notifyIfClassDone(sessionId: string, kind: ClassNoticeKind, origin: string): Promise<void> {
  try {
    const adminTo = process.env.ADMIN_NOTIFY_EMAIL?.trim()
    if (kind === 'tested' && !adminTo) return
    const s = await sessionClassOf(sessionId)
    if (!s) return
    const term = termKeyOf(s.started_at)
    const [cls, rosterAll, allRows] = await Promise.all([
      findClassCodeById(s.class_code_id), listRosterAll(s.class_code_id), classResults(s.class_code_id),
    ])
    if (!cls) return
    const to = kind === 'tested' ? adminTo! : cls.teacher_email
    if (!to) return
    const removed = new Set(rosterAll.filter(r => r.removed).map(r => r.child_no))
    const roster = rosterAll.filter(r => !r.removed).map(r => ({ child_no: r.child_no, child_name: r.child_name, gender: r.gender }))
    const rows = allRows.filter(r => !removed.has(r.child_no) && termKeyOf(r.started_at) === term)
    if (!classDone(buildChildren(roster, rows), kind)) return
    if (!(await claimClassNotice(cls.id, kind, term))) return

    const mail = kind === 'tested'
      ? classTestedMail({
        schoolName: cls.school_name, grade: cls.grade, classNo: cls.class_no, teacherName: cls.teacher_name, role: cls.applicant_role,
        childCount: roster.length, adminUrl: `${origin}/admin`,
      })
      : scoredNoticeMail({ schoolName: cls.school_name, grade: cls.grade, classNo: cls.class_no, teacherUrl: `${origin}/teacher` })
    const sent = await sendMail({ ...mail, to })
    if (!sent.ok) {
      console.error(`[class-notice] ${kind} 메일 실패 class=${cls.id}`, sent.error)
      await releaseClassNotice(cls.id, kind, term)
      return
    }
    console.info(`[class-notice] ${kind} 메일 보냄 class=${cls.id} term=${term}`)
  } catch (e) {
    console.error(`[class-notice] ${kind} 알림 실패 session=${sessionId}`, e)
  }
}
