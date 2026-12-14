// components/teacher/TeacherHome.tsx — 선생님 페이지 본문(체크리스트 3.11·3.12·3.15). 배치는 설계 문서
// docs/superpowers/specs/2026-11-27-teacher-page-design.md(사용자 확정 2026-11-27, 담당자 확인 2026-11-29).
//  · 머리: 로고 + 「사용법 영상」(새 탭 /guide#teacher) · [비밀번호 바꾸기] · [나가기]
//  · 반 고르기: 이메일 하나에 반이 여럿이면(기초학습 담당) 반 단추
//  · 고른 반: 결과지 화면(ResultsView)을 선생님 모드로 — 검사 진행 네 단계, 판정 필터, 학생 추가. 반마다 서버가 내준 3시간 결과지
//    토큰으로 메일 링크와 같은 라우트를 쓴다(GET /api/teacher/classes).
//  · 맨 아래: 받아쓰기 문항(DictationSection — 학년·학기를 골라 보고 PDF로 받기, 담당자 확정 2026-12-08)
// [검사 실시]와 [나가기]는 로그아웃하고 `location.replace`로 떠난다 — 학생이 뒤로 가기로 이 화면(아동 실명·결과)을 다시 열지 않게.
// [검사 실시]는 확인 창으로 먼저 알린다(이 기기가 학생 화면으로 바뀐다, 다른 기기는 학급 코드로). 로그인 3시간이 끝나면 스스로
// 로그인 화면으로 가고, 한 탭에서 나가면 같은 기기의 다른 탭도 따라 닫힌다(storage 이벤트).
// 뒤로·앞으로 가기 캐시(bfcache)로 되살아난 화면은 새로고침해 서버가 로그인을 다시 확인하게 한다(체크리스트 3.15).
'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Blip } from '@/components/Blip'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { LoadingOverlay } from '@/components/LoadingOverlay'
import { Spinner } from '@/components/Spinner'
import { ResultsView } from '@/components/results/ResultsView'
import { DictationSection } from './DictationSection'
import { WritingSheetDialog, type SheetRosterChild } from '@/components/start/WritingSheetDialog'
import { gradeClassLabel } from '@/lib/format'
import { postJson, requestJson } from '@/lib/http'
import { loadState, saveClassCode } from '@/lib/survey-state'
import type { TeacherClass } from '@/lib/teacher'
import type { SheetLayout } from '@/lib/writing-sheet'

class AuthError extends Error {}

/** 기록지 인쇄 창 재료 — 시작 화면과 같은 코드 조회(POST /api/sessions/verify-code)가 준다 */
interface SheetData { roster: SheetRosterChild[]; sheet: { tag: string; layout: SheetLayout } }

/** 로그인 화면으로 — 뒤로 가기로 이 화면에 돌아오지 않게 기록을 바꿔 끼운다 */
const toLogin = () => location.replace('/teacher/login')
/** 시간이 다 돼 나간 경우 — 로그인 화면이 까닭을 알린다(자리로 돌아온 선생님이 빈 로그인 화면만 보지 않게) */
const toLoginExpired = () => location.replace('/teacher/login?expired=1')

/** 마지막으로 본 반 — 이 기기에서만 기억한다. 반이 여럿인 선생님이 [검사 실시]로 나갔다 다시 들어와도 그 반이 열리게 */
const PICK_KEY = 'kodys.teacher.class'
const loadPick = () => { try { return localStorage.getItem(PICK_KEY) } catch { return null } }
const savePick = (id: string) => { try { localStorage.setItem(PICK_KEY, id) } catch { /* 저장이 막힌 브라우저 — 첫 반이 열릴 뿐 */ } }

/** 한 탭에서 나가면 같은 기기의 다른 선생님 페이지 탭도 닫는다 — 학생이 탭만 바꿔 결과를 보지 않게(storage 이벤트는 다른 탭에만 간다) */
const LOGOUT_KEY = 'kodys.teacher.logout'
const announceLogout = () => { try { localStorage.setItem(LOGOUT_KEY, String(Date.now())) } catch { /* 다른 탭은 3시간 타이머로 닫힌다 */ } }

export function TeacherHome() {
  const { data, error, refetch } = useQuery({
    queryKey: ['teacher-classes'],
    queryFn: async () => {
      const r = await requestJson<{ email: string; expiresAt: number; classes: TeacherClass[] }>('/api/teacher/classes', { method: 'GET' })
      if (!r.ok) throw r.status === 401 ? new AuthError() : new Error(r.error)
      return r.data
    },
    retry: false,
    staleTime: 0,
  })
  const [pick, setPick] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  /** 기록지 인쇄 창 재료를 받는 중 — 학급 조회가 1~2초 걸린다. 누른 줄 모르고 다시 누르지 않게 화면을 덮는다 */
  const [sheetLoading, setSheetLoading] = useState(false)
  /** [검사 실시] 확인 창을 연 반 — 이 기기가 학생 화면으로 바뀌고 선생님 페이지는 닫힌다는 것을 먼저 알린다 */
  const [runFor, setRunFor] = useState<TeacherClass | null>(null)
  const [sheet, setSheet] = useState<SheetData | null>(null)
  const [sheetErr, setSheetErr] = useState('')

  // 만료 안내는 화면을 한 번이라도 연 뒤(data가 있음)에만 — 처음 401은 로그인한 적 없는 방문일 수 있다(쿠키는 3시간 뒤 사라져 서버도 둘을 못 가른다)
  useEffect(() => { if (error instanceof AuthError) (data ? toLoginExpired : toLogin)() }, [error, data])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage는 마운트 뒤에만 읽는다(서버 렌더에는 없다)
  useEffect(() => { setPick(loadPick()) }, [])
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) location.reload() }
    // 다른 탭에서 [나가기]·[검사 실시]를 눌렀다
    const onStorage = (e: StorageEvent) => { if (e.key === LOGOUT_KEY) toLogin() }
    addEventListener('pageshow', onShow)
    addEventListener('storage', onStorage)
    return () => { removeEventListener('pageshow', onShow); removeEventListener('storage', onStorage) }
  }, [])
  // 로그인 3시간이 끝나는 시각에 스스로 로그인 화면으로 간다 — [나가기]를 잊고 자리를 비운 교실 PC에 아동 실명과 판정이 열린 채
  // 남지 않게(서버는 그 뒤 요청을 거절하지만 화면은 그대로 보였다). 잠자기에서 깨어나 타이머가 늦는 경우는 탭으로 돌아올 때 확인한다
  const expiresAt = data?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const check = () => { if (Date.now() >= expiresAt) toLoginExpired() }
    const t = setTimeout(toLoginExpired, Math.max(0, expiresAt - Date.now()))
    document.addEventListener('visibilitychange', check)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', check) }
  }, [expiresAt])

  async function leave(then: () => void) {
    setLeaving(true)
    await postJson('/api/teacher/logout')  // 실패해도 떠난다 — 출입증은 3시간 뒤 끝나고, 쿠키는 이 기기에만 있다
    announceLogout()
    then()
  }

  /** [검사 실시] — 시작 화면은 마지막 학급 코드를 기억해 바로 명단을 연다(app/page.tsx). 그 자리에 이 반 코드를 넣고 로그아웃해 보낸다.
   *  단 이 기기에 멈춰 둔 검사가 있으면 코드를 덮어쓰지 않는다 — 시작 화면의 「진행 중인 검사」 안내가 그 기억된 코드로 학급을
   *  가리므로, 덮으면 다른 반의 같은 번호 아이를 「이어서 하기」 대상으로 잘못 보인다. 그때는 코드를 직접 입력한다 */
  function run(c: TeacherClass) {
    if (!loadState()) saveClassCode(c.code)
    void leave(() => location.replace('/'))
  }

  if (error && !(error instanceof AuthError)) return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Blip variant="idle" className="h-24 w-[100px]" />
      <h1 className="text-xl font-bold">반 목록을 불러오지 못했어요</h1>
      <p className="text-sm text-ink-soft">잠시 후 다시 시도해 주세요.</p>
      <button type="button" onClick={() => void refetch()} className="cta mt-2 max-w-60">다시 시도</button>
    </main>
  )
  if (!data) return <main className="flex min-h-dvh items-center justify-center"><Spinner className="h-8 w-8 text-blue" /></main>

  const { classes } = data
  const cls = classes.find(c => c.id === pick) ?? classes[0] ?? null
  // 학교나 학년도가 섞이면 반 단추에 함께 적는다 — 「1-2」만으로는 어느 학교·어느 해 반인지 모른다
  const manySchools = new Set(classes.map(c => c.schoolName)).size > 1
  const manyYears = new Set(classes.map(c => c.schoolYear)).size > 1

  async function openSheet(c: TeacherClass) {
    setSheetErr(''); setSheetLoading(true)
    const r = await postJson<SheetData>('/api/sessions/verify-code', { code: c.code }, '기록지를 불러오지 못했어요. 다시 시도해 주세요.')
    setSheetLoading(false)
    if (!r.ok || !r.data.sheet) { setSheetErr(r.ok ? '기록지를 불러오지 못했어요. 다시 시도해 주세요.' : r.error); return }
    setSheet({ roster: r.data.roster.map(x => ({ childNo: x.childNo, name: x.name, writing: x.writing })), sheet: r.data.sheet })
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-4xl flex-col px-4 pb-6 pt-8 sm:px-6">
      <header className="flex items-center gap-2">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">KODYS 선생님</span>
        <nav aria-label="계정" className="ml-auto flex items-center gap-1.5">
          {/* 사용법 영상 — 담당자 제안(2026-12-13 사용자 전달), 사용자 확정(같은 날). 새 탭: 이 화면(로그인 3시간)을 떠나지 않게.
              옆 링크와 달리 파란 글자 — 처음 온 선생님이 찾아야 하는 길이라 회색 사이에서 눈에 띄게(2026-12-14) */}
          <a href="/guide#teacher" target="_blank" rel="noopener noreferrer" className="rounded-lg px-2.5 py-2 text-[13px] font-bold text-blue transition hover:bg-white">사용법 영상</a>
          <Link href="/teacher/password" className="rounded-lg px-2.5 py-2 text-[13px] font-bold text-ink-soft transition hover:bg-white">비밀번호 바꾸기</Link>
          <button type="button" onClick={() => void leave(toLogin)} className="btn-ghost h-9 px-3.5 text-[13px]">나가기</button>
        </nav>
      </header>

      {classes.length > 1 && (
        <div role="group" aria-label="반 고르기" className="mt-6 flex flex-wrap items-center gap-2">
          {classes.map(c => {
            const on = c.id === cls?.id
            return (
              <button key={c.id} type="button" aria-pressed={on} onClick={() => { setPick(c.id); savePick(c.id); setSheetErr('') }}
                className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] font-bold transition ${
                  on ? 'bg-blue text-white' : 'border-[1.5px] border-line bg-white text-ink-soft hover:border-blue'}`}>
                {manySchools && `${c.schoolName} `}{gradeClassLabel(c.grade, c.classNo)}
                {manyYears && <span className={`text-[12.5px] font-medium ${on ? 'text-white/80' : 'text-ink-mute'}`}>{c.schoolYear}학년도</span>}
              </button>
            )
          })}
        </div>
      )}

      {!cls ? (
        <section className="card mt-8 p-8 text-center">
          <p className="text-[15px] font-bold">아직 승인된 반이 없어요</p>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">신청이 승인되면 여기에 나와요. 승인 안내는 메일로도 보내 드려요.</p>
        </section>
      ) : (
        <>
          {sheetErr && <p role="alert" className="mt-4 rounded-xl border border-rec/30 bg-rec/5 px-4 py-3 text-[13px] text-rec-deep">{sheetErr}</p>}
          {/* 반을 바꾸면 화면 상태(고른 장·필터·펼친 줄)를 새로 — key로 다시 만든다 */}
          <ResultsView key={cls.id} token={cls.token}
            teacher={{
              code: cls.code, past: cls.past,
              onPrint: () => void openSheet(cls),
              onRun: () => setRunFor(cls),
              onExpired: toLoginExpired,
            }} />
          {/* 받아쓰기 문항은 반이 아니라 계정에 딸린다(볼 수 있는 학년은 맡은 반들로 정한다) — 반을 바꿔도 그대로 */}
          <DictationSection onExpired={toLoginExpired} />
        </>
      )}

      {sheet && cls && (
        <WritingSheetDialog onClose={() => setSheet(null)}
          cls={{ schoolName: cls.schoolName, grade: cls.grade, classNo: cls.classNo }}
          tag={sheet.sheet.tag} layout={sheet.sheet.layout} roster={sheet.roster} />
      )}
      <ConfirmDialog open={runFor !== null && !leaving}
        title="이 기기에서 검사를 시작할까요?"
        confirmLabel="이 기기에서 시작" cancelLabel="취소"
        onConfirm={() => { if (runFor) run(runFor) }} onClose={() => setRunFor(null)}>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          선생님 페이지는 닫히고(로그아웃) 이 화면이 학생 검사 화면으로 바뀌어요. 다시 들어오려면 비밀번호가 필요해요.
        </p>
        {runFor && (
          <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">
            태블릿 같은 다른 기기에서 검사하려면 그 기기의 검사 주소에서 학급 코드{' '}
            <b className="tracking-wider text-ink" translate="no">{runFor.code}</b>를 입력하세요.
          </p>
        )}
      </ConfirmDialog>
      <LoadingOverlay show={leaving || sheetLoading} />
    </main>
  )
}
