// components/teacher/ui.tsx — 선생님 로그인·비밀번호 화면이 함께 쓰는 틀(로고 머리, 칸 모양).
import { Blip } from '@/components/Blip'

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
