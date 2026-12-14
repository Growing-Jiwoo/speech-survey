// /guide — 이용 안내 영상(공개, 로그인 없음). 담당자 제안(2026-12-13 사용자 전달 — 선생님들이 글을 잘 읽지 않으셔서 영상으로),
// 사용자 확정(같은 날). 영상은 public/videos/ — scripts/guide-video가 로컬 시험 스택을 녹화해 만든다(가짜 데이터, 소리 없이 자막).
// 폭은 max-w-5xl — 영상(1920×1080)을 크게 보여 자막이 노트북에서도 읽히게(2026-12-14).
// 신청 화면 · 선생님 페이지 머리 · 시작 화면 「선생님 페이지」 블록 · 승인 안내가 #apply · #teacher로 건다(모두 새 탭).
import type { Metadata } from 'next'
import { Blip } from '@/components/Blip'

export const metadata: Metadata = { title: '이용 안내 영상' }

const VIDEOS = [
  { id: 'apply', title: '선별검사 신청 방법', src: '/videos/apply.mp4', poster: '/videos/apply.jpg',
    desc: '신청서 쓰기부터 명단 올리기, 승인 메일로 비밀번호 정하기, 선생님 페이지 들어가기까지예요.' },
  { id: 'teacher', title: '선생님 페이지 사용법', src: '/videos/teacher.mp4', poster: '/videos/teacher.jpg',
    desc: '기록지 인쇄부터 검사 실시, 스캔본 올리기, 결과지 받기, 받아쓰기 문항 보기, 학생 PC에서 바로 시작하기까지예요.' },
] as const

export default function GuidePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-10 pt-8 sm:px-6">
      <header className="flex items-center gap-2">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">KODYS 읽기 선별검사</span>
      </header>
      <h1 className="mt-8 text-2xl font-bold">이용 안내 영상</h1>
      <p className="mt-2 text-sm text-ink-soft">소리 없이 자막으로 안내해요.</p>
      {/* 휴대폰 세로 화면에서는 영상 속 자막이 작다 — 전체 화면(가로)으로 보도록 좁은 화면에만 한 줄 */}
      <p className="mt-1 text-[13px] text-ink-mute sm:hidden">휴대폰에서는 전체 화면으로 보시면 자막이 크게 보여요.</p>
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
