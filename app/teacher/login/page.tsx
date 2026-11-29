// /teacher/login — 선생님 페이지 로그인(체크리스트 3.9). 이메일과 비밀번호로 들어온다(담당자 요청 2026-11-29).
import type { Metadata } from 'next'
import { TeacherLogin } from '@/components/teacher/TeacherLogin'

export const metadata: Metadata = { title: 'KODYS 선생님 로그인', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function TeacherLoginPage() {
  return <TeacherLogin />
}
