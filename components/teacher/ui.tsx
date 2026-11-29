// components/teacher/ui.tsx — 선생님 로그인·비밀번호 화면이 함께 쓰는 틀(로고 머리, 칸 모양).
import { Blip } from '@/components/Blip'
import { hasHangul } from '@/lib/hangul-keys'

export const inputCls = 'mt-1.5 h-[50px] w-full rounded-xl border-[1.5px] border-line bg-well px-4 text-base outline-none transition focus:border-blue focus:bg-white focus:ring-[3.5px] focus:ring-blue/15 disabled:opacity-50'
export const labelCls = 'block text-[13px] font-bold text-ink-soft'

export function TeacherShell({ title, lead, children }: { title: string; lead?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center p-6 pt-10">
      <div className="flex items-center gap-2">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">KODYS 선생님</span>
      </div>
      <h1 className="mt-10 text-2xl font-bold">{title}</h1>
      {lead && <p className="mt-3 text-center text-sm leading-relaxed text-ink-soft">{lead}</p>}
      <div className="mt-8 w-full">{children}</div>
    </main>
  )
}

/** 「비밀번호 보기」 — 학교 컴퓨터에서 한글 자판이 켜진 채 치는 실수가 잦다. 눌러야만 보인다 */
export function ShowPassword({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-soft">
      <input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--color-blue)]" />
      비밀번호 보기
    </label>
  )
}

/** 이메일·비밀번호 칸에 한글이 들어가면 알린다 — 한글 자판이 켜진 줄 모르고 치면 「맞지 않아요」만 되풀이된다 */
export function HangulHint({ value }: { value: string }) {
  if (!hasHangul(value)) return null
  return <p role="status" className="mt-1.5 text-[12.5px] font-bold text-amber">한글이 입력되고 있어요. 한/영 키를 눌러 영문으로 바꿔 주세요.</p>
}
