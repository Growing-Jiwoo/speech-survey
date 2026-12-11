// GET /api/teacher/dictation — 로그인한 선생님이 볼 수 있는 받아쓰기 문항(학년·학기별). 볼 수 있는 범위는 역할로 나눈다(lib/dictation —
// 담당자 확정 2026-12-08). 실제 문항이 실리므로 출입증이 있어야 하고 캐시에 남기지 않는다. 화면 코드는 양식을 import하지 않고 이 응답을 쓴다.
import { NextResponse } from 'next/server'
import { teacherDictation } from '@/lib/dictation-access'
import { jsonError } from '@/lib/request'
import { NO_STORE } from '@/lib/teacher'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const sets = await teacherDictation(req)
    if (!sets) return jsonError('다시 로그인해 주세요.', 401)
    return NextResponse.json({ sets }, { headers: NO_STORE })
  } catch (e) {
    console.error('[teacher/dictation] 조회 실패', e)
    return jsonError('받아쓰기 문항을 불러오지 못했어요.', 502)
  }
}
