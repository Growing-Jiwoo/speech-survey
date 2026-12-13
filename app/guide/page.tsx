// /guide — 이용 안내 영상(공개, 로그인 없음). 담당자 제안(2026-12-13 사용자 전달 — 선생님들이 글을 잘 읽지 않으셔서 영상으로),
// 사용자 확정(같은 날). 영상은 public/videos/ — scripts/guide-video가 로컬 시험 스택을 녹화해 만든다(가짜 데이터, 소리 없이 자막).
// 신청 화면 · 선생님 페이지 머리 · 시작 화면 「선생님 페이지」 블록 · 승인 안내가 #apply · #teacher로 건다(모두 새 탭).
import type { Metadata } from 'next'
import { Blip } from '@/components/Blip'

export const metadata: Metadata = { title: '이용 안내 영상' }

const VIDEOS = [
  { id: 'apply', title: '선별검사 신청 방법', src: '/videos/apply.mp4', poster: '/videos/apply.jpg',
    desc: '신청서를 쓰고 명단을 올린 뒤, 승인 메일로 비밀번호를 정해 선생님 페이지에 들어가기까지예요.' },
  { id: 'teacher', title: '선생님 페이지 사용법', src: '/videos/teacher.mp4', poster: '/videos/teacher.jpg',
    desc: '기록지 인쇄부터 검사 실시, 스캔본 올리기, 결과지 받기, 받아쓰기 문항까지예요.' },
] as const

export default function GuidePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pb-10 pt-8 sm:px-6">
      <header className="flex items-center gap-2">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">KODYS 읽기 선별검사</span>
      </header>
      <h1 className="mt-8 text-2xl font-bold">이용 안내 영상</h1>
      <p className="mt-2 text-sm text-ink-soft">소리 없이 자막으로 안내해요.</p>
      {VIDEOS.map(v => (
        <section key={v.id} id={v.id} aria-labelledby={`${v.id}-title`} className="card mt-6 scroll-mt-6 p-5">
          <h2 id={`${v.id}-title`} className="text-[17px] font-bold">{v.title}</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{v.desc}</p>
          <video className="mt-4 w-full rounded-xl border border-line bg-well" src={v.src} poster={v.poster}
            controls preload="metadata" playsInline />
        </section>
      ))}
      <nav aria-label="바로 가기" className="mt-6 flex flex-wrap gap-2">
        <a href="/apply" className="btn-ghost h-11 px-4 text-[14px]">신청하러 가기</a>
        <a href="/teacher/login" className="btn-ghost h-11 px-4 text-[14px]">선생님 페이지로 가기</a>
      </nav>
    </main>
  )
}
