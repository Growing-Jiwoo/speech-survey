// components/results/ResultsView.tsx — 교사 결과 페이지(클라이언트).
// GET /api/results/<token>을 읽어 요약·아이별 행·다운로드 버튼을 그린다. 데이터는 토큰이 아니라
// 매 요청 DB에서 오므로 새로고침이 곧 최신 상태다.
// 판정 표기는 관리자 화면과 같은 양호·주의·위험(종전 Pass/Fail — 사용자 확정 2026-09-22 「관리자와 같게」). 받을 수 있는 검사(status scored)만 체크·다운로드.
// 쓰기 스캔본(사용자 확정 2026-09-30): 올리기 입구(ScanUpload)와 「스캔 대기 → 채점 중 → 채점 완료」 상태,
// 받을 때 「쓰기 채점 전」 경고를 이 화면이 맡는다.
// 아이 행(접힌 행)은 **대표 검사**(가장 최근에 제출된 검사 — lib/results-view representativeSession)를 그린다.
// 판정·정렬·요약도 같은 검사를 본다(2026-10-12 점검).
// 학기(사용자 확정 2026-11-05 — 담당자 회신 아님): 표·요약·받기는 **고른 학기 안에서** 돈다. 학급 코드는 만료가
// 없어 같은 반이 1학기 코드로 2학기에도 검사한다. 처음에는 지금 학기(검사가 없으면 검사가 있는 최근 학기 — lib/results-view
// defaultTerm)를 보이고, 학기가 둘 이상일 때만 고르는 단추를 둔다. 스캔본은 학기와 무관하게 그 아이의 **가장 최근 제출 검사**에
// 붙는다(사용자 확정 2026-11-07 — 8월 말 검사의 기록지를 9월에 올릴 수 있어야 한다, lib/results-view scanTargetsAcross) —
// 그래서 올리기 카드는 어느 학기를 보든 있고, 기록지가 다음 학기 검사로 가는 앞 학기 검사는 「다음 학기 검사로 대체」다.
// 명단에서 빼기(사용자 확정 2026-11-05 — 담당자 회신 아님): 명단에 있는 아이(`inRoster`) 이름 아래 [명단에서 빼기], 뺀 아이는
// 어느 학기의 표에도 없고 표 아래 「명단에서 뺀 학생」(학기와 무관하게 같은 목록)에서 되살린다.
'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge } from '@/components/Badge'
import { Blip } from '@/components/Blip'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { LoadingOverlay } from '@/components/LoadingOverlay'
import { Spinner } from '@/components/Spinner'
// 폴더만 admin일 뿐 범용 컴포넌트다(관리자 전용 데이터를 알지 않는다).
import { useFileDropGuard } from '@/hooks/useFileDropGuard'
import { gradeClassLabel, roleLabel, TEACHER_EXPIRED } from '@/lib/format'
import { dispositionFilename, saveBlobAs } from '@/lib/download'
import { requestJson } from '@/lib/http'
import {
  awaitsScanWriting, defaultTerm, latestScored, latestSession, representativeSession, scanTargetIdsAcross, scanTargetSession,
  scanTargetsAcross, sessionLabel, termSessionLabel,
  summarize, summaryVerdict, type RemovedChild, type ResultsChild, type ResultsSession, type ResultsTerm, type SessionLabel,
} from '@/lib/results-view'
import { FLUENCY_UNIT, VERDICT_LABEL, fluencyLabel, type CountTaskKey, type TaskKey, type Verdict } from '@/lib/scoring'
import { VerdictBadge } from '@/components/VerdictBadge'
import { AddStudentDialog } from './AddStudentDialog'
import { isEligible } from '@/lib/scan-mapping'
import { ScanUpload, type ScanOpener } from './ScanUpload'
import { TeacherSteps } from './TeacherSteps'

interface Payload {
  /** role: 신청한 선생님의 역할(migration 013) — 「담임」/「기초학습 담당」 표기. 배포 직후 옛 응답에는 없다 */
  cls: { schoolName: string; grade: number; classNo: number; teacherName: string; role?: 'homeroom' | 'basic' }
  /** 개수형 과제의 만점. 문장 읽기는 비율(어절/10초)이라 만점이 없다 */
  taskMax: Record<CountTaskKey, number>
  /** 검사가 있는 학기와 지금 학기, 최근 학기 먼저(lib/results termGroups). 명단에서 뺀 아이는 어느 학기에도 없다 */
  terms: ResultsTerm[]
  /** 명단에서 뺀 아이 — 표 아래 「명단에서 뺀 학생」 칸(lib/results splitRemoved). 학기와 무관하게 한 번. 배포 직후 옛 응답에는 없다 */
  removed?: RemovedChild[]
  /** 쓰기 기록지 QR의 반 표시 — 올린 스캔본이 이 반 것인지 가린다(lib/writing-sheet) */
  sheetTag: string
}

const TASKS: { key: TaskKey; label: string }[] = [
  { key: 'wordReading', label: '낱말 해독' },
  // 칸에는 숫자만 찍으므로(「21.20」) 단위는 머리글이 말한다.
  { key: 'sentenceReading', label: `문장 읽기(${FLUENCY_UNIT})` },
  { key: 'writing', label: '쓰기' },
]

const STATUS_BADGE: Record<SessionLabel, { tone: 'blue' | 'amber' | 'rec' | 'mute'; label: string }> = {
  scored: { tone: 'blue', label: '채점 완료' },
  scoring: { tone: 'amber', label: '채점 중' },
  // 선생님이 할 일(스캔본 올리기)이 남은 상태 — 시안의 색(주황 계열)을 채점 중과 같이 쓰고 글자로 가른다
  scanWait: { tone: 'amber', label: '스캔 대기' },
  // 더 최근에 제출된 재검사가 있어 이 검사에는 스캔본을 올릴 수 없다(lib/results-view sessionLabel)
  replaced: { tone: 'mute', label: '재검사로 대체' },
  // 기록지는 다음 학기에 제출된 검사로 간다 — 이 검사에는 올릴 수 없다(lib/results-view termSessionLabel, 2026-11-07)
  laterTerm: { tone: 'mute', label: '다음 학기 검사로 대체' },
  unsubmitted: { tone: 'rec', label: '미제출' },
}

const kstDate = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })

/** 최종 판정 배지 — 관리자 결과지와 같은 색(VerdictBadge). 세 과제가 다 채점돼야 값이 온다. */
function VerdictPill({ v }: { v: Verdict | null }) {
  // 대시를 알약 글자 시작점에 맞춘다 — 판정 칸의 값들이 한 줄로 서게(사용자 지적 2026-11-27)
  if (!v) return <span className="pl-2.5 text-ink-mute">-</span>
  return <VerdictBadge v={v} size="sm" />
}

/** 과제 점수의 글자 색 — 주의는 주황, 위험은 빨강(배지와 같은 차례). 양호는 기본색. */
const SCORE_INK: Record<Verdict, string | null> = { good: null, caution: 'text-amber', risk: 'text-rec-deep' }

/**
 * 점수 한 칸. **채점되지 않은 과제는 숫자를 찍지 않는다.**
 *
 * A안(사용자 확정 2026-09-22 「관리자와 동일」 — 담당자 회신이 아니라 개발 판단이다):
 * (화면 방식) 쓰기는 검사 중 검사자가 넣는 값이라 관리자가 나중에 채울 수 없어, 쓰기가 비어도 scored로 보고
 * 결과지를 내보낸다(스캔본 방식도 받기 기준은 같다 — 담당자가 채우기 전에 받으면 경고한다). 그 대가로 `scores.writing`에 0이 들어오는데 **그 0은 「0점을 받았다」가 아니라
 * 「아직 채점 전」이다.** 그대로 `0/10`으로 찍으면 치르지도 않은 과제에서 낙제한 아동으로 읽힌다 —
 * 임상적 오독이므로 관리자 결과지(components/admin/ResultSheet.tsx)와 같이 「채점 전」으로 그린다.
 * (표 아래 범례는 2026-10-22에 뺐다 — 담당자 요청: 범례에 기준 점수가 보였다. 「채점 전」은 글자로 뜻이 드러난다.)
 */
/**
 * 체크박스. `indeterminate`는 HTML 속성이 아니라 **DOM 프로퍼티**라 JSX로 못 준다 — ref로 세운다.
 * 아이 행(상위)이 「일부 차수만 골랐다」를 막대 모양으로 보여 주는 데 쓴다.
 */
function Check({ checked, indeterminate = false, disabled, label, onChange }: {
  checked: boolean; indeterminate?: boolean; disabled?: boolean; label: string
  onChange: (on: boolean) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate }, [indeterminate])
  // 상자 둘레까지 눌리게 label로 감싼다 — 16px 상자만 눌려 태블릿·휴대폰에서 손가락으로 맞히기 어려웠다(2026-10-21 태블릿 점검).
  // 음수 여백으로 표 줄 높이는 그대로 둔다.
  return (
    <label className="-m-2.5 inline-flex cursor-pointer p-2.5">
      <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled}
        onChange={e => onChange(e.target.checked)}
        className="h-5 w-5 accent-[var(--color-blue)] disabled:opacity-40" />
    </label>
  )
}

function ScoreCell({ s, task, taskMax }: { s: ResultsSession | null; task: TaskKey; taskMax: Payload['taskMax'] }) {
  if (!s?.scores) return <span className="text-ink-mute">-</span>
  // 알약이 아니라 흐린 글자 — 옆 줄 숫자와 시작점, 무게가 같아야 한 열로 읽힌다(사용자 지적 2026-11-27)
  if (s.complete?.[task] === false) return <span className="text-ink-mute">채점 전</span>
  // 주의·위험인 과제는 숫자에 색을 — 최종 판정만 보여서는 어느 과제가 모자랐는지 알 수 없었다(사용자 확정
  // 2026-10-08, 담당자 회신 아님. 같은 정보가 결과보고서 PDF에는 과제별 판정으로 이미 나간다). 채점 전 과제는
  // 위에서 걸러졌다 — 그 0점 기반 판정을 칠하면 치르지도 않은 과제에서 미달한 아이가 된다(ResultsSession.taskVerdict).
  const tv = s.taskVerdict?.[task]
  const ink = tv ? SCORE_INK[tv] : null
  // 문장 읽기는 만점이 없는 비율이다 — 「2.12/36」처럼 척도를 섞어 찍지 않는다(lib/scoring CountTaskKey).
  const value = task === 'sentenceReading' ? fluencyLabel(s.scores[task]) : `${s.scores[task]}/${taskMax[task]}`
  const shown = tv && ink
    ? <span className={`font-bold ${ink}`}>{value}<span className="sr-only"> ({VERDICT_LABEL[tv]})</span></span>
    : <>{value}</>
  // 쓰기 옆 「스캔」 배지는 뺐다 — 쓰기를 늘 스캔본으로 받아(2026-11-29 통일) 모든 줄에 붙으면 정보가 없다
  return shown
}

/** 좁은 화면의 과제 머리글 — 이름 칸 아래 한 줄로 접을 때 쓴다(넓은 화면은 열 머리글이 말한다). */
const TASK_SHORT: Record<TaskKey, string> = { wordReading: '해독', sentenceReading: '유창성', writing: '쓰기' }

/** 상태 코드로 실패를 나눈다 — 401(만료·변조)은 재시도해 봐야 소용없고 404는 학급이 사라진 것. */
class ResultsError extends Error { constructor(readonly status: number) { super('results') } }

/** 선생님 페이지에 넣을 때(app/teacher, 체크리스트 3.12~3.14) — 머리와 계정 버튼은 페이지가 그리고, 이 화면은 학급 머리 아래를
 *  「검사 진행」 네 단계 + 판정 필터 + [학생 추가]로 바꾼다. 없으면 메일 링크(/results/<토큰>)의 종전 화면이다. */
export interface TeacherMode {
  /** 6자리 학급 코드 — 태블릿에서 검사를 시작할 때 쓴다(담당자 확인 2026-11-29). 학급 머리에 보인다 */
  code: string
  /** 지난 학년도 학급 — 기록지 인쇄·검사 실시를 끈다(migration 012) */
  past: boolean
  /** [기록지 인쇄] — 페이지가 기록지 인쇄 창을 연다 */
  onPrint: () => void
  /** [검사 실시] — 페이지가 확인 창을 띄우고 로그아웃해 시작 화면으로 보낸다 */
  onRun: () => void
  /** 결과지 토큰이 끝났다(로그인 3시간) — 페이지가 로그인 화면으로 보낸다 */
  onExpired: () => void
}

export function ResultsView({ token, scanLink = false, teacher }: {
  token: string
  /** 시작 화면 [쓰기 스캔본 올리기]의 메일 링크로 왔다(`?scan=1`) — 올릴 기록지가 없어도 스캔본 칸에 그렇다고 알린다 */
  scanLink?: boolean
  teacher?: TeacherMode
}) {
  // 데이터 로딩은 관리자 화면과 같은 react-query(app/providers.tsx가 전역 클라이언트를 준다) —
  // useEffect + setState로 직접 받으면 효과 안의 동기 setState가 된다.
  const queryClient = useQueryClient()
  const { data, error, refetch } = useQuery<Payload, ResultsError>({
    queryKey: ['results', token],
    queryFn: async () => {
      const r = await requestJson<Payload>(`/api/results/${token}`, { method: 'GET' })
      if (!r.ok) throw new ResultsError(r.status)
      return r.data
    },
    retry: false,
    staleTime: 0,  // 채점 진행을 보러 새로고침하는 화면이다 — 캐시로 옛 상태를 보여주지 않는다.
  })
  /** 체크한 검사들. **처음에는 비어 있다** — 아무것도 고르지 않았는데 버튼이 「선택한 2장」이라고
   *  말하면 교사는 자기가 고른 적 없는 것을 고른 줄 안다(사용자 지적 2026-09-22).
   *  반 전체를 받는 길은 [전체 PDF 다운로드]가 따로 맡는다. */
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [downloading, setDownloading] = useState<'all' | 'picked' | null>(null)
  /** 확인 모달에 띄울 다운로드 종류. 버튼은 이것만 세우고, 실제 요청은 모달의 [내려받기]가 낸다 —
   *  25장 병합은 서버가 몇 초를 쓰는 일이라, 잘못 눌린 클릭 하나로 시작되면 안 된다(사용자 확정 2026-09-22). */
  const [confirmMode, setConfirmMode] = useState<'all' | 'picked' | null>(null)
  const [dlErr, setDlErr] = useState('')
  /** 선생님이 고른 학기. null이면 처음 보일 학기 — 메일의 [쓰기 스캔본 올리기] 링크로 왔으면 지금 학기(대개 올릴 기록지가 있는
   *  학기다 — 올리기 카드는 어느 학기에서든 있다), 아니면 `defaultTerm` */
  const [termPick, setTermPick] = useState<string | null>(null)
  /** 판정 필터(선생님 페이지) — 요약 버튼으로 고른다. null이면 전체(사용자 확정 2026-11-29, 담당자 요청 「위험을 누르면 위험 학생만」) */
  const [verdictPick, setVerdictPick] = useState<Verdict | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addMsg, setAddMsg] = useState('')
  /** 판정 필터의 「위험 N명 결과지 받기」가 대신 고른 장 — 확인 창에서 [취소]하면 되돌린다(고른 적 없는 체크가 남지 않게) */
  const [autoPicked, setAutoPicked] = useState(false)
  /** 3단계 [스캔본 올리기]가 ScanUpload의 파일 선택을 열고, 「검사 진행」 카드에 떨어뜨린 파일을 넘긴다 */
  const scanOpenRef = useRef<ScanOpener | null>(null)
  const [scanDrag, setScanDrag] = useState(false)
  // 스캔 카드 밖(카드가 없는 반이면 화면 어디든)에 파일을 떨어뜨리면 브라우저가 그 파일을 열어 결과지 화면을
  // 떠난다 — 확인 중이던 스캔본 창도 함께 사라진다. 카드 유무와 무관하게 이 화면 전체에서 막는다(2026-10-12 점검).
  useFileDropGuard()

  const err = error ? (error.status === 401 ? 'expired' : error.status === 404 ? 'gone' : 'other') : null

  const view = useMemo(() => {
    if (!data) return null
    const chosen = termPick !== null ? data.terms.find(t => t.key === termPick) : undefined
    return chosen ?? (scanLink ? data.terms.find(t => t.current) : undefined) ?? defaultTerm(data.terms)
  }, [data, termPick, scanLink])
  // 학기를 가로지른 스캔 대상 — 표 배지(termSessionLabel)와 요약 칸이 같은 값으로 센다(「다음 학기 검사로 대체」를 스캔 대기로 세지 않게, 2026-11-07)
  const acrossIds = useMemo(() => scanTargetIdsAcross(data?.terms ?? []), [data])
  const summary = useMemo(() => (view ? summarize(view.children, acrossIds) : null), [view, acrossIds])
  /** 학기를 바꾸면 고른 검사·펼친 줄·받기 오류를 비운다 — 다른 학기의 검사를 고른 채 받으면 화면에 없는 장이 섞인다 */
  function chooseTerm(key: string) {
    setTermPick(key); setPicked(new Set()); setOpen(new Set()); setDlErr(''); setVerdictPick(null)
  }

  /** 확인 모달이 보여 줄 「이 검사들을 받습니다」 명단. 화면이 고른 것과 서버가 담을 것이
   *  같은 기준이어야 하므로(전체=아이당 받을 수 있는 것 중 최신), 여기서도 `latestScored`를 쓴다. */
  const pickList = useMemo(() => {
    const rows: { id: string; childNo: number; name: string; attempt: string | null; pendingWriting: boolean; replaced: boolean }[] = []
    for (const c of view?.children ?? []) {
      const target = scanTargetSession(c)
      for (const s of c.sessions) {
        const inAll = confirmMode === 'all' && latestScored(c)?.id === s.id
        const inPicked = confirmMode === 'picked' && picked.has(s.id)
        if (inAll || inPicked) {
          // 재검사로 대체된 검사의 쓰기는 앞으로도 채점되지 않는다 — 「채점이 끝나면 다시 받아 주세요」는 거짓 약속이다
          // (2026-10-12 점검). 경고 목록에서 빼고 따로 한 줄로 알린다.
          const replaced = sessionLabel(s, target?.id) === 'replaced'
          rows.push({
            id: s.id, childNo: c.childNo, name: c.name, attempt: c.sessions.length > 1 ? `${s.attemptNo}차` : null,
            pendingWriting: awaitsScanWriting(s) && !replaced, replaced,
          })
        }
      }
    }
    return rows
  }, [view, confirmMode, picked])
  /** 받을 것 중 **스캔본 쓰기 채점 전**인 검사 — 결과보고서의 쓰기·최종결과 칸이 빈 채로 나간다. 담당자가 채우면
   *  다시 받아야 하므로 받기 전에 알린다(사용자 확정 2026-09-30). 화면 방식의 빈 쓰기(A안)는 나중에 채워지지
   *  않아 여기서 따로 알리지 않는다 — 종전과 같다. 재검사로 대체된 검사도 같은 이유로 여기 들지 않는다. */
  const pendingRows = pickList.filter(r => r.pendingWriting)
  const replacedRows = pickList.filter(r => r.replaced)
  const completeIds = pickList.filter(r => !r.pendingWriting).map(r => r.id)
  /** 「명」은 서로 다른 아이 수, 장 수는 「장」 — 한 아이의 1·2차를 고르면 「2명」이 아니다(2026-10-12 점검). */
  const kidsOf = (rows: { childNo: number }[]) => new Set(rows.map(r => r.childNo)).size
  const pickKids = kidsOf(pickList)
  const pendingKids = kidsOf(pendingRows)
  const pendingCount = pendingRows.length > pendingKids ? `${pendingRows.length}장` : `${pendingKids}명`

  /** mode: 'all'이면 서버가 아이마다 받을 것을 고른다. ids를 주면 그 검사들만(선택한 것 · 「완성된 N장만」). */
  async function download(mode: 'all' | 'picked', ids?: string[]) {
    setConfirmMode(null)
    setDownloading(mode); setDlErr('')
    // 전체는 보고 있는 학기의 것만 — 서버도 학기를 받아 그 학기 안에서 아이당 한 장을 고른다(lib/pdf/class-sheets)
    const qs = ids ? `?ids=${ids.join(',')}` : mode === 'picked' ? `?ids=${[...picked].join(',')}` : `?term=${view?.key ?? ''}`
    try {
      const res = await fetch(`/api/results/${token}/sheets.pdf${qs}`)
      if (!res.ok) {
        const j = await res.json().catch(() => ({})) as { error?: string }
        setDlErr(res.status === 401 && teacher ? TEACHER_EXPIRED : j.error ?? '결과지를 만들지 못했어요. 다시 시도해 주세요.'); return
      }
      // 저장은 관리자 결과보고서와 같은 함수다(lib/download — URL 해제 시점·아이패드 Safari 처리가 거기 있다)
      saveBlobAs(await res.blob(), dispositionFilename(res.headers.get('content-disposition'), 'results.pdf'))
    } catch {
      setDlErr('연결에 문제가 생겼어요. 다시 시도해 주세요.')
    } finally {
      setDownloading(null)
    }
  }

  function toggle(id: string, on: boolean) {
    setPicked(prev => { const n = new Set(prev); if (on) n.add(id); else n.delete(id); return n })
  }

  /** 명단에서 빼기·되살리기(사용자 확정 2026-11-05 — 담당자 회신 아님). 빼기만 한 번 묻는다. 뺀 아이의 선택은 지운다 —
   *  표에서 사라진 검사가 [선택한 검사 다운로드]에 남으면 고르지 않은 것을 받는다. */
  const [rosterBusy, setRosterBusy] = useState<number | null>(null)
  const [rosterErr, setRosterErr] = useState('')
  async function setRemoved(childNo: number, name: string, removed: boolean) {
    if (removed && !window.confirm(`${childNo}번 ${name} 학생을 명단에서 뺄까요?\n검사 기록은 그대로 남고, 아래 「명단에서 뺀 학생」에서 되살릴 수 있어요.`)) return
    setRosterBusy(childNo); setRosterErr('')
    const r = await requestJson(`/api/results/${token}/roster`, { body: { childNo, removed } })
    if (!r.ok) setRosterErr(r.status === 401 && teacher ? TEACHER_EXPIRED : r.error)
    else {
      if (removed) {
        // 고른 검사는 학기를 바꾸면 비지만, 뺀 아이의 검사는 어느 학기에 있든 지운다
        const ids = new Set((data?.terms ?? []).flatMap(t => t.children.filter(c => c.childNo === childNo).flatMap(c => c.sessions.map(s => s.id))))
        setPicked(prev => new Set([...prev].filter(id => !ids.has(id))))
      }
      await refetch()
    }
    setRosterBusy(null)
  }

  /** 아이 행(상위) 체크박스 — 그 아이의 **채점 완료 차수 전부**를 한 번에 켜고 끈다.
   *  종전에는 이 칸이 「최신 차수 하나」의 체크박스였다. 펼치면 같은 검사에 체크박스가 둘이 되고,
   *  2차만 고르면 이름 행은 꺼진 채라 상위처럼 보이는 칸이 거짓말을 했다(사용자 지적 2026-09-22). */
  function toggleChild(c: ResultsChild, on: boolean) {
    const ids = c.sessions.filter(x => x.status === 'scored').map(x => x.id)
    setPicked(prev => { const n = new Set(prev); for (const id of ids) { if (on) n.add(id); else n.delete(id) } return n })
  }

  // 보여 줄 결과가 없을 때만 화면 전체를 오류로 바꾼다. 이미 보이는 결과가 있으면(창으로 돌아올 때의 다시 받기가
  // 실패한 것) 위에 띠로만 알린다 — 화면을 바꾸면 스캔본 확인 창이 통째로 닫혀 쪽마다 고른 것이 사라진다
  // (파일 선택 창이 닫히면 이 창으로 포커스가 돌아와 다시 받기가 돈다).
  if (err && !data) return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Blip variant="idle" className="h-24 w-[100px]" />
      <h1 className="text-xl font-bold">{err === 'other' ? '결과를 불러오지 못했어요' : teacher ? '로그인 시간이 지났어요' : '링크가 만료됐어요'}</h1>
      <p className="text-sm leading-relaxed text-ink-soft">
        {err === 'other'
          ? <>잠시 후 다시 시도해 주세요.</>
          : <>선생님 페이지에 로그인하면<br />결과를 다시 볼 수 있어요.</>}
      </p>
      {err === 'other'
        ? <button type="button" onClick={() => void refetch()} className="cta mt-2 max-w-60">다시 시도</button>
        : <Link href="/teacher/login" className="cta mt-2 max-w-60">선생님 페이지로 가기</Link>}
      <p className="text-[12px] text-ink-mute">링크가 계속 열리지 않으면 담당자에게 문의해 주세요.</p>
    </main>
  )

  if (!data || !summary || !view) return (
    <main className="flex min-h-dvh items-center justify-center"><Spinner className="h-8 w-8 text-blue" /></main>
  )

  const { cls, taskMax, terms, sheetTag } = data
  const { children, provisional } = view
  const removed = data.removed ?? []
  const pickedCount = picked.size
  /** 판정 필터를 거친 표의 아이들 — 요약 숫자와 같은 기준(summaryVerdict)이라 숫자와 걸러진 행 수가 늘 같다 */
  const shown = verdictPick ? children.filter(c => summaryVerdict(c, acrossIds) === verdictPick) : children
  /** 필터를 바꾸면 화면에서 사라지는 학생의 선택은 지운다 — 보이지 않는 장이 [선택한 결과지 받기]에 섞이지 않게 */
  function chooseVerdict(v: Verdict | null) {
    setVerdictPick(v)
    if (!v) return
    const keep = new Set(children.filter(c => summaryVerdict(c, acrossIds) === v).flatMap(c => c.sessions.map(x => x.id)))
    setPicked(prev => new Set([...prev].filter(id => keep.has(id))))
  }
  /** 필터로 고른 학생의 결과지(아이마다 받을 수 있는 최신 한 장) */
  const shownIds = shown.map(c => latestScored(c)?.id).filter((id): id is string => !!id)
  const nextNo = Math.min(99, Math.max(0, ...children.map(c => c.childNo), ...removed.map(r => r.childNo)) + 1)
  const addButton = teacher && (
    <div className="border-t border-line/60 px-3 py-3 sm:px-4 lg:px-6">
      <button type="button" onClick={() => { setAddMsg(''); setAddOpen(true) }}
        className="-mx-2 inline-flex h-10 items-center gap-1.5 rounded-xl px-2 text-[14px] font-bold text-blue transition hover:bg-blue/5">
        <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M10 4v12M4 10h12" /></svg>
        학생 추가
      </button>
      {addMsg && <p role="status" className="mt-1 text-[13px] text-mint">{addMsg}</p>}
    </div>
  )
  /** 올리기 확인 창이 짝짓기 직전에 부른다. 화면의 조회와 따로 받는다 — 실패해도 화면이 오류로 바뀌지 않게
   *  (null을 돌려주면 창은 가진 목록으로 짝짓고, 서버가 대상 검사를 다시 확인한다). 받으면 화면도 새 목록으로 바꾼다. */
  const refreshTargets = async () => {
    const r = await requestJson<Payload>(`/api/results/${token}`, { method: 'GET' })
    // 선생님 페이지에서 로그인 시간이 끝났다 — 쪽마다 짝지은 뒤에야 올리기가 줄줄이 실패하지 않게 파일을 고른 지금 로그인으로 보낸다
    if (!r.ok && r.status === 401 && teacher) { teacher.onExpired(); return null }
    if (!r.ok) return null
    queryClient.setQueryData(['results', token], r.data)
    // 스캔본은 학기와 무관하게 그 아이의 가장 최근 제출 검사에 붙는다(올리기 라우트가 다시 확인한다)
    return scanTargetsAcross(r.data.terms)
  }
  const targets = scanTargetsAcross(terms)
  /** 올리거나 다시 올릴 아이가 있다(스캔 대기·이미 올림) — 다 올린 뒤에도 잘못 붙은 쪽을 바꿀 수 있어야 한다 */
  const scanEligible = targets.some(isEligible)
  // 이 반에 스캔본 방식 검사가 하나라도 있으면 표 아래 안내에 스캔 설명을 붙인다(범례는 2026-10-22에 뺐다)
  const hasScan = children.some(c => c.sessions.some(x => x.writingMode === 'scan'))
  // 올리기 카드는 어느 학기에서든 — 다른 학기에 스캔본 방식 검사가 있어도 낸다
  const hasScanAny = terms.some(t => t.children.some(c => c.sessions.some(x => x.writingMode === 'scan')))

  // 명단에서 뺀 학생 칸 — 학기와 무관하게 같은 목록이다. 고른 학기에 검사가 없어도(표 대신 「아직 검사한 학생이 없어요」) 보여야
  // 되살릴 수 있다 — 검사한 아이를 모두 뺀 반이면 어느 학기에도 표가 없다.
  const removedBlock = (removed.length > 0 || rosterErr) && (
    <>
      {/* 명단에서 뺀 학생(사용자 확정 2026-11-05) — 표·요약·[전체 PDF]에 들지 않는다. 검사 기록은 남아 있어 되살리면 표로 돌아온다 */}
      {removed.length > 0 && (
        <div className="border-t border-line/60 px-3 py-3 sm:px-4">
          <p className="text-[12.5px] font-bold text-ink-soft">명단에서 뺀 학생 {removed.length}명</p>
          <p className="mt-0.5 text-[12px] text-ink-mute">검사 기록은 그대로 있어요. 결과지를 받으려면 되살려 주세요.</p>
          <ul className="mt-2 space-y-1">
            {removed.map(r => (
              <li key={r.childNo} className="flex items-center justify-between gap-3 text-[13px] text-ink-mute">
                <span>{r.childNo}번 {r.name} ({r.gender}){r.tests > 0 && ` · 검사 ${r.tests}회`}</span>
                <button type="button" disabled={rosterBusy !== null} onClick={() => void setRemoved(r.childNo, r.name, false)}
                  className="rounded-lg border-[1.5px] border-line bg-white px-2.5 py-0.5 text-xs font-bold text-ink-soft transition hover:border-blue disabled:opacity-40">
                  {rosterBusy === r.childNo ? '되살리는 중…' : '되살리기'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rosterErr && <p role="alert" className="px-3 pb-3 text-[13px] text-rec-deep sm:px-4">{rosterErr}</p>}
    </>
  )

  return (
    // 휴대폰(640px 미만)은 좌우 여백을 16px로 — 24px이면 375px에서 표(번호·이름·판정·상태)가 겨우 들어가, 재검사 행을
    // 펼치면 상태 칸이 가로 스크롤 뒤로 밀렸다(2026-10-12 점검). 표 칸 안쪽 여백도 같은 이유로 좁다.
    <main className={teacher ? 'flex flex-col' : 'mx-auto flex min-h-dvh max-w-4xl flex-col px-4 pb-6 pt-8 sm:px-6'}>
      {/* 선생님 페이지는 머리(로고·계정 버튼)를 페이지가 그린다 */}
      {!teacher && (
        <div className="flex items-center gap-2">
          <Blip variant="logo" className="h-8 w-8" />
          <span className="text-sm font-bold text-ink-soft">KODYS 결과지</span>
        </div>
      )}
      {err && (
        <p role="alert" className="mt-4 rounded-xl border border-rec/30 bg-rec/5 px-4 py-3 text-[13px] text-rec-deep">
          {err === 'other'
            ? '최신 결과를 불러오지 못했어요. 잠시 후 이 페이지를 새로고침해 주세요.'
            : teacher ? TEACHER_EXPIRED : '링크가 만료됐어요. 선생님 페이지에 로그인해 결과를 봐 주세요.'}
          {/* 선생님 페이지는 로그인 3시간이 지나면 토큰도 끝난다 — 바로 다시 들어갈 길을 붙인다 */}
          {err !== 'other' && (
            <Link href="/teacher/login" replace className="ml-2 font-bold underline underline-offset-2">{teacher ? '다시 로그인' : '선생님 페이지로'}</Link>
          )}
        </p>
      )}
      <h1 className="mt-5 text-xl font-bold">{cls.schoolName} {gradeClassLabel(cls.grade, cls.classNo)}</h1>
      <p className="mt-1 text-sm text-ink-soft">{roleLabel(cls.role)} {cls.teacherName}{terms.length === 1 && ` · ${view.label}`}
        {teacher && <> · <span className="whitespace-nowrap">학급 코드 <b className="tracking-wider text-ink" translate="no">{teacher.code}</b></span></>}</p>
      {/* 학기가 둘 이상일 때만 고른다 — 같은 학급 코드로 1·2학기를 검사한 반. 2학기 검사가 1학기의 재검사로 보이지 않게
          학기마다 따로 보인다(사용자 확정 2026-11-05). 누르는 범위는 위아래로 넓힌다(상태 탭과 같은 ::after) */}
      {terms.length > 1 && (
        <div role="group" aria-label="학기" className="mt-4 flex flex-wrap gap-1.5">
          {terms.map(t => (
            <button key={t.key} type="button" onClick={() => chooseTerm(t.key)} aria-pressed={t.key === view.key}
              disabled={downloading !== null}
              className={`relative rounded-full px-3.5 py-1.5 text-[13px] font-bold transition after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] ${
                t.key === view.key ? 'bg-blue text-white' : 'bg-well text-ink-soft'}`}>
              {t.label}{t.current && ' (지금)'}
            </button>
          ))}
        </div>
      )}

      {teacher && (
        <>
          {/* 스캔 파일을 탐색기에서 이 카드로 끌어다 놓아도 된다 — 종전 결과지 화면의 스캔 카드가 받던 길(올릴 아이가 있을 때만) */}
          <div className={`rounded-[20px] transition ${scanDrag ? 'ring-2 ring-blue' : ''}`}
            onDragOver={e => { if (scanEligible && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setScanDrag(true) } }}
            onDragLeave={() => setScanDrag(false)}
            onDrop={e => { if (scanEligible) { e.preventDefault(); setScanDrag(false); scanOpenRef.current?.drop([...e.dataTransfer.files]) } }}>
            <TeacherSteps past={teacher.past} canScan={scanEligible}
              counts={{ total: children.length, tested: summary.tested, unsubmitted: summary.unsubmitted, scanWait: summary.scanWait, scored: summary.scored, downloadable: summary.downloadable }}
              onPrint={teacher.onPrint} onRun={teacher.onRun} onScan={() => scanOpenRef.current?.open()}
              onResult={() => setConfirmMode('all')} />
          </div>
          <div className="mt-9 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div>
              <h2 className="text-[17px] font-bold">학생별 결과</h2>
              {/* 판정 인원만 — 검사·스캔 대기·채점 현황·미실시는 「검사 진행」이 말한다(담당자 요청 2026-11-29). 인원은 누르면 그 판정의
                  학생만 남기는 버튼이다. 버튼 모양이어야 누를 수 있는 줄 알고 「전체」로 바로 돌아온다(사용자 확정 2026-11-29) */}
              <div role="group" aria-label="판정으로 걸러 보기" className="mt-2 flex flex-wrap items-center gap-1.5">
                {([[null, '전체', children.length, ''], ['risk', '위험', summary.risk, 'bg-rec'], ['caution', '주의', summary.caution, 'bg-amber'], ['good', '양호', summary.good, 'bg-mint']] as const).map(([v, label, n, dot]) => {
                  const on = verdictPick === v
                  return (
                    <button key={label} type="button" aria-pressed={on} onClick={() => chooseVerdict(v)} disabled={v !== null && n === 0}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-bold transition disabled:cursor-default disabled:opacity-45 ${
                        on ? 'bg-ink text-white' : 'border-[1.5px] border-line bg-white text-ink-soft enabled:hover:border-blue'}`}>
                      {dot && <span aria-hidden className={`h-2 w-2 rounded-full ${dot}`} />}{label}
                      <span className={`tabular-nums ${on ? 'text-white/80' : 'text-ink-mute'}`}>{n}명</span>
                    </button>
                  )
                })}
                {provisional && <span className="ml-1.5"><Badge tone="amber" size="sm">임시 기준 · 확정 전</Badge></span>}
              </div>
            </div>
            {summary.tested > 0 && (
              // 필터를 켰고 고른 장이 없으면 「위험 N명 결과지 받기」 — 걸러 본 학생을 하나씩 체크하지 않아도 된다
              verdictPick && pickedCount === 0 ? (
                <button type="button" onClick={() => { setPicked(new Set(shownIds)); setAutoPicked(true); setConfirmMode('picked') }} disabled={shownIds.length === 0 || downloading !== null}
                  className="btn-ghost h-10 px-4 text-[14px]">
                  {`${VERDICT_LABEL[verdictPick]} ${shownIds.length}명 결과지 받기`}
                </button>
              ) : (
                <button type="button" onClick={() => setConfirmMode('picked')} disabled={pickedCount === 0 || downloading !== null}
                  className="btn-ghost h-10 px-4 text-[14px]">
                  {pickedCount === 0 ? '선택한 결과지 받기' : `선택한 ${pickedCount}장 받기`}
                </button>
              )
            )}
          </div>
          {dlErr && <p role="alert" className="mt-2 text-sm text-rec-deep">{dlErr}</p>}
          {/* 입구 카드 없이 — 3단계 버튼이 파일 선택을 연다. 대상이 없어도 붙여 둔다(확인 중에 목록이 바뀌어도 창이 닫히지 않게) */}
          <ScanUpload token={token} sheetTag={sheetTag} targets={targets} onUploaded={() => void refetch()}
            refreshTargets={refreshTargets} hideEntry openRef={scanOpenRef} />
        </>
      )}

      {!teacher && (<>
      {/* 상단 요약 — 교사가 진짜 알고 싶은 것("누가 걸렸나")을 표를 훑기 전에 준다(사용자 확정 ④) */}
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-soft">
        <span>검사 <b>{summary.tested}명</b></span>
        <span>· 채점 완료 <b>{summary.scored}명</b></span>
        <span>· <b className="text-rec-deep">위험 {summary.risk}명</b></span>
        <span>· <b className="text-amber">주의 {summary.caution}명</b></span>
        {summary.scoring > 0 && <span>· 채점 중 {summary.scoring}명</span>}
        {/* 굵기와 색은 「명」까지 칠하고 앞의 「·」는 칠하지 않는다 — 칸마다 칠한 범위가 달라 어색했다(사용자 지적 2026-11-29) */}
        {summary.scanWait > 0 && <span>· <b className="text-amber">스캔 대기 {summary.scanWait}명</b></span>}
        {summary.unsubmitted > 0 && <span>· 미제출 {summary.unsubmitted}명</span>}
        {summary.untested > 0 && <span>· 미실시 {summary.untested}명</span>}
        {provisional && <Badge tone="amber" size="sm">임시 기준 · 확정 전</Badge>}
      </div>
      </>)}

      {/* 선생님 페이지는 검사 전에도 명단 표를 보인다 — 명단 확인, 검사 전에 전학 간 학생 빼기, [학생 추가]가 여기서 된다.
          명단도 검사도 없는 반(관리자 직접 발급)만 빈 칸 */}
      {summary.tested === 0 && (!teacher || children.length === 0) ? (
        <>
          <section className="card mt-6 overflow-hidden">
            <p className="p-8 text-center text-sm text-ink-mute">아직 검사한 학생이 없어요.</p>
            {addButton}
          </section>
          {removedBlock && <section className="card mt-4 overflow-hidden">{removedBlock}</section>}
        </>
      ) : (
        <>
          {!teacher && summary.downloadable === 0 && (
            <p className="mt-4 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-[13px] text-amber">
              아직 채점된 학생이 없어요. 채점이 끝나면 이 페이지를 새로고침해 주세요.
            </p>
          )}
          {/* 버튼은 확인 모달만 연다 — 눌렀다고 곧바로 받아지지 않는다(아래 ConfirmDialog). 선생님 페이지는 4단계와 위 받기 버튼이 맡는다 */}
          {!teacher && <div className="mt-5 flex flex-wrap gap-2.5">
            <button type="button" onClick={() => setConfirmMode('all')} disabled={summary.downloadable === 0 || downloading !== null}
              className="btn-primary h-[46px] min-w-[12rem] flex-1">
              전체 PDF 다운로드 ({summary.downloadable}명)
            </button>
            <button type="button" onClick={() => setConfirmMode('picked')} disabled={pickedCount === 0 || downloading !== null}
              className="btn-ghost h-[46px] min-w-[12rem] flex-1">
              {pickedCount === 0 ? '선택한 검사 다운로드' : `선택한 ${pickedCount}장 다운로드`}
            </button>
          </div>}
          {!teacher && dlErr && <p role="alert" className="mt-2 text-sm text-rec-deep">{dlErr}</p>}

          {/* 스캔본 방식 검사가 있는 반만. 입구 카드는 올릴 수 있는 아이(스캔 대기·이미 올림)가 있을 때만 보인다 —
              조건을 여기서 걸면 확인 중에 다시 받은 목록에서 대상이 사라질 때 창이 통째로 닫힌다(고른 것이 사라진다). */}
          {/* 어느 학기를 보든 둔다 — 기록지는 학기와 무관하게 그 아이의 가장 최근 제출 검사에 붙는다(2026-11-07, app/api/results/[token]/scans) */}
          {!teacher && (hasScanAny || scanLink) && (
            <ScanUpload token={token} sheetTag={sheetTag} targets={targets} onUploaded={() => void refetch()}
              // 파일을 고르면 목록을 다시 받아 짝짓는다 — 열어 둔 지 오래된 탭은 그사이 제출·재검사된 아이를 모른다
              refreshTargets={refreshTargets} emptyNotice={scanLink} />
          )}

          <section className="card mt-4 overflow-hidden">
            <div className="overflow-x-auto sm:p-2 lg:p-4">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-mute">
                    <th className="w-8 px-1 py-2 sm:px-2" />
                    <th className="px-1 py-2 sm:px-2 font-medium md:w-12">번호</th>
                    <th className="px-1 py-2 sm:px-2 font-medium">이름</th>
                    {/* 넓은 화면은 열 너비를 고정해 간격을 고르게 하고 남는 폭은 이름 칸이 갖는다(사용자 지적 2026-11-27) */}
                    {TASKS.map(t => <th key={t.key} className={`hidden whitespace-nowrap px-1 py-2 sm:px-2 font-medium md:table-cell ${t.key === 'sentenceReading' ? 'md:w-36' : 'md:w-20'}`}>{t.label}</th>)}
                    <th className="px-1 py-2 sm:px-2 font-medium md:w-20">판정</th>
                    <th className="px-1 py-2 sm:px-2 font-medium md:w-24">상태</th>
                    <th className="hidden px-1 py-2 sm:px-2 font-medium md:table-cell md:w-16">검사일</th>
                    {/* 펼침 버튼 열 — 1024px 미만에서는 이름 칸으로 옮긴다(아래 이름 칸 주석) */}
                    <th className="hidden px-1 py-2 sm:px-2 lg:table-cell" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map(c => {
                    // 접힌 행은 대표 검사를 그린다(= 스캔본이 붙을 검사). 최신 세션을 그리면 1차 FAIL 뒤 2차를 중단한 아이가
                    // 표에서는 「미제출」·판정 「-」인데 요약·받는 결과지는 1차 FAIL이었다(2026-10-12 점검).
                    const rep = representativeSession(c)
                    const latest = latestSession(c)
                    const retests = c.sessions.length > 1
                    const expanded = open.has(c.childNo)
                    // 아이 행 체크박스가 대표하는 것들 — 받을 수 있는(채점 완료) 차수 전부.
                    const scoredIds = c.sessions.filter(x => x.status === 'scored').map(x => x.id)
                    const pickedCountOfChild = scoredIds.filter(id => picked.has(id)).length
                    const expandButton = () => (
                      <button type="button" aria-expanded={expanded}
                        onClick={() => setOpen(prev => { const n = new Set(prev); if (n.has(c.childNo)) n.delete(c.childNo); else n.add(c.childNo); return n })}
                        className="-my-2 py-2 text-[12px] font-bold text-blue underline underline-offset-2">
                        {expanded ? '▾' : '▸'} 재검사 {c.sessions.length}회
                      </button>
                    )
                    const row = (s: ResultsSession | null, label: string | null, key: string) => (
                      <tr key={key} className={`border-t border-line/60 ${label ? 'bg-well/60 text-[13px]' : ''}`}>
                        <td className="px-1 py-2 sm:px-2">
                          {/* 아이 행은 **그 아이 전체**를, 차수 행은 그 차수 하나를 맡는다.
                              일부 차수만 골랐으면 아이 행은 막대(indeterminate)로 「일부 선택」을 알린다. */}
                          {label === null
                            ? scoredIds.length > 0 && (
                              <Check label={`${c.childNo}번 ${c.name} 전체 선택`}
                                checked={pickedCountOfChild === scoredIds.length}
                                indeterminate={pickedCountOfChild > 0 && pickedCountOfChild < scoredIds.length}
                                onChange={on => toggleChild(c, on)} />
                            )
                            // 차수 행도 아이 행과 같은 규칙 — 받을 수 없는 차수는 잠긴 상자 대신 칸을 비운다.
                            // 「상자가 있으면 받을 수 있다」 하나로 읽히게(사용자 확정 2026-09-23). 왜 못 받는지는
                            // 같은 줄의 상태 배지가 말한다.
                            : s?.status === 'scored' && (
                              <Check label={`${c.childNo}번 ${c.name} ${label} 선택`}
                                checked={picked.has(s.id)}
                                onChange={on => toggle(s.id, on)} />
                            )}
                        </td>
                        <td className="whitespace-nowrap px-1 py-2 sm:px-2 tabular-nums">
                          {/* 차수는 어느 검사인지 가르는 값이라 회색 글자로는 눈에 안 띈다 — 배지로 세운다. */}
                          {label ? <Badge tone="blue" size="sm">{label}</Badge> : c.childNo}
                        </td>
                        <td className="px-1 py-2 sm:px-2">
                          {!label && <span className="font-medium md:whitespace-nowrap">{`${c.name} (${c.gender})`}</span>}
                          {/* 768px 미만(휴대폰 — 결과지 링크는 메일로 온다)에서는 과제 열 셋과 검사일을 이 줄로 접는다.
                              표가 옆으로 넘쳐 **판정이 화면 밖**에 있었다(2026-10-08 야간 점검, 사용자 확정 같은 날). */}
                          {s && (
                            <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[12px] font-normal tabular-nums text-ink-soft md:hidden">
                              {s.scores && TASKS.map(t => (
                                <span key={t.key} className="inline-flex items-center gap-1 whitespace-nowrap">
                                  {TASK_SHORT[t.key]} <ScoreCell s={s} task={t.key} taskMax={taskMax} />
                                </span>
                              ))}
                              <span className="whitespace-nowrap">{kstDate(s.startedAt)}</span>
                            </div>
                          )}
                          {/* 1024px 미만(휴대폰·아이패드 세로)에서는 펼침 버튼을 이 칸에 둔다 — 마지막 열은 가로 스크롤
                              뒤라 차수를 고를 수 없었다(2026-10-12 점검). 768px도 과제 열이 펼쳐진 표가 상자보다 넓어
                              마지막 열이 밀려났다. 넓은 화면은 종전처럼 마지막 열이다. */}
                          {!label && retests && <div className="mt-1 lg:hidden">{expandButton()}</div>}
                          {/* 전학 간 학생 빼기(사용자 확정 2026-11-05) — 명단에 있는 아이만. 표에 칸을 더하지 않고 이름 아래에 둔다
                              (375px에서 판정·상태가 가로 스크롤 없이 들어가야 한다 — 위 1024px 주석) */}
                          {!label && c.inRoster && (
                            <div className="mt-0.5">
                              <button type="button" disabled={rosterBusy !== null} onClick={() => void setRemoved(c.childNo, c.name, true)}
                                className="-my-1.5 py-1.5 text-[11.5px] text-ink-mute underline underline-offset-2 hover:text-ink-soft disabled:opacity-40">
                                {rosterBusy === c.childNo ? '빼는 중…' : '명단에서 빼기'}
                              </button>
                            </div>
                          )}
                        </td>
                        {TASKS.map(t => (
                          <td key={t.key} className="hidden whitespace-nowrap px-1 py-2 sm:px-2 tabular-nums md:table-cell">
                            <ScoreCell s={s} task={t.key} taskMax={taskMax} />
                          </td>
                        ))}
                        <td className="px-1 py-2 sm:px-2"><VerdictPill v={s?.status === 'scored' ? s.verdict : null} /></td>
                        <td className="whitespace-nowrap px-1 py-2 sm:px-2">
                          {/* 대표 검사가 곧 스캔 대상이다 — 그보다 앞 차수의 스캔 대기는 「재검사로 대체」로 갈린다 */}
                          {s ? <Badge tone={STATUS_BADGE[termSessionLabel(s, rep?.id, acrossIds.get(c.childNo))].tone} size="sm">{STATUS_BADGE[termSessionLabel(s, rep?.id, acrossIds.get(c.childNo))].label}</Badge>
                            : <Badge tone="mute" size="sm">미실시</Badge>}
                          {/* 대표 검사 뒤에 그만둔 재검사가 있으면 접힌 행에도 알린다 — 줄을 바꿔 붙여 좁은 화면에서 칸이
                              넓어지지 않게 한다 */}
                          {!label && rep && latest && latest.id !== rep.id && (
                            <div className="mt-1"><Badge tone="rec" size="sm">{latest.attemptNo}차 미제출</Badge></div>
                          )}
                        </td>
                        <td className="hidden whitespace-nowrap px-1 py-2 sm:px-2 text-ink-soft md:table-cell">{s ? kstDate(s.startedAt) : ''}</td>
                        <td className="hidden whitespace-nowrap px-1 py-2 sm:px-2 text-right lg:table-cell">
                          {!label && retests && expandButton()}
                        </td>
                      </tr>
                    )
                    return [
                      row(rep, null, `c${c.childNo}`),
                      ...(expanded ? c.sessions.map(s => row(s, `${s.attemptNo}차`, s.id)) : []),
                    ]
                  })}
                </tbody>
              </table>
            </div>

            {addButton}
            {removedBlock}

            {/* 「표시 읽는 법」 범례는 두지 않는다 — 담당자 요청(2026-10-22, 사용자 전달) 원문 「담임교사가 기록지 다운 받으러 오는 페이지에
                결과 기준 점수가 보여서ㅜㅜ 8.04, 5.43처럼! 기준 점수는 삭제 … <표시 읽는 법>은 텍스트 삭제해도 될 것 같아」.
                「채점 전」 칸이 0점이 아니라는 것은 칸 글자가 직접 말한다. 관리자 화면의 범례는 그대로다. */}
          </section>
          <p className="mt-3 text-[12px] leading-relaxed text-ink-mute">
            {hasScan
              // 스캔 대기·채점 중이어도 읽기 채점이 끝났으면 받을 수 있다(A안) — 「채점 완료만」이라고 하면 틀린 말이 된다
              ? '체크 상자가 있는 검사는 내려받을 수 있어요. 쓰기가 채점 전이면 그 칸은 비어 나가요.'
              : '채점 완료된 검사만 내려받을 수 있어요.'}
            {' '}재검사가 있으면 ▸를 눌러 차수별로 고를 수 있어요.
            채점이 진행된 뒤 새로고침하면 반영돼요.
          </p>
        </>
      )}

      {/* 받을 사람을 눈으로 확인하고 한 번 더 누르게 한다 — 25장 병합은 서버가 몇 초를 쓰는 일이고,
          잘못 눌린 클릭 하나로 반 전체가 내려받아지면 안 된다(사용자 확정 2026-09-22, 담당자 회신 아님). */}
      <ConfirmDialog
        open={confirmMode !== null}
        title={confirmMode === 'all' ? '전체 결과지를 내려받을까요?' : '선택한 결과지를 내려받을까요?'}
        confirmLabel={pendingRows.length > 0 ? `${pickList.length}장 모두 받기` : `${pickList.length}장 내려받기`}
        onConfirm={() => void download(confirmMode === 'all' ? 'all' : 'picked')}
        // 쓰기 채점 전이 섞였을 때만 둘째 버튼 — 세 과제가 다 채점된 것만 받는다. 0장이면 버튼이 없다.
        secondary={pendingRows.length > 0 && completeIds.length > 0 ? {
          label: `완성된 ${completeIds.length}장만`,
          onClick: () => void download(confirmMode === 'all' ? 'all' : 'picked', completeIds),
        } : undefined}
        onClose={() => { setConfirmMode(null); if (autoPicked) { setPicked(new Set()); setAutoPicked(false) } }}>
        {/* 두 문장을 한 문단에 붙이면 「만드는 데 몇 / 초 걸려요」처럼 어정쩡하게 감긴다.
            한 줄에 한 가지만 말한다 — 위는 무엇을 받는지, 아래는 얼마나 걸리는지. */}
        <p className="mt-3 text-sm text-ink-soft">
          {pickList.length > pickKids
            ? <>아래 <b>{pickKids}명</b>의 결과지 <b>{pickList.length}장</b>을 <b>한 파일</b>로 만들어요.</>
            : <>아래 <b>{pickList.length}명</b>의 결과지를 <b>한 파일</b>로 만들어요.</>}
        </p>
        <p className="mt-1 text-[12.5px] text-ink-mute">{terms.length > 1 && `${view.label} 검사예요. `}만드는 데 몇 초 걸려요.</p>
        {/* 한 학급이 40명까지 간다 — 한 줄에 하나씩 쌓으면 스크롤만 길어져 누구를 받는지 안 보인다.
            좁은 화면은 2열, 넓으면 3열로 접어 한 화면에 최대한 담는다. 모달 안에서만 스크롤한다. */}
        <ul className="mt-3 grid max-h-64 grid-cols-2 gap-x-3 overflow-y-auto rounded-xl border border-line
          bg-well px-3.5 py-2.5 text-[13px] sm:grid-cols-3">
          {pickList.map((r, i) => (
            <li key={`${r.childNo}-${i}`} className="flex items-baseline gap-1.5 py-1">
              <span className="w-6 shrink-0 text-right tabular-nums text-ink-mute">{r.childNo}</span>
              <span className="truncate font-medium text-ink">{r.name}</span>
              {r.attempt && <Badge tone="blue" size="sm" className="shrink-0">{r.attempt}</Badge>}
            </li>
          ))}
        </ul>
        {pendingRows.length > 0 && (
          <div role="note" className="mt-3 rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-3">
            <p className="flex items-center gap-1.5 text-[13.5px] font-bold text-amber">
              <span aria-hidden className="flex h-4 w-4 items-center justify-center rounded-full bg-amber text-[11px] text-white">!</span>
              쓰기 채점 전 {pendingCount}
            </p>
            <ul className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {pendingRows.map(r => (
                <li key={r.id} className="rounded-lg border border-amber/30 bg-white px-2 py-0.5 text-[12.5px] font-bold text-ink">
                  {r.childNo}번 {r.name}{r.attempt && ` (${r.attempt})`}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-soft">
              이 {pendingCount}은 결과보고서의 <b>쓰기·최종결과 칸이 비어</b> 있어요. 채점이 끝나면 다시 받아 주세요.
            </p>
          </div>
        )}
        {/* 대체된 검사는 「다시 받아 주세요」 대상이 아니다 — 그 쓰기는 앞으로도 채점되지 않는다(2026-10-12 점검).
            어느 검사인지는 명단만 보고는 모르므로 이름과 차수를 함께 적는다. */}
        {replacedRows.length > 0 && (
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-soft">
            재검사로 대체된 검사({replacedRows.map(r => `${r.childNo}번 ${r.name}${r.attempt ? ` ${r.attempt}` : ''}`).join(', ')})는
            쓰기·최종결과 칸이 빈 채로 나가요.
          </p>
        )}
        {confirmMode === 'all' && summary && summary.downloadable < summary.tested && (
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-mute">
            채점이 끝나지 않은 검사는 빠져요.
          </p>
        )}
      </ConfirmDialog>

      {/* 다운로드 중에는 화면 전체를 덮는다 — 버튼 글자만 바꾸면 눌린 줄 모르고 다시 누른다
          (다른 화면과 같은 공용 오버레이). */}
      <LoadingOverlay show={downloading !== null} />
      {addOpen && (
        <AddStudentDialog token={token} nextNo={nextNo} onClose={() => setAddOpen(false)}
          onAdded={msg => { setAddOpen(false); setAddMsg(msg); void refetch() }} />
      )}
    </main>
  )
}
