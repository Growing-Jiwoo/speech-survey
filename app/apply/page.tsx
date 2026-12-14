// app/apply/page.tsx — 교사 신청 화면(공개). 학급 정보 + 명단 + 동의 → POST /api/apply.
// 「신청하는 선생님」이 담임이면 한 반(학년·반 선택 + 명단 하나), 기초학습 담당이면 여러 반(BatchRoster — 명단을 반별로 나눠 반마다
// 학급 코드를 만든다)이다(체크리스트 3.17 — 담당자 요청 2026-11-29).
// 관리자 직접 발급(/admin/codes)과 달리 **이메일이 필수**다 — 접수는 pending 코드만 만들고,
// 승인 메일이 교사에게 코드가 닿는 유일한 경로다(스펙: 승인이 실제 관문이어야 한다).
'use client'
import { useEffect, useState } from 'react'
import { Blip } from '@/components/Blip'
import { LoadingOverlay } from '@/components/LoadingOverlay'
import { BatchRoster, type ClassRoster } from '@/components/apply/BatchRoster'
import { RosterEditor } from '@/components/apply/RosterEditor'
import { SchoolPicker, type SelectedSchool } from '@/components/SchoolPicker'
import { Select } from '@/components/Select'
import { useFileDropGuard } from '@/hooks/useFileDropGuard'
import { APPLY_CHECKS, CONSENT_NOTICE, SURVEY_NOTICE } from '@/lib/consent'
import { APPLY_GRADE_OPTIONS, CLASS_OPTIONS, gradeNotice, termOf } from '@/lib/format'
import { postJson } from '@/lib/http'
import type { RosterChild } from '@/lib/roster'
import { validEmail, validName, validPhone } from '@/lib/validate'

const inputCls = 'mt-1.5 h-[50px] w-full rounded-xl border-[1.5px] border-line bg-well px-4 text-[15px] outline-none transition focus:border-blue focus:bg-white'
const labelCls = 'mt-4 block text-[13px] font-bold text-ink-soft'

export default function ApplyPage() {
  /** 신청하는 선생님 — 담임(한 반) / 기초학습 담당(여러 반) */
  const [role, setRole] = useState<'homeroom' | 'basic'>('homeroom')
  /** 기초학습 담당의 반 목록 — 다 맞을 때만 배열(BatchRoster가 유효성을 소유한다) */
  const [classes, setClasses] = useState<ClassRoster[] | null>(null)
  const [school, setSchool] = useState<SelectedSchool | null>(null)
  // 학년은 빈칸에서 시작한다 — 종전 기본값 「1학년」은 2학년 담임이 지나치면 그대로 접수돼 학급 전체가
  // 1학년 검사지로 검사된다(학년이 문항 구성을 정한다). 옆의 반 칸처럼 직접 고르게 한다.
  const [grade, setGrade] = useState('')
  const [classNo, setClassNo] = useState('')
  const [teacherName, setTeacherName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  // 이메일 확인칸 — 오타는 승인 메일이 안 와서 코드를 못 받는 시점에 걸리지만, 그때는 이미 담당자 손을
  // 타야 한다. 입력 순간에 잡는 게 싸다(사용자 확정 2026-09-22). 서버 스키마는 그대로(클라이언트만).
  const [emailConfirm, setEmailConfirm] = useState('')
  // 명단 유효성은 RosterEditor가 전부 소유한다 — 확정 명단일 때만 배열이 온다.
  const [roster, setRoster] = useState<RosterChild[] | null>(null)
  const [checks, setChecks] = useState([false, false, false])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  // 명단 상자 밖에 파일을 떨어뜨리면 브라우저가 그 파일을 열어 이 화면을 떠난다 — 학교·명단 입력이 통째로
  // 사라진다(2026-10-12 점검). 상자 안의 drop은 RosterEditor가 받는다.
  useFileDropGuard()

  const cleanTeacher = teacherName.trim().replace(/\s+/g, ' ')
  const cleanPhone = phone.trim()
  // 대소문자는 비교하지 않는다 — 서버가 소문자로 저장하고(lib/schema requiredEmail) 로그인도 소문자로 찾는다. 한쪽만 대문자로 쳐도 같은 주소다
  const cleanEmail = email.trim().toLowerCase()
  const cleanEmailConfirm = emailConfirm.trim().toLowerCase()
  const allChecked = checks.every(Boolean)
  const basic = role === 'basic'
  // 1~2월(한국 시각)이면 지금 학년도(앞 해) — 신청서 안내용. 3~12월은 null(안내 없음). 이 화면은 빌드 때 미리 그려지므로
  // 날짜는 마운트 뒤에 읽는다(빌드한 날의 날짜가 박히지 않게)
  const [yearEnd, setYearEnd] = useState<number | null>(null)
  useEffect(() => {
    const now = new Date()
    const year = termOf(now.toISOString()).year
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 날짜는 브라우저에서만 읽는다(위 주석)
    setYearEnd(year < new Date(now.getTime() + 9 * 3600_000).getUTCFullYear() ? year : null)
  }, [])
  const filled = school !== null && cleanTeacher !== '' && cleanEmail !== '' && cleanEmailConfirm !== '' && allChecked
    && (basic ? classes !== null : grade !== '' && classNo !== '' && roster !== null)
  // 3학년 이상 안내 — 담임은 고른 학년, 기초학습 담당은 명단의 반 중 가장 높은 학년으로(lib/format gradeNotice)
  const notice = gradeNotice(basic ? Math.max(0, ...(classes ?? []).map(c => c.grade)) : Number(grade))

  /** [신청하기] — 서버 스키마(applySchema)와 같은 규칙으로 선검증한 뒤 접수한다.
   *  성공 분기에서는 busy를 풀지 않는다(app/page.tsx의 begin()과 같은 이유) — 접수 완료
   *  화면으로 바뀌기 전에 버튼이 다시 살아나면 느린 기기에서 연타로 pending 코드가
   *  두 개 생기고, 관리자가 같은 학급을 두 번 승인하게 된다. */
  async function submit() {
    if (!school) { setErr('학교를 선택해 주세요.'); return }
    if (!basic && grade === '') { setErr('학년을 선택해 주세요.'); return }
    if (!basic && classNo === '') { setErr('반을 선택해 주세요.'); return }
    if (!validName(cleanTeacher)) { setErr('선생님 성함은 한글이나 영어로만 쓸 수 있어요.'); return }
    if (!validEmail(cleanEmail)) { setErr('이메일 형식을 확인해 주세요. (예: name@example.com)'); return }
    if (cleanEmail !== cleanEmailConfirm) { setErr('이메일이 서로 달라요. 다시 확인해 주세요.'); return }
    if (cleanPhone && !validPhone(cleanPhone)) { setErr('전화번호 형식으로 입력해 주세요. (예: 01012345678)'); return }
    if (basic ? !classes : !roster) { setErr(basic ? '반마다 학년·반과 명단을 확인해 주세요.' : '학급 명단을 확인해 주세요.'); return }
    if (!allChecked) { setErr('검사 안내를 읽고 동의 항목 3개에 모두 체크해 주세요.'); return }

    setErr(''); setBusy(true)
    const r = await postJson('/api/apply', {
      region: school.region, schoolId: school.schoolId, schoolName: school.schoolName,
      teacherName: cleanTeacher, teacherPhone: cleanPhone, teacherEmail: cleanEmail,
      role,
      classes: basic ? classes : [{ grade: Number(grade), classNo: Number(classNo), roster }],
    }, '신청을 접수하지 못했어요. 다시 시도해 주세요.')
    if (!r.ok) { setBusy(false); setErr(r.error); return }
    setDone(true)
  }

  // 접수 완료 화면. **학급 코드를 보여주지 않는다** — 라우트가 코드를 응답에 넣지 않고,
  // 여기서 코드를 보여주면 승인이 관문 역할을 잃는다(app/api/apply/route.ts 첫 주석).
  if (done) return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center p-6">
      <Blip variant="logo" className="h-14 w-14" />
      <h1 className="mt-6 text-xl font-bold">신청이 접수됐어요.</h1>
      {/* 종전은 「접수됐어요」(해요체)와 「보내드립니다」(합니다체)가 한 화면에 섞여 있었다. */}
      <p className="mt-3 text-center text-sm leading-relaxed text-ink-soft">
        담당자가 명단을 확인한 뒤 {basic ? '반마다 학급 코드를' : '학급 코드를'} 보내드려요.<br />
        처음 신청하셨다면 선생님 페이지 비밀번호를 정하는 링크도 함께 보내드려요.<br />
        <b className="text-ink">{cleanEmail}</b> 메일함을 확인해 주세요.
      </p>
      <p className="mt-6 text-center text-[12px] leading-relaxed text-ink-mute">
        승인까지 며칠 걸릴 수 있어요.<br />
        메일이 오지 않으면 스팸함도 확인해 주세요.<br />
        학급 코드는 메일로만 보내드리니 받으신 메일을 보관해 주세요.
      </p>
    </main>
  )

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col p-6 pt-10">
      {/* 검사명은 정식 명칭으로 — 담당자 확정(2026-09-21). 「읽기 검사」만으로는 어떤 검사인지
          특정되지 않아, 교사가 받은 안내 공문·검사지(KODYS)와 이 화면을 대조할 근거가 없었다.
          좁은 폭에서 영문 풀네임이 줄바꿈되므로 약어와 풀네임을 별도 줄로 둔다. */}
      <div className="flex items-center gap-2 self-center">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">
          KODYS <span className="font-normal text-ink-mute">(Korean Dyslexia Screening Test)</span>
        </span>
      </div>
      <h1 className="mt-10 self-center text-2xl font-bold">선별검사 신청</h1>
      {/* 검사 설명 한 줄은 뺀다 — 담당자 확정(2026-09-21). 승인 메일이 검사 안내를 담기로 해
          이 화면은 **무엇을 입력해야 하는지**만 말한다(안내 4줄은 아래 「검사 안내 및 동의」에
          그대로 있다 — 「위 검사 안내를 확인했습니다」 체크가 가리키는 실체이므로 지우면 안 된다). */}
      <p className="mt-3 self-center text-center text-sm leading-relaxed text-ink-soft">
        아래 정보를 채워 주시면 담당자가 확인한 뒤<br />
        학급 코드와 실시 방법을 메일로 보내드려요.
      </p>
      {/* 신청 방법 영상 — 담당자 제안(2026-12-13 사용자 전달), 사용자 확정(같은 날). 새 탭: 쓰던 신청서를 잃지 않게 */}
      <a href="/guide#apply" target="_blank" rel="noopener noreferrer"
        className="mt-2 self-center text-[13px] font-bold text-blue underline underline-offset-2">신청 방법 영상 보기</a>

      {/* 자동완성은 끈다 — app/page.tsx와 같은 이유(개인 기기에서 남의 칸에 제안되는 것 방지).
          접수는 [신청하기]로만 한다 — 그 버튼이 submit이면 아무 칸에서나 Enter 한 번에 신청이 접수됐다(2026-10-12
          점검: 이메일·날짜 칸에서 Enter). 폼에 submit 버튼이 없고 글자 칸이 여럿이면 브라우저는 Enter로 폼을 보내지
          않는다(HTML 암묵 제출 규칙) — 키를 가로채지 않으니 한글 입력 중의 Enter도 건드리지 않는다. */}
      <form className="mt-8 w-full" autoComplete="off" onSubmit={e => e.preventDefault()}>
        <section className="card p-5">
          <h2 className="text-[15px] font-bold">학교와 선생님 정보</h2>
          {/* 기초학습 담당은 여러 반을 한 번에 신청한다 — 학년·반은 명단에서 받는다(담당자 요청 2026-11-29) */}
          <span className="mt-4 block text-[13px] font-bold text-ink-soft" id="ap-role">신청하는 선생님</span>
          <div role="radiogroup" aria-labelledby="ap-role" className="mt-1.5 grid h-[50px] grid-cols-2 divide-x-[1.5px] divide-line overflow-hidden rounded-xl border-[1.5px] border-line">
            {([['homeroom', '담임'], ['basic', '기초학습 담당']] as const).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={role === v}
                // 두 편집기는 함께 살아 있다(아래) — 잘못 눌렀다 돌아와도 올린 명단이 그대로다. 접수는 고른 쪽 명단만 보낸다
                onClick={() => setRole(v)}
                className={`text-[15px] font-bold transition ${role === v ? 'bg-blue text-white' : 'bg-well text-ink-soft'}`}>{label}</button>
            ))}
          </div>
          {basic && (
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink-mute">맡은 여러 반을 한 번에 신청해요. 학년과 반은 아래 명단에서 받아요.</p>
          )}
          {/* 1~2월 신청은 지금 학년도 반으로 등록되고 3월 1일부터 새 검사가 막힌다(migration 012) — 새 학년도 반을 미리 신청하지 않게 알린다 */}
          {yearEnd !== null && (
            <p role="note" className="mt-2.5 rounded-[14px] border border-amber/40 bg-amber/10 p-3 text-[13px] leading-relaxed text-amber">
              지금 신청하시는 반은 {yearEnd}학년도 반으로 등록돼 2월 말까지 검사할 수 있어요. 3월부터 검사할 새 학년도 반은 3월에 신청해 주세요.
            </p>
          )}
          <label className="mt-4 block text-[13px] font-bold text-ink-soft">학교명</label>
          <SchoolPicker value={school} onSelect={setSchool} />
          {!basic && <div className="flex gap-2.5">
            <div className="flex-1">
              <label className={labelCls} htmlFor="ap-grade">학년</label>
              <div className="mt-1.5">
                <Select id="ap-grade" ariaLabel="학년" placeholder="학년 선택" value={grade} onChange={setGrade}
                  options={APPLY_GRADE_OPTIONS} />
              </div>
            </div>
            <div className="flex-1">
              <label className={labelCls} htmlFor="ap-class">반</label>
              <div className="mt-1.5">
                <Select id="ap-class" ariaLabel="반" placeholder="반 선택" value={classNo}
                  onChange={setClassNo} options={CLASS_OPTIONS} />
              </div>
            </div>
          </div>}
          {/* 3학년 이상이면 2학년 기준으로 판정된다는 안내 — 신청서에서만 보인다(lib/format gradeNotice) */}
          {notice && (
            <p role="note" className="mt-2.5 rounded-[14px] border border-amber/40 bg-amber/10 p-3 text-[13px] leading-relaxed text-amber">
              {notice}
            </p>
          )}
          <label className={labelCls} htmlFor="ap-teacher">선생님 성함</label>
          <input id="ap-teacher" value={teacherName} maxLength={30}
            onChange={e => setTeacherName(e.target.value)} className={inputCls} />
          {/* 라벨에서 (필수)를 뗀다 — 학교·학년·반·성함·이메일이 모두 필수인데 이 칸만
              (필수)가 붙어 나머지가 선택처럼 보였다. 선택인 것에만 (선택)을 붙인다. */}
          <label className={labelCls} htmlFor="ap-email">이메일</label>
          <input id="ap-email" value={email} maxLength={60} type="email" inputMode="email"
            spellCheck={false} placeholder="name@example.com"
            onChange={e => setEmail(e.target.value)} className={inputCls} />
          <label className={labelCls} htmlFor="ap-email2">이메일 확인</label>
          <input id="ap-email2" value={emailConfirm} maxLength={60} type="email" inputMode="email"
            spellCheck={false} placeholder="같은 주소를 한 번 더"
            aria-invalid={cleanEmailConfirm !== '' && cleanEmailConfirm !== cleanEmail}
            onChange={e => setEmailConfirm(e.target.value)} className={inputCls} />
          {cleanEmailConfirm !== '' && cleanEmailConfirm !== cleanEmail && (
            <p role="alert" className="mt-1.5 text-[12px] text-rec-deep">이메일이 서로 달라요.</p>
          )}
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-mute">
            {/* 종전 둘째 줄("메일을 받을 수 있는 주소를 적어 주세요")은 동어반복이었다 —
                실질 정보는 "이 주소로만"과 "학교 메일이 아니어도 된다"다.
                "학교 메일"로 못 박지 않는 이유는 개인 메일을 쓰는 교사도 있고, 승인 메일이
                코드가 닿는 유일한 경로이기 때문이다(사용자 확정 2026-08-21). */}
            학급 코드는 <b className="text-ink-soft">이 주소로만</b> 보내드려요.<br />
            학교 메일이 아니어도 괜찮아요.
          </p>
          <label className={labelCls} htmlFor="ap-phone">연락처 (선택)</label>
          <input id="ap-phone" value={phone} maxLength={60} inputMode="tel" spellCheck={false}
            placeholder="01012345678"
            onChange={e => setPhone(e.target.value)} className={inputCls} />
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-mute">
            메일이 닿지 않을 때만 연락드려요.
          </p>
        </section>

        <section className="card mt-4 p-5">
          <h2 className="text-[15px] font-bold">{basic ? '학생 명단 (여러 반)' : '학급 명단'}</h2>
          <p className="mt-1 mb-4 text-[12px] leading-relaxed text-ink-mute">
            {/* "그 밖의 정보는 저장하지 않아요"보다 구체적으로 — 명렬표를 올릴 때 교사가
                실제로 걱정하는 것은 주민등록번호다. 2중 차단이 실제 기능이므로 그것을 말한다
                (lib/roster: 머리글 이름과 값 모양 양쪽에서 걸러 낸다). */}
            번호·이름·성별·생년월일 <b className="text-ink-soft">네 칸만</b> 써요.
            주민등록번호가 들어 있으면 읽지 않고 버려요.
          </p>
          {/* 역할을 바꿔도 편집기를 지우지 않고 숨긴다 — 바꾸는 순간 올리고 고친 명단이 사라지면 처음부터 다시 해야 한다 */}
          <div hidden={!basic}><BatchRoster onChange={setClasses} /></div>
          <div hidden={basic}><RosterEditor onChange={setRoster} /></div>
        </section>

        <section className="card mt-4 p-5">
          <h2 className="text-[15px] font-bold">검사 안내 및 동의</h2>
          <ol className="mt-3 flex flex-wrap gap-x-2 gap-y-1 text-[12.5px] text-ink-soft">
            {['신청', '담당자 승인', '학급 코드 메일', '검사 진행'].map((s, i) => (
              <li key={s}>{i > 0 && <span className="mr-2 text-ink-mute">→</span>}{s}</li>
            ))}
          </ol>

          {/* 「위 검사 안내를 확인했습니다」 체크가 가리킬 실체 — 종전에는 확인할 안내가
              화면에 없는데 확인했다고 체크하게 만들었다(가짜 동의). */}
          <ul className="mt-4 flex flex-col gap-1.5 rounded-xl border-[1.5px] border-line bg-well px-4 py-3.5">
            {SURVEY_NOTICE.map(t => (
              <li key={t} className="flex gap-2 text-[13px] leading-relaxed text-ink-soft">
                <span aria-hidden="true" className="flex-none text-blue">·</span>{t}
              </li>
            ))}
          </ul>

          {/* 개인정보 수집·이용 안내 — 종전에는 검사 시작 화면에서 아이마다 보이고 법정대리인 동의 확인을 받았는데, 신청할 때
              한 번만 받기로 했다(담당자 요청 2026-10-22 「교사가 신청할 때 한 번만 받고, 검사 실시할 때는 빼는게 어떨까?」).
              아래 동의 3번(법정대리인의 동의를 받은 학생만 명단에 등록)이 이 안내를 받은 확인이다. 문구는 lib/consent 그대로. */}
          <div className="mt-4 rounded-xl border-[1.5px] border-line bg-well px-4 py-3.5">
            <p className="text-[13px] font-bold text-ink-soft">개인정보 수집·이용 안내</p>
            <dl className="mt-2 flex flex-col gap-1.5">
              {CONSENT_NOTICE.map(row => (
                <div key={row.label} className="flex gap-2 text-xs leading-relaxed">
                  <dt className="w-20 flex-none font-bold text-ink-mute">{row.label}</dt>
                  <dd className="min-w-0 text-ink-soft">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {APPLY_CHECKS.map((c, i) => (
              <label key={c.label} className="flex cursor-pointer items-start gap-2.5 rounded-lg border-[1.5px] border-line bg-white px-3 py-2.5">
                <input type="checkbox" checked={checks[i]}
                  onChange={e => setChecks(cs => cs.map((v, j) => (j === i ? e.target.checked : v)))}
                  className="mt-0.5 h-5 w-5 flex-none accent-[var(--color-blue)]" />
                <span>
                  <span className="block text-[13px] font-bold leading-relaxed text-ink-soft">{c.label}</span>
                  {c.note && <span className="mt-1 block text-[11.5px] leading-relaxed text-ink-mute">{c.note}</span>}
                </span>
              </label>
            ))}
          </div>
        </section>

        {err && <p role="alert" className="mt-3 text-sm text-rec-deep">{err}</p>}
        <button type="button" onClick={() => { if (!busy) void submit() }} disabled={busy || !filled}
          className="cta mt-5">신청하기</button>
        {!filled && (
          <p className="mt-2 text-center text-[12px] leading-relaxed text-ink-mute">
            {basic ? '반마다 학년·반과 명단을 채우고' : '학급 정보와 명단을 채우고'} 동의 항목 3개에 체크하면 신청할 수 있어요.
          </p>
        )}
      </form>
      <LoadingOverlay show={busy} />
    </main>
  )
}
