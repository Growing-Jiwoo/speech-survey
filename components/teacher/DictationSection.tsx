// components/teacher/DictationSection.tsx — 선생님 페이지 「받아쓰기 문항」(담당자 제안 2026-12-04 회신, 범위는 담당자 확정 2026-12-08).
// 학년과 학기를 골라 문항을 보고 PDF로 받는다. 볼 수 있는 학년·학기는 서버가 역할로 정해 내려 준다(lib/dictation — 담임은 맡은 학년,
// 기초학습 담당은 모든 학년). 문항은 처음에 접어 둔다 — 학생과 함께 쓰는 화면이라 펼쳐야만 보이게. 펼칠 때 처음 받아 온다.
// 문항은 이 파일에 없다 — 양식 모듈을 import하면 실제 문항이 공개 번들에 실린다. 타입만 `import type`.
'use client'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Spinner } from '@/components/Spinner'
import { fetchFile, saveBlobAs } from '@/lib/download'
import { dictationSetLabel } from '@/lib/format'
import { requestJson } from '@/lib/http'
import type { DictationSet } from '@/lib/dictation'

class AuthError extends Error {}

export function DictationSection({ onExpired }: { onExpired: () => void }) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const { data, error, refetch } = useQuery({
    queryKey: ['teacher-dictation'],
    queryFn: async () => {
      const r = await requestJson<{ sets: DictationSet[] }>('/api/teacher/dictation', { method: 'GET' })
      if (!r.ok) throw r.status === 401 ? new AuthError() : new Error(r.error)
      return r.data.sets
    },
    enabled: open,
    retry: false,
    staleTime: Infinity,
  })
  useEffect(() => { if (error instanceof AuthError) onExpired() }, [error, onExpired])

  const sets = data ?? []
  const set = sets.find(s => s.formId === pick) ?? sets[0] ?? null

  async function download(s: DictationSet) {
    setErr(''); setSaving(true)
    const r = await fetchFile(`/api/teacher/dictation.pdf?form=${encodeURIComponent(s.formId)}`, `받아쓰기 문항 ${dictationSetLabel(s)}.pdf`,
      'PDF를 만들지 못했어요. 다시 시도해 주세요.')
    setSaving(false)
    if (r.ok) saveBlobAs(r.blob, r.name)
    else if (r.status === 401) onExpired()
    else setErr(r.error)
  }

  return (
    <section aria-labelledby="dictation-title" className="card mt-6 p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <div className="min-w-0">
          <h2 id="dictation-title" className="text-[15px] font-bold">받아쓰기 문항</h2>
          <p className="mt-1 text-[13px] text-ink-soft">학년과 학기를 골라 문항을 보고 PDF로 받을 수 있어요.</p>
        </div>
        <button type="button" aria-expanded={open} aria-controls="dictation-body" onClick={() => setOpen(o => !o)}
          className="btn-ghost ml-auto h-9 shrink-0 px-3.5 text-[13px]">
          {open ? '접기' : '문항 보기'}
        </button>
      </div>

      {open && (
        <div id="dictation-body" className="mt-5">
          {error && !(error instanceof AuthError) ? (
            <div className="text-center">
              <p className="text-[13px] text-ink-soft">{error.message || '받아쓰기 문항을 불러오지 못했어요.'}</p>
              <button type="button" onClick={() => void refetch()} className="btn-ghost mt-3 h-9 px-3.5 text-[13px]">다시 시도</button>
            </div>
          ) : !data ? (
            <div className="flex justify-center py-6"><Spinner className="h-6 w-6 text-blue" /></div>
          ) : !set ? (
            <p className="text-[13px] text-ink-soft">이번 학년도에 승인된 반이 없어 볼 수 있는 문항이 없어요.</p>
          ) : (
            <>
              {sets.length > 1 && (
                <div role="group" aria-label="학년과 학기 고르기" className="flex flex-wrap gap-2">
                  {sets.map(s => {
                    const on = s.formId === set.formId
                    return (
                      <button key={s.formId} type="button" aria-pressed={on} onClick={() => { setPick(s.formId); setErr('') }}
                        className={`inline-flex h-9 items-center rounded-full px-3.5 text-[13px] font-bold transition ${
                          on ? 'bg-blue text-white' : 'border-[1.5px] border-line bg-white text-ink-soft hover:border-blue'}`}>
                        {dictationSetLabel(s)}
                      </button>
                    )
                  })}
                </div>
              )}
              <p className="mt-4 text-[13px] font-bold text-ink-soft">
                {dictationSetLabel(set)} · {set.kind === 'word' ? '낱말' : '문장'} {set.items.length}개 · 기록지 칸 번호 순서
              </p>
              <ol className="mt-2 grid gap-1.5 rounded-xl bg-well p-4 text-[15px] leading-relaxed sm:grid-cols-2">
                {set.items.map((t, i) => (
                  <li key={i} className="flex gap-2"><span className="w-6 shrink-0 text-right font-bold text-ink-mute">{i + 1}.</span><span>{t}</span></li>
                ))}
              </ol>
              {err && <p role="alert" className="mt-3 text-[13px] text-rec-deep">{err}</p>}
              <div className="mt-4 flex justify-end">
                <button type="button" disabled={saving} onClick={() => void download(set)} className="cta h-10 max-w-52 text-[14px]">
                  {saving ? '만드는 중…' : 'PDF 받기'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
