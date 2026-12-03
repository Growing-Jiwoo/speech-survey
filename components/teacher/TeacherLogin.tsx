// components/teacher/TeacherLogin.tsx — 선생님 로그인(체크리스트 3.9). 아이디는 신청할 때 적은 이메일이다.
// 「처음 오셨거나 비밀번호를 잊으셨나요?」는 같은 화면에서 이메일만 받아 [비밀번호 정하기] 링크를 보낸다 — 이미 승인된 반의 선생님도
// 이 길로 처음 들어온다(일괄 발송 안 함, 담당자 확인 2026-11-29). 보냈다는 안내는 등록 여부와 상관없이 같다(서버도 같은 응답).
'use client'
import { useEffect, useState } from 'react'
import { LoadingOverlay } from '@/components/LoadingOverlay'
import { Spinner } from '@/components/Spinner'
import { TEACHER_EXPIRED } from '@/lib/format'
import { postJson, requestJson } from '@/lib/http'
import { HangulHint, inputCls, labelCls, ShowPassword, TeacherShell } from './ui'

export function TeacherLogin() {
  const [mode, setMode] = useState<'login' | 'link'>('login')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  const [showPw, setShowPw] = useState(false)
  /** 이미 로그인돼 있는지 묻는 중 — 즐겨찾기로 로그인 화면을 연 선생님은 다시 치지 않고 바로 들어간다 */
  const [checking, setChecking] = useState(true)
  /** 로그인 시간이 다 돼 선생님 페이지가 보낸 경우(?expired=1) — 정적 화면이라 주소는 마운트 뒤에 읽는다 */
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    void requestJson('/api/teacher/classes', { method: 'GET' }).then(r => {
      if (r.ok) return location.replace('/teacher')
      setExpired(new URLSearchParams(location.search).has('expired'))
      setChecking(false)
    })
  }, [])

  async function login(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!email.trim() || !pw) return setErr('이메일과 비밀번호를 입력해 주세요.')
    setBusy(true); setErr('')
    const r = await postJson('/api/teacher/login', { email, password: pw }, '로그인하지 못했어요. 다시 시도해 주세요.')
    if (r.ok) { location.replace('/teacher'); return }
    setBusy(false); setErr(r.error)
  }

  async function requestLink(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!email.trim()) return setErr('이메일을 입력해 주세요.')
    setBusy(true); setErr('')
    const r = await postJson('/api/teacher/link', { email }, '보내지 못했어요. 다시 시도해 주세요.')
    setBusy(false)
    if (r.ok) setSent(true); else setErr(r.error)
  }

  if (checking) return <main className="flex min-h-dvh items-center justify-center"><Spinner className="h-8 w-8 text-blue" /></main>

  if (mode === 'link') return (
    <TeacherShell title="비밀번호 정하기" lead="신청할 때 적으신 이메일로 비밀번호를 정하는 링크를 보내 드려요.">
      {sent ? (
        <section className="card p-5 text-center" role="status">
          <p className="text-[15px] font-bold">메일을 보냈어요</p>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">
            등록된 이메일이면 몇 분 안에 <b className="text-ink">[비밀번호 정하기]</b> 메일이 와요.<br />
            받은 편지함에 없으면 스팸함도 확인해 주세요.<br />
            {/* 신청만 하고 승인 전이면 등록된 반이 없어 메일이 가지 않는다 — 그 까닭을 말해 둔다 */}
            <span className="text-ink-mute">신청이 승인되기 전에는 메일이 가지 않아요.</span>
          </p>
          <button type="button" onClick={() => { setMode('login'); setSent(false); setErr('') }} className="btn-outline mt-5 h-[46px] w-full">로그인으로 돌아가기</button>
        </section>
      ) : (
        <form className="card p-5" onSubmit={e => void requestLink(e)} noValidate>
          <label className={labelCls} htmlFor="t-email">이메일</label>
          <input id="t-email" type="email" autoComplete="email" spellCheck={false} value={email} onChange={e => setEmail(e.target.value)}
            disabled={busy} className={inputCls} />
          <HangulHint value={email} />
          {err && <p role="alert" className="mt-2 text-sm text-rec-deep">{err}</p>}
          <button type="submit" disabled={busy} className="cta mt-5">링크 받기</button>
          <button type="button" onClick={() => { setMode('login'); setErr('') }} className="mt-3 w-full text-center text-[13px] font-bold text-ink-soft">로그인으로 돌아가기</button>
        </form>
      )}
      <LoadingOverlay show={busy} />
    </TeacherShell>
  )

  return (
    <TeacherShell title="선생님 페이지" lead="신청할 때 적으신 이메일로 들어와요.">
      {expired && (
        <p role="status" className="mb-3 rounded-xl border border-line bg-well px-4 py-3 text-center text-[13px] leading-relaxed text-ink-soft">
          {TEACHER_EXPIRED}<br />학생 정보를 지키려고 로그인하고 3시간이 지나면 자동으로 나가요.
        </p>
      )}
      <form className="card p-5" onSubmit={e => void login(e)} noValidate>
        <label className={labelCls} htmlFor="t-email">이메일</label>
        <input id="t-email" type="email" name="email" autoComplete="username" spellCheck={false} value={email}
          onChange={e => setEmail(e.target.value)} disabled={busy} className={inputCls} />
        <HangulHint value={email} />
        <label className={`${labelCls} mt-4`} htmlFor="t-pw">비밀번호</label>
        <input id="t-pw" type={showPw ? 'text' : 'password'} name="password" autoComplete="current-password" value={pw}
          onChange={e => setPw(e.target.value)} disabled={busy} className={inputCls} />
        <HangulHint value={pw} />
        <ShowPassword on={showPw} onChange={setShowPw} />
        {err && <p role="alert" className="mt-2 whitespace-pre-line text-sm text-rec-deep">{err}</p>}
        <button type="submit" disabled={busy} className="cta mt-5">들어가기</button>
        <div className="mt-4 text-center">
          <button type="button" onClick={() => { setMode('link'); setErr('') }}
            className="text-[13px] font-bold text-blue underline underline-offset-2">처음 오셨거나 비밀번호를 잊으셨나요?</button>
        </div>
      </form>
      <p className="mt-4 text-center text-[12px] leading-relaxed text-ink-mute">학생과 함께 쓰는 컴퓨터에서는 비밀번호 저장을 누르지 마세요.</p>
      <LoadingOverlay show={busy} />
    </TeacherShell>
  )
}
