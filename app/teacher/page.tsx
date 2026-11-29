// /teacher — 선생님 페이지(체크리스트 3.11). 신청한 뒤로 선생님이 기록지 인쇄, 검사 실시, 스캔본 올리기, 결과지 받기, 명단 관리를
// 한곳에서 한다(담당자 제안 2026-11-27 「선생님 페이지에서 모든 걸 다 할 수 있게」). 데이터·상호작용은 TeacherHome(클라이언트).
import type { Metadata } from 'next'
import { TeacherHome } from '@/components/teacher/TeacherHome'

export const metadata: Metadata = { title: 'KODYS 선생님', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function TeacherPage() {
  return <TeacherHome />
}
