// components/admin/PendingApplications.tsx — 교사 신청(pending) 검토·승인 섹션.
// 발급 목록(active)보다 **위**에 둔다 — 관리자가 이 화면에 오는 이유는 대개 대기 건 처리다.
'use client'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { applySeqLabel } from '@/lib/child-code'
import { approvalNoticeText, gradeClassLabel, roleLabel, type ApprovalNotice, type WritingNotice } from '@/lib/format'
import { postJson } from '@/lib/http'
import { adminKeys, useRosterQuery, type ClassCodeItem } from '@/hooks/useAdminQueries'

// 버튼 모양은 그대로 두고 누르는 범위만 위아래로 넓힌다(투명한 ::after, 테두리 안쪽 기준 6px — 테두리 밖으로 4.5px). 높이 24~27px라
// 태블릿에서 맞히기 어려웠다 — 특히 [승인]은 누르면 바로 메일이 나간다(2026-10-21 태블릿 점검).
const HIT = "relative after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-['']"
const btnCls = `rounded-lg border-[1.5px] border-line bg-white px-2.5 py-1 text-xs font-bold text-ink-soft transition hover:border-blue disabled:opacity-40 ${HIT}`

/** 승인 결과 — 행이 active 목록으로 옮겨가 사라진 뒤에도 관리자가 결과와 복사 버튼을 볼 수
 *  있어야 하므로 이 섹션이 붙잡아 둔다(발급 폼의 `issued` 패널과 같은 이유). */
interface Approved {
  teacherName: string; schoolName: string; role: 'homeroom' | 'basic'
  /** 승인한 반과 코드 — 묶음(기초학습 담당)이면 여럿 */
  classes: ApprovalNotice['classes']
  /** 검사 주소 — 라우트가 실제로 쓴 origin(APP_URL 우선)을 그대로 받는다.
   *  `window.location.origin`으로 다시 만들면 서버의 fallback만 흉내내 메일과 갈릴 수 있다. */
  surveyUrl: string
  /** 받아쓰기 문항 — 승인 라우트가 메일에 넣은 값 그대로(이 화면은 양식을 import하지 않는다) */
  writings: WritingNotice[]
  already: boolean; mailed: boolean
}

/** 함께 신청한 반 수(같은 묶음의 대기 신청) — [승인] 한 번에 모두 승인된다 */
const batchSize = (c: ClassCodeItem, items: ClassCodeItem[]) =>
  c.apply_batch ? items.filter(o => o.apply_batch === c.apply_batch).length : 1

/** 같은 학교·학년·반의 다른 코드 — 신청 대기든 발급된 것이든. 같은 반에 코드가 둘이면 결과지·스캔본 올리기(반 표시가 코드마다
 *  다르다)가 둘로 나뉜다. 직접 발급 화면(CodeIssuer)이 같은 기준으로 묻는다 */
function sameClassCodes(c: ClassCodeItem, all: ClassCodeItem[]): ClassCodeItem[] {
  // 같은 학년도끼리만 — 작년 1학년 2반과 올해 1학년 2반은 다른 반이다(migration 012)
  return all.filter(o => o.id !== c.id && o.school_year === c.school_year
    && o.school_id === c.school_id && o.grade === c.grade && o.class_no === c.class_no)
}

export function PendingApplications({
  items, all = [], onDelete, locked = false,
}: {
  items: ClassCodeItem[]
  /** 발급된 코드까지 포함한 전체 목록 — 같은 학급의 다른 코드를 찾는다(위 `sameClassCodes`) */
  all?: ClassCodeItem[]
  /** 삭제(반려) 확인 모달은 발급 목록과 공유하므로 부모(CodeIssuer)가 소유한다 */
  onDelete: (c: ClassCodeItem) => void
  /** 목록 다시 받기가 실패해 이 목록이 낡았다 — 승인·삭제를 잠근다(그사이 다른 탭이 승인·삭제했을 수 있고, 로그인이 끝났으면
   *  어차피 실패한다. 2026-10-12 점검). 명단 보기는 그대로 둔다 */
  locked?: boolean
}) {
  const queryClient = useQueryClient()
  const [openId, setOpenId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [approved, setApproved] = useState<Approved | null>(null)
  const [copied, setCopied] = useState(false)
  /** 같은 학급의 다른 코드가 있는 신청을 한 번 눌렀다 — 다음 [승인]은 그대로 승인한다(직접 발급의 중복 확인과 같은 두 번 누르기).
   *  선생님이 메일을 기다리다 다시 신청하면 같은 반 신청이 둘이 되고, 둘 다 승인하면 반의 결과지가 둘로 나뉜다(2026-10-22 출시 전 점검).
   *  막지는 않는다 — 담임이 바뀌어 새로 받는 경우도 있다 */
  const [dupAck, setDupAck] = useState<string | null>(null)
  const roster = useRosterQuery(openId)

  async function approve(c: ClassCodeItem) {
    if (sameClassCodes(c, all).length > 0 && dupAck !== c.id) { setDupAck(c.id); return }
    setDupAck(null)
    setBusyId(c.id); setErr('')
    const r = await postJson<{ already: boolean; mailed: boolean; classes: ApprovalNotice['classes']; surveyUrl: string; writings: WritingNotice[] }>(
      `/api/admin/codes/${c.id}/approve`, undefined, '승인하지 못했어요. 다시 시도해 주세요.')
    setBusyId(null)
    if (!r.ok) { setErr(r.error); return }
    setApproved({
      teacherName: c.teacher_name, schoolName: c.school_name, role: c.applicant_role,
      classes: r.data.classes, surveyUrl: r.data.surveyUrl, writings: r.data.writings, already: r.data.already, mailed: r.data.mailed,
    })
    setCopied(false)
    setOpenId(null)
    await queryClient.invalidateQueries({ queryKey: adminKeys.codes })
  }

  function copyNotice(a: Approved) {
    // 비밀번호 링크는 싣지 않는다 — 복사 문구는 카톡·문자로 퍼진다(선생님은 로그인 화면에서 정한다, 체크리스트 3.20)
    const text = approvalNoticeText({
      teacherName: a.teacherName, schoolName: a.schoolName, classes: a.classes,
      surveyUrl: a.surveyUrl,   // 승인 응답이 준 값 — 메일에 찍힌 주소와 반드시 같아야 한다
      writings: a.writings,     // 문항도 승인 응답이 준 값(메일과 같다)
    })
    void navigator.clipboard.writeText(text).then(() => setCopied(true))
  }

  // 대기 건도 없고 방금 승인한 결과도 없으면 섹션 자체를 내지 않는다(빈 제목만 남지 않게).
  if (items.length === 0 && !approved) return null

  return (
    <div className="border-b border-line bg-amber/5 p-5">
      {items.length > 0 && (
        <p className="text-[15px] font-bold">
          대기 중 <span className="text-amber">{items.length}건</span>
          <span className="ml-2 text-[12px] font-medium text-ink-mute">
            선생님이 직접 신청한 학급이에요 · 승인하면 코드를 메일로 보내요
          </span>
        </p>
      )}

      {approved && (
        <ApprovedBanner a={approved} copied={copied} onCopy={() => copyNotice(approved)} />
      )}
      {err && <p role="alert" className="mt-3 text-sm text-rec-deep">{err}</p>}

      <ul className="mt-3 flex flex-col gap-2.5">
        {items.map(c => (
          <li key={c.id} className="rounded-xl border-[1.5px] border-line bg-white px-4 py-3">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
              {/* 한 줄에 학교·학년반·담임·인원·신청시각·이메일을 「·」로 이어 붙이던 것을 나눴다.
                  좁은 폭에서 줄바꿈이 「·」 아무 곳에서나 일어나 어느 값이 어디서 끝나는지
                  읽히지 않았고, 이메일이 길면 버튼을 밀어냈다. 승인 판단에 먼저 필요한 것은
                  학급과 **인원 수**이므로 그 둘을 제목 줄로 올리고, 나머지는 라벨을 붙인
                  칩으로 흘린다(사용자 보고 2026-08-21). */}
              {/* min-w-0이 아니라 최소 폭을 준다 — 0이면 좁은 화면에서 정보 블록이 끝없이
                  눌려 버튼과 한 줄에 남으려 하고, 제목이 글자 단위로 접힌다. 이 폭보다
                  좁아지면 버튼 묶음이 다음 줄로 내려간다(부모가 flex-wrap). */}
              <div className="min-w-[13rem] flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* 학년-반은 통째로 붙여 둔다 — `1-3`의 하이픈에서 줄바꿈이 일어나면
                      `1-` / `3`으로 갈려 학급을 잘못 읽는다. */}
                  <span className="break-keep text-sm font-bold">
                    {c.school_name} <span className="whitespace-nowrap">{gradeClassLabel(c.grade, c.class_no)}</span>
                  </span>
                  {/* 신청 순번 — 승인 뒤에도 그대로인 아동 코드 앞자리(lib/child-code, 형식은 담당자 확정 2026-11-06, 6자리 코드 대신 순번은 사용자 확정 2026-11-05) */}
                  <span className="flex-none text-[11px] tabular-nums text-ink-mute" title="신청 순번 — 아동 코드의 앞자리">{applySeqLabel(c.apply_seq)}</span>
                  <span className="flex-none rounded-full bg-amber/15 px-2 py-0.5 text-[11.5px] font-bold text-amber">
                    학생 {c.roster_count}명
                  </span>
                  {batchSize(c, items) > 1 && (
                    <span className="flex-none rounded-full bg-blue/10 px-2 py-0.5 text-[11.5px] font-bold text-blue">
                      {batchSize(c, items)}개 반 함께 신청
                    </span>
                  )}
                </p>
                <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-mute">
                  <div className="flex min-w-0 gap-1">
                    <dt className="flex-none">{roleLabel(c.applicant_role)}</dt>
                    <dd className="min-w-0 truncate font-medium text-ink-soft">{c.teacher_name}</dd>
                  </div>
                  {c.teacher_email && (
                    <div className="flex min-w-0 gap-1">
                      <dt className="flex-none">메일</dt>
                      {/* 이메일은 이 줄에서 가장 길어질 수 있는 값이다 — 넘치면 버튼을 밀지 않고
                          말줄임한다(전체 값은 title로 확인). */}
                      <dd className="min-w-0 truncate text-ink-soft" title={c.teacher_email}>{c.teacher_email}</dd>
                    </div>
                  )}
                  <div className="flex flex-none gap-1">
                    <dt>신청</dt>
                    <dd className="tabular-nums text-ink-soft">
                      {c.applied_at ? new Date(c.applied_at).toLocaleDateString('ko-KR') : '—'}
                    </dd>
                  </div>
                </dl>
                {sameClassCodes(c, all).length > 0 && (
                  <p role={dupAck === c.id ? 'alert' : undefined}
                    className={`mt-1.5 text-[12px] leading-relaxed ${dupAck === c.id ? 'font-bold text-rec-deep' : 'text-amber'}`}>
                    같은 학급의 코드가 이미 있어요(
                    {sameClassCodes(c, all).map(d => `${d.code} · ${d.status === 'pending' ? '신청 대기' : '발급됨'} · 담임 ${d.teacher_name}`).join(', ')}).
                    {' '}같은 반에 코드가 둘이면 결과지가 나뉘어요.
                    {dupAck === c.id && ' 다시 신청한 것이면 이 신청을 삭제해 주세요. 그래도 승인하려면 [승인]을 한 번 더 누르세요.'}
                  </p>
                )}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {/* 승인 요청은 메일 발송까지 끝난 뒤에 응답하므로 1~2초 머문다. 그 사이 같은 행의
                    다른 버튼이 살아 있으면 승인 중인 학급을 삭제(반려)하거나 명단을 여닫을 수 있었다
                    — 행 전체를 잠근다(사용자 보고 2026-08-19). 승인 버튼 자체는 첫 줄의
                    setBusyId로 이미 즉시 잠긴다. */}
                <button type="button" className={btnCls} disabled={busyId === c.id}
                  aria-expanded={openId === c.id} aria-controls={`roster-${c.id}`}
                  onClick={() => setOpenId(openId === c.id ? null : c.id)}>
                  {openId === c.id ? '명단 닫기' : '명단 보기'}
                </button>
                {/* 승인 하나가 진행 중이면 **모든 행의** 승인·삭제를 잠근다 — 연달아 누르면 앞 학급의 결과(메일 실패 등)가 뒤 결과에
                    덮여 사라지고, 앞 응답이 먼저 오면 아직 진행 중인 행의 [삭제]가 살아났다(2026-10-08 야간 점검). */}
                <button type="button" disabled={busyId !== null || locked}
                  onClick={() => void approve(c)}
                  className={`rounded-lg bg-blue px-3 py-1 text-xs font-bold text-white transition disabled:opacity-40 ${HIT}`}>
                  {/* 묶음은 한 번에 승인된다 — 몇 반이 함께 나가는지 버튼이 말한다(메일도 한 통) */}
                  {busyId === c.id ? '승인 중…' : batchSize(c, items) > 1 ? `${batchSize(c, items)}개 반 승인` : '승인'}
                </button>
                <button type="button" disabled={busyId !== null || locked} onClick={() => onDelete(c)}
                  className={`rounded-lg border-[1.5px] border-rec/40 bg-rec/5 px-2.5 py-1 text-xs font-bold text-rec-deep transition hover:border-rec disabled:opacity-40 ${HIT}`}>
                  삭제
                </button>
              </div>
            </div>

            {/* ⚠️ 아동 실명·생년월일 — 기본은 접힘이고, 관리자가 승인 판단을 위해 직접 열 때만 표시한다 */}
            {openId === c.id && (
              <div id={`roster-${c.id}`} className="mt-3 border-t border-line/60 pt-3">
                {roster.isLoading ? (
                  <p className="text-[13px] text-ink-mute">명단 불러오는 중…</p>
                ) : roster.isError ? (
                  <p className="text-[13px] text-rec-deep">명단을 불러오지 못했어요.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-[13px]">
                      <thead>
                        <tr className="text-left text-[11px] text-ink-mute">
                          {['번호', '이름', '성별', '생년월일'].map(h => (
                            <th key={h} scope="col" className="whitespace-nowrap px-2 py-1 font-medium">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(roster.data ?? []).map(r => (
                          <tr key={r.child_no} className="border-t border-line/50">
                            <td className="px-2 py-1 tabular-nums text-ink-soft">{r.child_no}</td>
                            <td className="px-2 py-1 font-medium">{r.child_name}</td>
                            <td className="px-2 py-1 text-ink-soft">{r.gender}</td>
                            <td className="px-2 py-1 tabular-nums text-ink-soft">{r.birth_ymd}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * 승인 결과 안내. 문구는 `(already, mailed)` 조합이 그대로 결정한다:
 *  - (false, true)  정상 승인 — 메일이 나갔다
 *  - (false, false) 승인은 됐고 **메일 발송은 실패** — 복사 경로가 유일한 전달 수단
 *  - (true, false)  이미 승인된 학급 — 라우트는 **이전 호출에서 메일이 나갔는지 알 수 없다**
 *    (`mail_sent_at` 같은 기록을 두지 않았다). 그래서 "보냈다"도 "못 보냈다"도 주장하지 않고
 *    발송 여부 미상이라고만 말한다 — 관리자가 보냈다고 믿으면 교사는 코드를 못 받는다.
 *  - (true, true)   승인하지 않은 호출이 메일을 보낼 수는 없으므로 발생하지 않는다(분기하지 않음).
 * 메일이 확실히 나간 경우가 아니면 [안내 문구 복사]를 항상 내어 예비 경로를 남긴다.
 *
 * 승인 직후 목록이 갱신되면 방금 누른 [승인] 버튼이 딸려 사라져 포커스가 body로 떨어진다 —
 * 그래서 이 배너로 포커스를 옮긴다(`role="status"`는 화면을 보지 않는 사용자에게 읽어 주고,
 * 포커스 이동은 그 다음 Tab이 사라진 버튼 자리가 아니라 여기서 이어지게 한다).
 * 승인 1건마다 `a` 객체가 새로 만들어지므로 같은 학급을 다시 승인해도 다시 발화한다.
 */
function ApprovedBanner({ a, copied, onCopy }: { a: Approved; copied: boolean; onCopy: () => void }) {
  const sure = !a.already && a.mailed
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [a])
  return (
    <div ref={ref} role="status" tabIndex={-1}
      className={`mt-3 flex flex-wrap items-center gap-3 rounded-xl border-[1.5px] px-4 py-3 outline-none ${
      sure ? 'border-blue/40 bg-blue/5' : 'border-amber/50 bg-amber/10'}`}>
      <div>
        <p className="text-sm font-bold">
          {sure ? `승인 완료 · 선생님께 코드 메일을 보냈어요${a.classes.length > 1 ? `(${a.classes.length}개 반)` : ''}`
            : a.already ? '이미 승인된 학급이에요 · 메일을 보냈는지는 알 수 없어요'
              : '승인은 됐지만 메일을 보내지 못했어요'}
        </p>
        {/* 학년-반까지 — 학교 이름만으로는 어느 반을 승인했는지 알 수 없었다(2026-10-12 점검) */}
        <p className="mt-0.5 text-[12px] text-ink-mute">
          {a.schoolName} {roleLabel(a.role)} {a.teacherName} · 학급 코드{' '}
          {a.classes.map((c, i) => (
            <span key={c.code} className="whitespace-nowrap">{i > 0 && ', '}{gradeClassLabel(c.grade, c.classNo)}{' '}
              <b className="font-read tracking-widest text-blue">{c.code}</b></span>
          ))}
          {!sure && ' — 아래 버튼으로 안내 문구를 복사해 직접 전달해 주세요.'}
        </p>
      </div>
      {!sure && (
        <button type="button" onClick={onCopy}
          className="ml-auto rounded-lg bg-blue px-3 py-1.5 text-xs font-bold text-white transition">
          {copied ? '복사됨!' : '안내 문구 복사'}
        </button>
      )}
    </div>
  )
}
