// /teacher/password — 비밀번호 정하기(메일 링크 `?t=`)와 바꾸기(로그인한 선생님, 링크 없이)(체크리스트 3.10).
// 링크 토큰이 주소에 실리므로 리퍼러를 막는다 — 이 화면에서 다른 곳으로 가도 토큰이 따라가지 않게.
import type { Metadata } from 'next'
import { TeacherPassword } from '@/components/teacher/TeacherPassword'

export const metadata: Metadata = { title: 'KODYS 선생님 비밀번호', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function TeacherPasswordPage() {
  return <TeacherPassword />
}
