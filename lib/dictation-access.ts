// lib/dictation-access.ts — 받아쓰기 문항 두 라우트(목록·PDF)가 함께 쓰는 권한 확인(서버 전용). 출입증 → 반 목록 → 역할별 문항(lib/dictation).
// 반 목록은 `GET /api/teacher/classes`와 같은 조회라, 반이 승인·삭제되면 볼 수 있는 학년도 함께 바뀐다.
import { teacherClasses } from './db'
import { dictationSets, type DictationSet } from './dictation'
import { pastSchoolYear } from './format'
import { currentTeacher } from './teacher'

/** 로그인한 선생님이 볼 수 있는 문항. 로그인이 없거나 끝났으면 null */
export async function teacherDictation(req: Request): Promise<DictationSet[] | null> {
  const acc = await currentTeacher(req)
  if (!acc) return null
  const rows = await teacherClasses(acc.email)
  return dictationSets(rows.map(c => ({ grade: c.grade, role: c.applicant_role, past: pastSchoolYear(c.school_year) })))
}
