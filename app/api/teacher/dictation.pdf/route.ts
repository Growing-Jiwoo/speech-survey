// GET /api/teacher/dictation.pdf?form=<양식 id> — 받아쓰기 문항 PDF. 목록 라우트와 같은 권한 검사를 거친다 — 볼 수 없는 양식이면 403
// (화면에 단추가 없어도 주소를 바꿔 다른 학년 문항을 받지 못하게).
import { teacherDictation } from '@/lib/dictation-access'
import { dictationSetLabel } from '@/lib/format'
import { renderDictation } from '@/lib/pdf/dictation'
import { jsonError } from '@/lib/request'
import { NO_STORE } from '@/lib/teacher'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const sets = await teacherDictation(req)
    if (!sets) return jsonError('다시 로그인해 주세요.', 401)
    const set = sets.find(s => s.formId === new URL(req.url).searchParams.get('form'))
    if (!set) return jsonError('볼 수 없는 문항이에요.', 403)
    const pdf = await renderDictation(set)
    const name = `받아쓰기 문항 ${dictationSetLabel(set)}.pdf`
    return new Response(pdf as BodyInit, {
      headers: {
        ...NO_STORE,
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="dictation.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      },
    })
  } catch (e) {
    console.error('[teacher/dictation.pdf] 만들기 실패', e)
    return jsonError('PDF를 만들지 못했어요. 다시 시도해 주세요.', 502)
  }
}
