// components/results/AddStudentDialog.tsx — 선생님 페이지 [학생 추가](체크리스트 3.14, 담당자 요청 2026-11-29 「명단 추가」).
// 전학생처럼 명단에 없는 학생을 넣으면 시작 화면 명단에 바로 나와 검사할 수 있다. 법정대리인 동의 확인은 필수다(신청 때 함께 올라온
// 아이와 같은 근거 — migration 009 consented_at). 규칙은 서버가 정한다(POST /api/results/<토큰>/roster — 있는 번호와 검사가 남은
// 뺀 번호는 받지 않는다).
'use client'
import { useState } from 'react'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { normBirth, toYymmdd } from '@/lib/birth'
import { TEACHER_EXPIRED } from '@/lib/format'
import { requestJson } from '@/lib/http'
import { validName } from '@/lib/validate'

const inputCls = 'mt-1.5 h-[48px] w-full rounded-xl border-[1.5px] border-line bg-well px-4 text-base outline-none transition focus:border-blue focus:bg-white focus:ring-[3.5px] focus:ring-blue/15'
const labelCls = 'text-[13px] font-bold text-ink-soft'

export function AddStudentDialog({ token, nextNo, onClose, onAdded }: {
  token: string
  /** 처음 채워 둘 번호 — 명단의 마지막 번호 다음 */
  nextNo: number
  onClose: () => void
  onAdded: (msg: string) => void
}) {
  const [no, setNo] = useState(String(nextNo))
  const [name, setName] = useState('')
  const [gender, setGender] = useState<'남' | '여' | null>(null)
  const [birth, setBirth] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const trapRef = useFocusTrap(true, () => { if (!busy) onClose() })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const childNo = Number(no)
    if (!Number.isInteger(childNo) || childNo < 1 || childNo > 99) return setErr('번호는 1~99로 입력해 주세요.')
    const cleanName = name.trim().replace(/\s+/g, ' ')
    if (!cleanName) return setErr('이름을 입력해 주세요.')
    if (!validName(cleanName)) return setErr('이름은 한글이나 영어로만 쓸 수 있어요.')
    if (!gender) return setErr('성별을 골라 주세요.')
    // 「190312」·「2019-03-12」·「2019.3.12」 모두 받는다 — 신청서 명단과 같은 해석(lib/birth normBirth)
    const iso = normBirth(birth)
    if (!iso) return setErr('생년월일을 확인해 주세요. (예: 190312 또는 2019-03-12)')
    if (!consent) return setErr('법정대리인 동의를 받은 학생만 추가할 수 있어요.')
    setBusy(true); setErr('')
    const r = await requestJson<{ ok: true }>(`/api/results/${token}/roster`, {
      body: { add: { childNo, name: cleanName, gender, birthYmd: toYymmdd(iso) }, consent: true },
    })
    setBusy(false)
    if (!r.ok) return setErr(r.status === 401 ? TEACHER_EXPIRED : r.error || '추가하지 못했어요. 잠시 후 다시 시도해 주세요.')
    onAdded(`${childNo}번 ${cleanName} 학생을 명단에 넣었어요. 검사하기 전에 [기록지 인쇄]로 이 학생의 쓰기 기록지도 뽑아 주세요.`)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-3 sm:p-6">
      <div ref={trapRef} role="dialog" aria-modal="true" aria-labelledby="add-title" className="w-full max-w-md rounded-[20px] bg-white p-6 shadow-xl">
      <form onSubmit={e => void submit(e)} noValidate>
        <h2 id="add-title" className="text-[18px] font-bold">학생 추가</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">명단에 없는 학생을 넣으면 바로 검사할 수 있어요.</p>
        <div className="mt-5 grid grid-cols-[5.5rem_1fr] gap-x-3">
          <label className={labelCls} htmlFor="add-no">번호</label>
          <label className={labelCls} htmlFor="add-name">이름</label>
          <input id="add-no" value={no} onChange={e => setNo(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric"
            className={`${inputCls} tabular-nums`} />
          <input id="add-name" value={name} onChange={e => setName(e.target.value)} maxLength={30} autoComplete="off" className={inputCls} />
        </div>
        <div className="mt-4 grid grid-cols-[5.5rem_1fr] gap-x-3">
          <span className={labelCls} id="add-gender">성별</span>
          <label className={labelCls} htmlFor="add-birth">생년월일</label>
          <div role="group" aria-labelledby="add-gender" className="mt-1.5 grid h-[48px] grid-cols-2 divide-x-[1.5px] divide-line overflow-hidden rounded-xl border-[1.5px] border-line">
            {(['남', '여'] as const).map(g => (
              <button key={g} type="button" aria-pressed={gender === g} onClick={() => setGender(g)}
                className={`text-[15px] font-bold transition ${gender === g ? 'bg-blue text-white' : 'bg-well text-ink-soft'}`}>{g}</button>
            ))}
          </div>
          <input id="add-birth" value={birth} onChange={e => setBirth(e.target.value)} maxLength={10} inputMode="numeric"
            placeholder="예: 190312" autoComplete="off" className={`${inputCls} tabular-nums`} />
        </div>
        <label className="mt-5 flex cursor-pointer items-start gap-2.5 rounded-xl border-[1.5px] border-line px-3 py-2.5">
          <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}
            className="mt-0.5 h-5 w-5 flex-none accent-[var(--color-blue)]" />
          <span className="text-[13px] font-bold leading-relaxed text-ink-soft">법정대리인 동의를 받은 학생이에요</span>
        </label>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-mute">검사하기 전에 이 학생의 쓰기 기록지도 한 장 뽑아 주세요.</p>
        {err && <p role="alert" className="mt-3 text-[13px] text-rec-deep">{err}</p>}
        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onClose} disabled={busy} className="btn-ghost h-[48px]">취소</button>
          <button type="submit" disabled={busy} className="btn-primary h-[48px]">{busy ? '넣는 중…' : '추가하기'}</button>
        </div>
      </form>
      </div>
    </div>
  )
}
