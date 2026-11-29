// GET /api/teacher/classes — 로그인한 선생님의 반 목록(체크리스트 3.11). 이메일 하나에 반 여러 개(기초학습 담당, 담당자 요청 2026-11-29).
// 반마다 **결과지 토큰**을 함께 내준다 — 선생님 페이지의 결과 표, 명단 빼기·추가, 스캔본 올리기, 결과지 받기는 메일 링크
// (/results/<토큰>)와 같은 라우트를 쓴다. 토큰은 출입증이 끝나는 시각에 함께 끝난다 — 로그아웃한 뒤에도 화면에 남은 토큰이 살아 있지 않게.
// 학급 코드(6자리)도 싣는다 — 태블릿에서 검사를 시작할 때 쓴다(담당자 확인 2026-11-29 「학급 코드는 태블릿 검사용으로 남는다」).
import { NextResponse } from 'next/server'
import { createResultsToken, TEACHER_TTL_MS } from '@/lib/auth'
import { teacherClasses } from '@/lib/db'
import { env } from '@/lib/env'
import { pastSchoolYear } from '@/lib/format'
import { jsonError } from '@/lib/request'
import { currentTeacher, NO_STORE, type TeacherClass } from '@/lib/teacher'

export const dynamic = 'force-dynamic'


export async function GET(req: Request) {
  try {
    const acc = await currentTeacher(req)
    if (!acc) return jsonError('다시 로그인해 주세요.', 401)
    const secret = env('SESSION_SECRET')
    const rows = await teacherClasses(acc.email)
    const ttl = Math.min(TEACHER_TTL_MS, acc.exp - Date.now())
    const classes: TeacherClass[] = await Promise.all(rows.map(async c => ({
      id: c.id, code: c.code, schoolName: c.school_name, grade: c.grade, classNo: c.class_no,
      teacherName: c.teacher_name, role: c.applicant_role, schoolYear: c.school_year, past: pastSchoolYear(c.school_year),
      token: await createResultsToken(c.id, secret, ttl),
    })))
    // expiresAt — 화면이 이 시각에 스스로 로그인 화면으로 간다(자리를 비운 PC에 아동 결과가 열린 채 남지 않게)
    return NextResponse.json({ email: acc.email, expiresAt: acc.exp, classes }, { headers: NO_STORE })
  } catch (e) {
    console.error('[teacher/classes] 조회 실패', e)
    return jsonError('반 목록을 불러오지 못했어요.', 502)
  }
}
