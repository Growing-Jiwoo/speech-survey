// POST /api/teacher/logout — 출입증 쿠키를 지운다. [나가기]와 [검사 실시](체크리스트 3.15)가 부른다.
import { NextResponse } from 'next/server'
import { clearTeacherCookie, NO_STORE } from '@/lib/teacher'

export async function POST() {
  return clearTeacherCookie(NextResponse.json({ ok: true }, { headers: NO_STORE }))
}
