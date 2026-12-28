// POST /api/sessions/submit — 최종 제출(쓰기 답 + 체크리스트 저장, submitted_at 확정).
// 제출 이후에는 같은 세션의 재제출·녹음 업로드가 모두 거부된다(검사 증적 보호).
//
// 유효한 문항 코드와 배점은 **세션의 학년(검사지)** 이 정한다 — G1은 낱말 쓰기(ww.., 0~1),
// G2는 문장 쓰기(sw.., 0~어절 수). 클라이언트가 보낸 코드를 그대로 믿으면 다른 학년의 문항이
// 섞여 저장된다.
import { after, NextResponse } from 'next/server'
import {
  sessionState, submitSession,
  type SentenceScore, type WritingAnswer, type WritingMode,
} from '@/lib/db'
import { verifySessionToken } from '@/lib/auth'
import { env } from '@/lib/env'
import { formOfSession, type SurveyForm } from '@/lib/forms'
import { AREA_CODES, isRecordingPage, itemsFor } from '@/lib/items'
import { parseWriteValue } from '@/lib/scoring'
import { jsonError } from '@/lib/request'
import { notifyIfClassDone } from '@/lib/class-notice'

export const runtime = 'nodejs'

const bad = (msg: string) => jsonError(msg, 400)
const asRecord = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}))
  if (typeof b.sessionId !== 'string' || !b.sessionId) return bad('검사 정보가 없어요.')

  const rawWriting = asRecord(b.writing)
  if (!rawWriting) return bad('쓰기 답 형식이 올바르지 않아요.')
  // 쓰기 방식 — 없으면 screen(방식이 생기기 전의 화면이 보내는 요청과 같은 뜻). 그 밖의 값은 거부한다.
  const writingMode: WritingMode = b.writingMode === undefined ? 'screen' : b.writingMode
  if (writingMode !== 'screen' && writingMode !== 'scan') return bad('쓰기 방식 형식이 올바르지 않아요.')
  if (!Array.isArray(b.checklist) || b.checklist.some((c: unknown) => typeof c !== 'string' || !AREA_CODES.includes(c)))
    return bad('체크리스트 형식이 올바르지 않아요.')
  const checklist = [...new Set(b.checklist as string[])]
  // 녹음을 시도한 페이지(저장 실패 표시용 — sessions.upload_failed). 없으면 빈 목록(이 필드가 생기기 전의 화면).
  if (b.attempted !== undefined && (!Array.isArray(b.attempted) || b.attempted.some((c: unknown) => typeof c !== 'string')))
    return bad('녹음 기록 형식이 올바르지 않아요.')

  const invalidToken = () => jsonError('검사 정보가 올바르지 않아요.', 401)
  if (typeof b.sessionToken !== 'string') return invalidToken()
  if (!(await verifySessionToken(b.sessionId, b.sessionToken, env('SESSION_SECRET'))))
    return invalidToken()

  // 세션의 양식을 알아야 어떤 문항 코드·배점이 유효한지 판정할 수 있다.
  let form: SurveyForm
  try {
    const s = await sessionState(b.sessionId)
    if (s.state === 'missing') return jsonError('검사 기록이 없어요.', 404)
    if (s.state === 'submitted') return jsonError('이미 제출된 검사예요.', 409)
    form = formOfSession(s)
  } catch (e) {
    console.error('[submit] 세션 조회 실패', e)
    return jsonError('제출하지 못했어요.', 502)
  }

  const f = itemsFor(form)
  // 이 양식의 (연습이 아닌) 녹음 페이지만 남긴다 — 녹음 라우트가 받는 코드와 같은 조건
  const attempted = [...new Set((b.attempted ?? []) as string[])].filter(c => {
    const p = f.pageByCode.get(c)
    return !!p && isRecordingPage(p) && !p.practice
  })

  // 쓰기 답: 낱말 쓰기는 0/1, 문장 쓰기는 어절별 O/X 글자(lib/scoring parseWriteValue — 어절별 채점 전 화면의 숫자도 받는다).
  const validWriting: Record<string, { words: number; marks?: string }> = {}
  for (const [itemCode, raw] of Object.entries(rawWriting)) {
    const item = f.byCode.get(itemCode)
    const v = item && item.section === f.writingSection ? parseWriteValue(item, raw) : null
    if (!v) return bad('쓰기 답 형식이 올바르지 않아요.')
    validWriting[itemCode] = v
  }

  // 스캔본 방식이면 쓰기 답을 저장하지 않는다 — 담당자가 스캔본을 보고 채점한다(검사 화면도 보내지 않지만
  // 옛 탭·조작된 요청이 보내도 여기서 버린다: 두 출처의 점수가 한 검사에 섞이면 누가 채점했는지 모른다).
  const writing: WritingAnswer[] = []
  const sentenceWriting: SentenceScore[] = []
  for (const [itemCode, v] of Object.entries(writingMode === 'scan' ? {} : validWriting)) {
    if (f.writingSection === 'word_writing') writing.push({ itemCode, canWrite: v.words >= 1 })
    else sentenceWriting.push({ itemCode, ...v })
  }

  try {
    const result = await submitSession({
      sessionId: b.sessionId, writingMode, writing, sentenceWriting, checklist, attempted,
      // 스캔본이면 앞선 시도가 남긴 쓰기 답을 지운다(lib/db submitSession)
      writingTask: { kind: f.writingSection === 'word_writing' ? 'word' : 'sentence', codes: f.writingItems.map(i => i.code) },
    })
    if (result === 'not_found')
      return jsonError('검사 기록이 없어요.', 404)
    if (result === 'already_submitted')
      return jsonError('이미 제출된 검사예요.', 409)
  } catch (e) {
    console.error('[submit] 제출 실패', e)
    return jsonError('제출하지 못했어요.', 502)
  }
  // 이 제출로 학급이 끝났으면(전원 제출, 스캔 대기 없음 — 화면 방식 검사나 재검사가 마지막일 때) 관리자에게 메일 한 통(lib/class-notice, 학기마다 한 번). 응답 뒤에 — 아이가 기다리지 않게
  const origin = process.env.APP_URL?.trim() || new URL(req.url).origin
  after(() => notifyIfClassDone(b.sessionId, 'tested', origin))
  return NextResponse.json({ ok: true })
}
