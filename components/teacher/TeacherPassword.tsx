// components/teacher/TeacherPassword.tsx — 비밀번호 정하기·바꾸기(체크리스트 3.10).
//  · 주소에 `?t=`가 있으면 메일 링크로 온 것 — 링크가 쓸 수 있는지 먼저 묻고(소진하지 않는다) 새 비밀번호를 받는다. 저장하면 바로 들어간다.
//  · 없으면 로그인한 선생님의 [비밀번호 바꾸기] — 지금 비밀번호를 한 번 더 받는다.
'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { LoadingOverlay } from '@/components/LoadingOverlay'
import { Spinner } from '@/components/Spinner'
import { postJson, requestJson } from '@/lib/http'
import { TEACHER_PW_MIN } from '@/lib/schema'
import { HangulHint, inputCls, labelCls, ShowPassword, TeacherShell } from './ui'

type Link_ = { email: string; purpose: 'setup' | 'reset' }

export function TeacherPassword() {
  /** undefined = 아직 주소를 읽지 않음, null = 링크 없이 온 [비밀번호 바꾸기] */
  const [token, setToken] = useState<string | null | undefined>(undefined)
  /** bad = 만료·이미 씀(410), retry = 연결·서버 오류(링크는 멀쩡할 수 있다 — 버리고 새로 받게 하지 않는다) */
  const [info, setInfo] = useState<Link_ | 'bad' | 'retry' | null>(null)
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const pwType = showPw ? 'text' : 'password'

  useEffect(() => {
    const t = new URLSearchParams(location.search).get('t')
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 주소는 마운트 뒤에만 읽을 수 있다(서버 렌더에는 없다)
    setToken(t)
    if (!t) return
    void lookup(t)
  }, [])

  function lookup(t: string) {
    setInfo(null)
    return requestJson<Link_>(`/api/teacher/password?t=${encodeURIComponent(t)}`, { method: 'GET' })
      .then(r => setInfo(r.ok ? r.data : r.status === 410 ? 'bad' : 'retry'))
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (token === null && !current) return setErr('지금 비밀번호를 입력해 주세요.')
    if (pw.length < TEACHER_PW_MIN) return setErr(`비밀번호는 ${TEACHER_PW_MIN}자 이상으로 정해 주세요.`)
    if (pw !== again) return setErr('두 칸의 비밀번호가 같지 않아요.')
    setBusy(true); setErr('')
    const r = token
      ? await postJson('/api/teacher/password', { token, password: pw }, '저장하지 못했어요. 다시 시도해 주세요.')
      : await postJson('/api/teacher/password/change', { current, password: pw }, '바꾸지 못했어요. 다시 시도해 주세요.')
    if (r.ok) {
      if (token) { location.replace('/teacher'); return }
      setBusy(false); setDone(true); return
    }
    // 바꾸기 화면을 로그인 없이(또는 3시간이 지나) 열었다 — 로그인부터
    if (!token && r.status === 401) { location.replace('/teacher/login'); return }
    setBusy(false); setErr(r.error)
    if (r.status === 410) setInfo('bad')
  }

  if (token === undefined || (token && info === null)) return (
    <main className="flex min-h-dvh items-center justify-center"><Spinner className="h-8 w-8 text-blue" /></main>
  )

  if (token && info === 'bad') return (
    <TeacherShell title="링크를 쓸 수 없어요" lead={<>링크가 만료됐거나 이미 쓴 링크예요.<br />로그인 화면에서 「처음 오셨거나 비밀번호를 잊으셨나요?」를 눌러 다시 받아 주세요.</>}>
      <Link href="/teacher/login" className="cta">로그인 화면으로 가기</Link>
    </TeacherShell>
  )

  if (token && info === 'retry') return (
    <TeacherShell title="링크를 확인하지 못했어요" lead="연결이 잠시 불안정했을 수 있어요. 이 링크는 아직 쓸 수 있을 수 있어요.">
      <button type="button" onClick={() => void lookup(token)} className="cta">다시 시도</button>
    </TeacherShell>
  )

  if (done) return (
    <TeacherShell title="비밀번호를 바꿨어요" lead="다른 기기에서 들어가 있던 선생님 페이지는 다시 로그인해야 해요.">
      <Link href="/teacher" className="cta">선생님 페이지로 돌아가기</Link>
    </TeacherShell>
  )

  const link = token && info && typeof info === 'object' ? info : null
  return (
    <TeacherShell title={link ? '비밀번호 정하기' : '비밀번호 바꾸기'}
      lead={link ? <><b className="text-ink">{link.email}</b><br />이 이메일로 들어올 때 쓸 비밀번호예요.</> : undefined}>
      <form className="card p-5" onSubmit={e => void save(e)} noValidate>
        {/* 비밀번호 관리자가 어느 계정의 비밀번호인지 알게 아이디를 숨겨 둔다 */}
        {link && <input type="email" name="username" autoComplete="username" value={link.email} readOnly hidden />}
        {!link && (
          <>
            <label className={labelCls} htmlFor="p-cur">지금 비밀번호</label>
            <input id="p-cur" type={pwType} autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)}
              disabled={busy} className={`${inputCls} mb-4`} />
          </>
        )}
        <label className={labelCls} htmlFor="p-new">새 비밀번호</label>
        <input id="p-new" type={pwType} autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} disabled={busy} className={inputCls} />
        <p className="mt-1.5 text-[12px] text-ink-mute">{TEACHER_PW_MIN}자 이상으로 정해 주세요.</p>
        <label className={`${labelCls} mt-4`} htmlFor="p-again">새 비밀번호 확인</label>
        <input id="p-again" type={pwType} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} disabled={busy} className={inputCls} />
        <HangulHint value={current + pw + again} />
        <ShowPassword on={showPw} onChange={setShowPw} />
        {err && <p role="alert" className="mt-2 text-sm text-rec-deep">{err}</p>}
        <button type="submit" disabled={busy} className="cta mt-5">{link ? '저장하고 들어가기' : '바꾸기'}</button>
        {!link && <Link href="/teacher" className="mt-3 block text-center text-[13px] font-bold text-ink-soft">취소</Link>}
      </form>
      <LoadingOverlay show={busy} />
    </TeacherShell>
  )
}
