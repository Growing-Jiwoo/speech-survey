// lib/class-notice.ts — 학급 완료 알림(서버 전용). 담당자 질문(2026-12-15) 두 가지에 대한 답이다:
//   tested — 학급 명단 전원이 검사를 제출하고 **쓰기 스캔본까지 모두 올라오면** 관리자(ADMIN_NOTIFY_EMAIL)에게 ④ classTestedMail
//            (담당자 확정 2026-12-28 「쓰기 스캔본까지 모두 업로드 되어야 검사 완료 메일이 오도록」 — 그전에는 제출만 봤다)
//   scored — 학급 명단 전원의 채점(읽기, 쓰기 세 과제)이 끝나면 그 학급 선생님에게 ⑤ scoredNoticeMail
// 기준은 학급이다(담당자 회신 2026-12-15 「기초학력 담당 교사는 여러 반이니 학급이 완료되는 기준」). 자동 발송과 받는 사람은
// 사용자 확정(2026-12-15). 학기마다 한 번만 보낸다(migration 014 — 조건부 update로 먼저 잡은 요청만 보낸다).
// 명단 없이 발급된 학급은 끝을 알 수 없어 보내지 않는다. 명단에서 뺀 학생은 세지 않는다. 학기는 알림을 부른 검사의 학기다
// (2월에 검사하고 3월에 채점해도 그 학기로 본다). 응답 뒤(after)에 부른다 — 실패는 로그만. tested는 제출, 스캔본 올리기,
// 명단 빼기(남은 한 명이 결석생이면 빼는 순간 학급이 끝난다) 라우트가, scored는 채점 저장 라우트가 부른다.
import { claimClassNotice, classResults, findClassCodeById, listRosterAll, releaseClassNotice, sessionClassOf } from './db'
import { termKeyOf } from './format'
import { classTestedMail, scoredNoticeMail, sendMail } from './mail'
import { buildChildren, childVerdict, representativeSession, type ResultsChild } from './results'

export type ClassNoticeKind = 'tested' | 'scored'

/** 학급이 끝났는지 — 명단 아이(`inRoster`)만 본다. tested: 모두 이 학기에 제출한 검사가 있고
 *  대표 검사가 스캔 대기(`wait`)가 아니다 — 화면 방식(`screen`)은 올릴 것이 없으니 제출만으로 끝이다. scored: 모두 대표 검사(가장 최근
 *  제출)의 세 과제 채점이 끝나 판정이 있다(교사 결과지와 같은 판정 — 재검사를 제출하고 채점 전이면 아직이다). */
export function classDone(children: ResultsChild[], kind: ClassNoticeKind): boolean {
  const roster = children.filter(c => c.inRoster)
  if (roster.length === 0) return false
  return kind === 'tested'
    ? roster.every(c => { const s = representativeSession(c); return !!s?.submittedAt && s.scanState !== 'wait' })
    : roster.every(c => childVerdict(c) !== null)
}

/** 검사 하나가 제출되거나 스캔본이 올라오거나 채점이 저장된 뒤 부른다. 그 검사의 학급이 막 끝났으면 메일 한 통. 던지지 않는다. */
export async function notifyIfClassDone(sessionId: string, kind: ClassNoticeKind, origin: string): Promise<void> {
  try {
    if (kind === 'tested' && !adminAddress()) return
    const s = await sessionClassOf(sessionId)
    if (s) await notifyClass(s.class_code_id, kind, origin, termKeyOf(s.started_at))
  } catch (e) {
    console.error(`[class-notice] ${kind} 알림 실패 session=${sessionId}`, e)
  }
}

/** 명단에서 학생을 뺀 뒤 부른다 — 결석생 하나만 남았던 학급은 빼는 순간 끝나고, 그 뒤로는 제출도 올리기도 없다(사용자 확정
 *  2026-12-28, 담당자 회신 아님). 알림을 부른 검사가 없으니 학기는 남은 학생의 가장 최근 검사의 학기로 본다. 던지지 않는다. */
export async function notifyAfterRosterRemoval(classCodeId: string, origin: string): Promise<void> {
  try {
    if (adminAddress()) await notifyClass(classCodeId, 'tested', origin, null)
  } catch (e) {
    console.error(`[class-notice] tested 알림 실패 class=${classCodeId}`, e)
  }
}

const adminAddress = () => process.env.ADMIN_NOTIFY_EMAIL?.trim()

/** @param termKey 볼 학기. null이면 명단에 남은 학생의 가장 최근 검사의 학기 */
async function notifyClass(classCodeId: string, kind: ClassNoticeKind, origin: string, termKey: string | null): Promise<void> {
  const [cls, rosterAll, allRows] = await Promise.all([
    findClassCodeById(classCodeId), listRosterAll(classCodeId), classResults(classCodeId),
  ])
  if (!cls) return
  const to = kind === 'tested' ? adminAddress() : cls.teacher_email
  if (!to) return
  const removed = new Set(rosterAll.filter(r => r.removed).map(r => r.child_no))
  const roster = rosterAll.filter(r => !r.removed).map(r => ({ child_no: r.child_no, child_name: r.child_name, gender: r.gender }))
  const kept = allRows.filter(r => !removed.has(r.child_no))
  const latest = kept.reduce((a, r) => (r.started_at > a ? r.started_at : a), '')
  if (!termKey && !latest) return
  const term = termKey ?? termKeyOf(latest)
  const rows = kept.filter(r => termKeyOf(r.started_at) === term)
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
}
