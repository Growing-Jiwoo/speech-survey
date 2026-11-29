// components/results/TeacherSteps.tsx — 선생님 페이지 「검사 진행」(체크리스트 3.12, 배치는 사용자 확정 2026-11-27 · 담당자 확인 2026-11-29).
// 선생님이 일하는 순서(기록지 인쇄 → 검사 → 스캔본 올리기 → 결과 받기)를 한 줄로 보이고, 지금 할 단계 하나만
// 주 버튼으로 칠한다. 학기에 몇 번만 들어오는 선생님이 「어디까지 했고 다음에 뭘 하나」를 표를 읽기 전에 알게 한다.
// 문구는 설계 문서(docs/superpowers/specs/2026-11-27-teacher-page-design.md 「화면 문구」) 그대로다.
'use client'

export interface StepCounts {
  /** 명단 인원(검사하지 않은 아이 포함) */
  total: number
  tested: number
  /** 검사 도중 나가 다시 해야 하는 학생 — 「마쳤어요」에 넣지 않는다 */
  unsubmitted: number
  scanWait: number
  scored: number
  downloadable: number
}

type StepKey = 'print' | 'run' | 'scan' | 'result'

/** 지금 할 단계 — 검사가 하나도 없으면 기록지부터, 남은 아이가 있으면 검사, 올릴 기록지가 있으면 스캔본, 그다음 결과 */
export function currentStep(c: StepCounts): StepKey {
  if (c.tested === 0) return 'print'
  if (c.tested - c.unsubmitted < c.total) return 'run'
  if (c.scanWait > 0) return 'scan'
  return 'result'
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" />
    </svg>
  )
}

export function TeacherSteps({ counts, past = false, canScan, onPrint, onRun, onScan, onResult }: {
  counts: StepCounts
  /** 올리거나 다시 올릴 아이가 있다(스캔 대기·이미 올림) — 다 올린 뒤에도 잘못 붙은 쪽을 바꿀 수 있게 버튼을 켜 둔다 */
  canScan: boolean
  /** 지난 학년도 학급 — 새 검사를 못 하므로(migration 012) 기록지 인쇄와 검사 실시를 끄고 결과 쪽만 남긴다 */
  past?: boolean
  onPrint: () => void; onRun: () => void; onScan: () => void; onResult: () => void
}) {
  const step = currentStep(counts)
  const now = past && (step === 'print' || step === 'run') ? 'result' : step
  const { total, tested, unsubmitted, scanWait, scored, downloadable } = counts
  const done = tested - unsubmitted
  const steps: { key: StepKey; title: string; body: React.ReactNode; action: string; onClick: () => void; done: boolean; disabled?: boolean }[] = [
    { key: 'print', title: '기록지 인쇄', action: '기록지 인쇄', onClick: onPrint, done: false, disabled: past,
      body: '검사 전에 학생마다 한 장씩 뽑아 나눠 주세요.' },
    { key: 'run', title: '검사', action: '검사 실시', onClick: onRun, done: done > 0 && done === total, disabled: past,
      // 명단 없이 발급된 반(관리자 직접 발급)은 명단 수가 0이다 — 「명단 0명」이라고 하지 않는다
      body: tested === 0 ? (total > 0 ? <>명단 {total}명, 아직 시작 전이에요.</> : '아직 시작 전이에요.')
        : <>{done === total ? <>{total}명 모두 마쳤어요.</> : <>{total}명 중 <b className="text-ink">{done}명</b> 마쳤어요.</>}
          {/* 제출 전 = 다른 기기에서 진행 중이거나 [저장하고 나가기]로 멈춘 검사도 있다 — 「다시 검사」로만 말하면 이어서 할 수 있는
              아이를 처음부터 다시 검사한다 */}
          {unsubmitted > 0 && <><br /><b className="text-amber">{unsubmitted}명</b>은 아직 제출 전이에요. 이어서 하거나 다시 검사해 주세요.</>}</> },
    // 다 올린 뒤에도 켜 둔다(「다시 올리기」) — 흐리거나 다른 아이에게 붙은 쪽을 바꿀 길이 여기뿐이다
    { key: 'scan', title: '스캔본 올리기', action: scanWait === 0 && canScan ? '다시 올리기' : '스캔본 올리기', onClick: onScan,
      done: done > 0 && scanWait === 0,
      disabled: !canScan,
      body: done === 0 ? '검사를 마치면 기록지를 스캔해 올려 주세요.'
        : scanWait > 0 ? <><b className="text-amber">{scanWait}명</b>의 기록지를 기다리고 있어요.</>
        : '올릴 기록지를 모두 올렸어요.' },
    { key: 'result', title: '결과 받기', action: '결과지 받기', onClick: onResult, done: false, disabled: downloadable === 0,
      // 읽기 채점만 끝난 학생도 받을 수 있다(쓰기 칸은 비어 나간다, 받을 때 경고) — 버튼이 켜져 있는데 「채점이 끝나면」이라고 하지 않게
      body: downloadable === 0 ? '채점이 끝나면 여기서 받을 수 있어요.'
        : scored > 0 ? <><b className="text-ink">{scored}명</b>의 채점이 끝났어요.</>
        : <><b className="text-ink">{downloadable}명</b>은 읽기 채점이 끝나 받을 수 있어요.</> },
  ]

  return (
    <section aria-labelledby="steps-title" className="card mt-6 px-5 py-5 sm:px-6">
      <h2 id="steps-title" className="text-[15px] font-bold">검사 진행</h2>
      <ol className="mt-4 grid md:grid-cols-4 md:gap-x-6">
        {steps.map((s, i) => {
          const isNow = s.key === now
          const last = i === steps.length - 1
          return (
            // 휴대폰은 번호 아래로 세로 줄, 넓은 화면은 번호 오른쪽으로 가로 줄이 다음 단계까지 잇는다(gap만큼 -mr로 넘긴다)
            <li key={s.key} aria-current={isNow ? 'step' : undefined}
              className={`grid grid-cols-[2rem_1fr] gap-x-3 md:flex md:flex-col md:gap-0 ${last ? '' : 'pb-5 md:pb-0'}`}>
              <div className="flex flex-col items-center md:mb-3 md:flex-row">
                <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-full text-[14px] font-bold ${
                  isNow ? 'bg-blue text-white' : s.done ? 'bg-mint/10 text-mint' : 'border border-line bg-well text-ink-mute'}`}>
                  {s.done && !isNow ? <CheckIcon /> : i + 1}
                </span>
                {!last && <span aria-hidden className="mt-2 w-px flex-1 bg-line md:-mr-6 md:ml-3 md:mt-0 md:h-px md:w-auto" />}
              </div>
              <div className="flex min-w-0 flex-col pt-1 md:flex-1 md:pt-0">
                <p className={`text-[15px] font-bold ${isNow ? 'text-blue' : ''}`}>{s.title}</p>
                <p className="mt-1 flex-1 text-[13px] leading-relaxed text-ink-soft md:min-h-[2.8rem]">{s.body}</p>
                <button type="button" onClick={s.onClick} disabled={s.disabled}
                  className={`${isNow ? 'btn-primary' : 'btn-outline'} mt-3 h-[42px] w-full text-[14px]`}>
                  {s.action}
                </button>
                {past && (s.key === 'print' || s.key === 'run') && (
                  <p className="mt-1.5 text-[12px] text-ink-mute">지난 학년도 반이에요.</p>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
