import { formFor, formOfSession } from './forms'
import { semesterOf, termKeyOf } from './format'
import type { ExportSessionRow } from './excel-export'
import { listResultOf } from './results'
import type { RosterChild } from './roster'
import { criteriaProvisional, type Verdict } from './scoring'
import type { ScoreRows } from './score-version'
import { sessionProgress, type SessionProgress } from './session-progress'
import { scanTargetState, type ScanTargetState } from './scan-mapping'
import { sb } from './supabase'

const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message) }

export interface NewSessionInput {
  /** 학급 정보의 원본 — 세션 행에 비정규화 복사한다(스펙 "DB" 절). 코드를 나중에 고쳐도
   *  이미 만든 세션은 검사 당시 값을 유지한다(임상 기록 관점). */
  classCode: ClassCodeRow
  childNo: number
  birthYmd: string; gender: '남' | '여'; childName: string
  /** 법정대리인 동의 확인 시각(`guardian_consented_at`, 제22조의2 확인 의무의 기록) — 라우트가 정한다. 검사할 때는 동의를
   *  받지 않으므로(담당자 요청 2026-10-22) 명단 아동은 학급 신청 시각(신청 때 「법정대리인의 동의를 받은 학생만 명단에
   *  등록했습니다」에 체크했다), 그 밖은 null(확인 기록 없음)이다 */
  consentedAt: string | null
  /** 멱등 키 — 확인 모달을 열 때 화면이 한 번 만든다. 연타·재전송은 같은 키로 오므로
   *  두 번째부터는 새 행을 만들지 않고 첫 세션을 그대로 돌려준다(migration 004 주석).
   *  키가 없는 호출(테스트 등)은 멱등 보장 없이 그냥 만든다. */
  idemKey?: string
}

/**
 * 검사 세션 생성. `idemKey`가 오면 **같은 키로는 세션이 하나만 만들어진다.**
 *
 * unique 충돌(23505)을 "이미 내가 만든 그 세션"으로 해석해 기존 행의 id를 돌려준다 —
 * 먼저 조회해서 확인하는 방식은 쓰지 않는다: 조회~삽입 사이에 같은 키의 다른 요청이
 * 끼면 둘 다 "없다"를 보고 두 세션을 만든다(`approveClassCode`가 같은 이유로 조회 대신
 * 조건부 업데이트 한 방을 쓴다). 삽입을 먼저 던지고 충돌을 해석하는 쪽만 경쟁에 안전하다.
 *
 * 재검사는 막지 않는다 — 모달을 다시 열면 새 키가 나오므로 새 세션이 만들어진다.
 */
export async function createSession(s: NewSessionInput): Promise<string> {
  const c = s.classCode
  const now = new Date().toISOString()
  const { data, error } = await sb().from('sessions').insert({
    class_code_id: c.id, child_no: s.childNo,
    school_region: c.school_region, school_id: c.school_id, school_name: c.school_name,
    grade: c.grade, class_no: c.class_no,
    // 검사지는 지금 정해 행에 적는다(migration 008) — 학년과 검사일의 학기로 고르고, 이 검사는 끝까지 이 양식이다.
    form_id: formFor(c.grade, semesterOf(now)).id,
    teacher_name: c.teacher_name, teacher_phone: c.teacher_phone, teacher_email: c.teacher_email,
    birth_ymd: s.birthYmd, gender: s.gender, child_name: s.childName,
    // 법정대리인 동의 확인 시각(감사 증적) — 세션을 만든 시각이 아니라 실제로 확인한 시각이다(위 consentedAt).
    // 종전에는 검사 시작 때 검사자가 체크해 세션 생성 = 동의 확인이었다(2026-10-22까지).
    guardian_consented_at: s.consentedAt,
    ...(s.idemKey ? { idem_key: s.idemKey } : {}),
  }).select('id').single()

  if ((error as { code?: string } | null)?.code === '23505' && s.idemKey) {
    // 같은 키로 이미 만들어진 세션이 있다 = 이 요청은 그 요청의 재시도다.
    const { data: prev, error: e2 } = await sb().from('sessions')
      .select('id').eq('idem_key', s.idemKey).maybeSingle()
    fail(e2)
    // 행이 없다면 idem_key가 아닌 다른 unique 제약이 깨진 것이다 — 삼키지 말고 던진다.
    if (prev) return (prev as { id: string }).id
  }
  fail(error)
  return data!.id
}

export async function insertRecording(r: {
  sessionId: string; itemCode: string; attemptNo: number; audioPath: string; durationSec: number
}): Promise<void> {
  const { error } = await sb().from('recordings').upsert({
    session_id: r.sessionId, item_code: r.itemCode, attempt_no: r.attemptNo,
    audio_path: r.audioPath, duration_sec: r.durationSec,
  }, { onConflict: 'session_id,item_code,attempt_no' })
  fail(error)
}

/** 낱말 쓰기(G1) 답 — 문항 만점이 1이라 boolean으로 담는다 */
export interface WritingAnswer { itemCode: string; canWrite: boolean }

/** 낱말 해독 O/X — 관리자 채점(saveScores)이 쓴다 */
export interface ReadingMark { itemCode: string; correct: boolean }

/** 어절 수 점수 — 문장 읽기유창성(rs..)과 문장 쓰기(sw..)가 같은 테이블을 쓴다 */
export interface SentenceScore {
  itemCode: string; words: number
  /** 문장 쓰기(sw..)의 어절별 O/X(migration 011) — words는 그 O 개수. 옛 화면이 낸 제출·문장 읽기(rs..)는 없다 */
  marks?: string
}

/** 문장 읽기유창성(rs..)의 읽은 시간(초, 0.1초 단위) — 관리자 채점(saveScores)이 쓴다 */
export interface SentenceTime { itemCode: string; seconds: number }

export type SubmitResult = 'ok' | 'not_found' | 'already_submitted'

/** 쓰기 방식 — 검사 중 쓰기 단계에서 고르고 제출할 때 확정한다(migration 006).
 *  screen = 선생님이 화면에서 표시 · scan = 기록지 스캔본을 올리면 담당자가 채점 */
export type WritingMode = 'screen' | 'scan'

export interface SubmitInput {
  sessionId: string
  /** scan이면 쓰기 답이 비어 온다(라우트가 비운다) — 담당자가 스캔본을 보고 채점한다 */
  writingMode: WritingMode
  /** 이 양식의 쓰기 과제 — scan이면 제출 전에 **남아 있는** 쓰기 답을 지운다(submitSession 안 주석) */
  writingTask?: { kind: 'word' | 'sentence'; codes: string[] }
  /** 낱말 쓰기 양식(G1)에서만 채워진다 */
  writing: WritingAnswer[]
  /** 문장 쓰기 양식(G2)에서만 채워진다 */
  sentenceWriting: SentenceScore[]
  checklist: string[]
  /** 검사 기기가 녹음을 시도했다고 적은 페이지 코드(라우트가 이 양식의 녹음 페이지로 거른다). 이 가운데 녹음이
   *  하나도 없는 것을 `upload_failed`로 적는다 — 「저장 실패」 표시(migration 007, 사용자 확정 2026-10-08) */
  attempted?: string[]
}

/**
 * 최종 제출: 쓰기 답을 먼저 저장하고 **`submitted_at`을 마지막에** 확정한다.
 * 업데이트 0건이면 미존재/기제출을 구분해 반환(라우트에서 404/409 처리).
 *
 * ⚠️ 순서를 되돌리지 말 것. 예전에는 `submitted_at`을 먼저 확정하고 쓰기 답을 나중에
 * 넣었는데, 그 사이에 일시 장애가 끼면 **쓰기 점수가 영구히 사라졌다**: 함수가 던져
 * 라우트가 502를 주고, 검사자가 다시 [제출]을 누르면 세션이 이미 제출 상태라 409로
 * 막힌다. (화면 방식) 쓰기 채점(낱말 쓰기·문장 쓰기)은 녹음이 없어 **검사 중 검사자 입력이 유일한
 * 채점 경로**이므로(README "문항 구성") 관리자 결과지에서 채울 수도 없다 — 10점 만점
 * 과제가 기록에서 통째로 빈다. 검사자는 "제출 실패"와 "이미 제출됨"이 모순돼 갇힌다.
 *
 * 지금 순서에서는 확정이 실패해도 세션이 미제출로 남아 **재시도가 그대로 통과한다.**
 * 쓰기 답 upsert는 `(session_id, item_code)` 멱등이라 두 번 들어가도 같은 결과다.
 * (사용자 확정 2026-08-21 — 임상 규칙 아님, 실패 모드 비교에 따른 개발 판단)
 */
export async function submitSession(input: SubmitInput): Promise<SubmitResult> {
  const { sessionId, writingMode, writingTask, writing, sentenceWriting, checklist, attempted = [] } = input

  // 쓰기 답보다 먼저 상태를 본다: 미존재 세션에 답을 넣으면 FK 위반으로 던져
  // 404·409를 구분할 수 없고, 제출된 세션은 애초에 잠겨 있어야 한다.
  // 라우트도 같은 조회를 한다(학년으로 문항 코드를 검증해야 하므로) — 중복이지만
  // 한쪽을 지우지 말 것: 라우트 것은 검증용이고 이것은 쓰기 순서의 전제다.
  const before = await sessionState(sessionId)
  if (before.state === 'missing') return 'not_found'
  if (before.state === 'submitted') return 'already_submitted'

  if (writing.length > 0) {
    const rows = writing.map(w => ({ session_id: sessionId, item_code: w.itemCode, can_write: w.canWrite }))
    const { error: e2 } = await sb().from('writing_answers').upsert(rows, { onConflict: 'session_id,item_code' })
    fail(e2)
  }
  if (sentenceWriting.length > 0) {
    const rows = sentenceWriting.map(s => ({ session_id: sessionId, item_code: s.itemCode, words: s.words, marks: s.marks ?? null }))
    const { error: e4 } = await sb().from('sentence_scores').upsert(rows, { onConflict: 'session_id,item_code' })
    fail(e4)
  }
  // 저장 실패: 시도했는데 녹음이 하나도 없는 페이지. 확정 직전에 한 번 계산한다 — 그 뒤로는 업로드가 잠긴다.
  // 이 조회와 확정 사이에 늦게 끝난 업로드가 들어오면 녹음이 있는데도 여기 남을 수 있어, 결과지는 녹음이
  // 없는 페이지에만 이 표시를 쓴다(ResultSheet).
  let uploadFailed: string[] = []
  if (attempted.length > 0) {
    const { data: recs, error: e5 } = await sb().from('recordings').select('item_code')
      .eq('session_id', sessionId).in('item_code', attempted)
    fail(e5)
    const have = new Set((recs ?? []).map(r => r.item_code as string))
    uploadFailed = attempted.filter(c => !have.has(c))
  }
  // `.is('submitted_at', null)`은 여기 남겨 둔다 — 위 상태 확인과 이 업데이트 사이에
  // 다른 기기가 제출했을 때 재제출을 막는 것은 이 조건뿐이다(경쟁 조건의 최종 방어).
  const { data, error } = await sb().from('sessions')
    // 쓰기 방식도 제출과 **같은 업데이트**로 확정한다 — 따로 쓰면 둘 사이 실패에서 「제출됐는데 방식이
    // 기본값(screen)」인 검사가 생겨, 스캔본을 기다리는 아이가 「쓰기 채점 전」에 영영 머문다.
    .update({ checklist, writing_mode: writingMode, upload_failed: uploadFailed, submitted_at: new Date().toISOString() })
    .eq('id', sessionId).is('submitted_at', null).select('id')
  fail(error)
  if ((data ?? []).length === 0) {
    const after = await sessionState(sessionId)
    return after.state === 'submitted' ? 'already_submitted' : 'not_found'
  }
  // 스캔본 방식이면 앞선 제출 시도가 남긴 쓰기 답을 지운다 — 화면 방식으로 제출하다 확정 직전에 실패하고
  // 방식을 바꿔 다시 제출하면, 「저장하지 않음」만으로는 그 답이 남아 담당자가 넣은 점수처럼 보이고(「스캔」 표시)
  // 스캔본 올리기도 「채점이 시작됨」으로 막힌다. **확정이 통과한 뒤에** 지운다 — 확정 전에 지우면 두 탭이 서로
  // 다른 방식으로 거의 동시에 제출했을 때 먼저 확정된 화면 방식의 쓰기를 늦은 쪽이 지운다(늦은 쪽의 확정은
  // 위 조건으로 막혀 여기까지 오지 않는다). 여기서 실패하면 담당자가 결과지의 「쓰기 채점 지우기」로 복구한다.
  if (writingMode === 'scan' && writingTask) await saveWriting(sessionId, writingTask.kind, [], writingTask.codes)
  return 'ok'
}

/**
 * 관리자 채점 저장. 낱말 O/X는 reading_marks에, 문장 어절 수는 sentence_scores에, 문장 읽은
 * 시간은 sentence_times에 upsert한다.
 * reading_marks는 원래 검사자 현장 채점의 착지점이자 관리자 최종 채점의 저장소로 공유됐으나,
 * 현장 채점 자체가 폐기되어(담당자 확정 2026-08-13) 이제 이 함수만 쓴다.
 * 제출 여부와 무관하게 언제든 다시 채점할 수 있다.
 */
export async function saveScores(
  sessionId: string, marks: ReadingMark[], sentences: SentenceScore[],
  /** 관리자 채점이 소유하는 문장 코드(rs..). 아래 "안 보낸 것 삭제"의 범위를 이 집합으로 제한한다 —
   *  같은 테이블에 검사 중 수집된 문장 쓰기 점수(sw..)가 함께 들어 있어, 범위를 두지 않으면
   *  관리자가 채점을 저장할 때마다 아동의 문장 쓰기 점수가 통째로 지워진다. */
  ownedCodes: string[],
  /** 문장 읽은 시간. **`undefined`면 시간을 건드리지 않는다** — 빈 배열(= 전부 지움)과 다르다.
   *  시간 칸이 생기기 전의 화면은 이 필드 없이 자동 저장하므로, 배포 순간 열려 있던 탭 하나가
   *  채점자가 넣은 시간을 전부 지우지 않게 한다. */
  times?: SentenceTime[],
): Promise<void> {
  if (marks.length > 0) {
    const rows = marks.map(m => ({ session_id: sessionId, item_code: m.itemCode, correct: m.correct }))
    const { error } = await sb().from('reading_marks').upsert(rows, { onConflict: 'session_id,item_code' })
    fail(error)
  }
  // (낱말 O/X는 화면에 "해제" 동작이 없어 교체(삭제 경로)가 필요 없다 — 그래서 위는 upsert만 한다.)
  await replaceOwnedRows('sentence_scores', sessionId,
    sentences.map(s => ({ session_id: sessionId, item_code: s.itemCode, words: s.words })), ownedCodes)
  if (times !== undefined)
    await replaceOwnedRows('sentence_times', sessionId,
      times.map(t => ({ session_id: sessionId, item_code: t.itemCode, seconds: t.seconds })), ownedCodes)
}

/**
 * 세션의 채점 행 네 표(낱말 O/X · 문장 어절(읽기 rs·쓰기 sw) · 읽은 시간 · 낱말 쓰기) — 채점 판(lib/score-version)의 재료.
 * 채점 라우트가 저장 전 대조(화면이 본 판과 같은가)와 저장 뒤 새 판에 쓴다. 결과지 상세(sessionDetail)와 같은 열을 읽는다 —
 * 다르면 상세가 준 판과 라우트가 만든 판이 늘 어긋나 저장마다 충돌한다.
 */
export async function scoreRows(sessionId: string): Promise<ScoreRows> {
  const [{ data: mk, error: e1 }, { data: ss, error: e2 }, { data: st, error: e3 }, { data: wa, error: e4 }] = await Promise.all([
    sb().from('reading_marks').select('item_code, correct').eq('session_id', sessionId),
    sb().from('sentence_scores').select('item_code, words, marks').eq('session_id', sessionId),
    sb().from('sentence_times').select('item_code, seconds').eq('session_id', sessionId),
    sb().from('writing_answers').select('item_code, can_write').eq('session_id', sessionId),
  ])
  fail(e1); fail(e2); fail(e3); fail(e4)
  return {
    marks: (mk ?? []) as ScoreRows['marks'], sentences: (ss ?? []) as ScoreRows['sentences'],
    times: (st ?? []) as ScoreRows['times'], writing: (wa ?? []) as ScoreRows['writing'],
  }
}

/**
 * 담당자의 쓰기 채점 저장 — **스캔본 방식 검사만**(라우트가 쓰기 방식을 확인한다).
 * 화면에서 바로 표시한 검사의 쓰기는 여전히 검사 중 입력이 유일한 채점 경로이고 여기서 고치지 않는다
 * (그 근거는 사용자 확정 2026-08-13 — 쓰기는 녹음이 없어 검사자 입력이 유일한 채점 경로). 저장 위치는 제출과 같다 — 낱말 쓰기(G1) writing_answers, 문장 쓰기(G2)
 * sentence_scores의 sw.. 코드 — 그래야 채점·결과보고서가 방식과 무관하게 같은 경로로 읽는다.
 * 「보낸 것이 전부」(PUT 의미)는 다른 채점과 같다: 지운 칸의 옛 값이 남지 않게 교체한다.
 */
export async function saveWriting(
  sessionId: string, kind: 'word' | 'sentence', entries: SentenceScore[], ownedCodes: string[],
): Promise<void> {
  if (kind === 'word')
    await replaceOwnedRows('writing_answers', sessionId,
      entries.map(e => ({ session_id: sessionId, item_code: e.itemCode, can_write: e.words >= 1 })), ownedCodes)
  else
    await replaceOwnedRows('sentence_scores', sessionId,
      // marks를 늘 싣는다 — 빼면 upsert가 옛 O/X를 남겨 words와 어긋난다(migration 011 check가 막지만 저장이 실패한다)
      entries.map(e => ({ session_id: sessionId, item_code: e.itemCode, words: e.words, marks: e.marks ?? null })), ownedCodes)
}

/**
 * 세션의 `ownedCodes` 행을 `rows`로 **교체**한다 — "보낸 것이 전부"(PUT 의미).
 * upsert만 하면 채점자가 화면에서 지운 칸의 옛 값이 DB에 남아, 화면 총점과 저장된 총점이
 * 어긋난 채로 결과지가 나간다.
 * 순서가 중요하다: 먼저 지우고 넣으면, 넣기가 실패했을 때(네트워크·제약 위반) 이미 지워진
 * 기존 점수가 복구되지 않는다 — 채점자의 작업이 통째로 사라진다. 그래서 넣기를 먼저 하고
 * 이번에 보내지 않은 행만 지운다. 중간에 실패해도 기존 값은 남는다.
 */
async function replaceOwnedRows(
  table: 'sentence_scores' | 'sentence_times' | 'writing_answers', sessionId: string,
  rows: { item_code: string }[], ownedCodes: string[],
): Promise<void> {
  if (rows.length > 0) {
    const { error } = await sb().from(table).upsert(rows, { onConflict: 'session_id,item_code' })
    fail(error)
  }
  const keep = rows.map(r => r.item_code)
  const stale = sb().from(table).delete()
    .eq('session_id', sessionId)
    .in('item_code', ownedCodes)
  const { error: delErr } = await (keep.length > 0
    ? stale.not('item_code', 'in', `(${keep.join(',')})`)
    : stale)
  fail(delErr)
}

/** 세션 존재·제출 상태 + 학년·양식 조회(업로드/제출 가드용).
 *  학년·양식을 함께 돌려주는 이유: 어떤 문항 코드가 유효한지는 세션의 검사지에 따라 다르므로
 *  라우트가 세션의 양식(`formOfSession`)으로 검증해야 한다. 어차피 같은 행을 읽으니 질의는 늘지 않는다. */
export async function sessionState(sessionId: string): Promise<{
  state: 'missing' | 'open' | 'submitted'; grade: number
  /** 검사 당시 양식(migration 008, 이전 세션은 null) — `formOfSession`에 학년과 함께 넘긴다 */
  form_id: string | null
  /** 쓰기 방식 — 관리자 채점 라우트가 「스캔본 검사만 쓰기를 고칠 수 있다」를 판정한다 */
  writingMode: WritingMode
}> {
  const { data, error } = await sb().from('sessions')
    .select('submitted_at, grade, form_id, writing_mode').eq('id', sessionId).maybeSingle()
  fail(error)
  if (!data) return { state: 'missing', grade: 0, form_id: null, writingMode: 'screen' }
  return {
    state: data.submitted_at ? 'submitted' : 'open', grade: data.grade as number, form_id: (data.form_id as string | null) ?? null,
    writingMode: data.writing_mode === 'scan' ? 'scan' : 'screen',
  }
}

/** 세션당 녹음 행 수(업로드 총량 상한 검사용). */
export async function countSessionRecordings(sessionId: string): Promise<number> {
  const { count, error } = await sb().from('recordings')
    .select('id', { count: 'exact', head: true }).eq('session_id', sessionId)
  fail(error)
  return count ?? 0
}

/** 스토리지 객체 1건 제거(업로드 후 DB insert 실패 시 보상 정리). */
export async function removeStorageObject(path: string): Promise<void> {
  const { error } = await sb().storage.from('recordings').remove([path])
  fail(error)
}

/** storage list() 페이지 크기. supabase-js 기본값도 100이지만, 아래 페이지네이션 루프가
 *  "기본값이 곧 전부"라고 오해하지 않도록 명시한다. */
const STORAGE_LIST_PAGE = 100

/**
 * 관리자 세션 삭제(PII 파기): 스토리지 {id}/ 프리픽스 객체 전체 제거 후 행 삭제
 * (FK CASCADE로 recordings·writing_answers 정리).
 * - list()는 기본 100개까지만 반환하므로 반드시 페이지네이션으로 전부 수집한다
 *   (세션당 녹음 상한 200개 — 한 페이지만 지우면 음성 파일이 고아로 잔존한다).
 * - 스토리지 → 행 순서 유지: 중간 실패 시 세션 행이 남아 관리자가 재시도할 수 있다.
 */
export async function deleteSession(id: string): Promise<void> {
  // 녹음과 쓰기 기록지 스캔본(아이 필적) 둘 다 {id}/ 아래에 있다 — 둘 다 지운 뒤에 행을 지운다.
  for (const bucket of ['recordings', SCAN_BUCKET] as const) {
    const paths = await listPrefix(bucket, id)
    if (paths.length > 0) {
      const { error: rmErr } = await sb().storage.from(bucket).remove(paths)
      fail(rmErr)
    }
  }
  const { error } = await sb().from('sessions').delete().eq('id', id)
  fail(error)
}

/** 버킷의 {prefix}/ 아래 객체 경로 전부 — list()는 한 번에 100개까지라 페이지를 넘기며 모은다. */
async function listPrefix(bucket: string, prefix: string): Promise<string[]> {
  const paths: string[] = []
  for (let offset = 0; ; offset += STORAGE_LIST_PAGE) {
    const { data: objs, error: listErr } = await sb().storage.from(bucket)
      .list(prefix, { limit: STORAGE_LIST_PAGE, offset })
    fail(listErr)
    if (!objs || objs.length === 0) break
    paths.push(...objs.map(o => `${prefix}/${o.name}`))
    if (objs.length < STORAGE_LIST_PAGE) break
  }
  return paths
}

// ---------- 쓰기 기록지 스캔본 (migration 006) ----------

/** 스캔본 버킷. 비공개 — 관리자에게만 서명 URL을 준다. 선생님은 올리기만 한다. */
const SCAN_BUCKET = 'writing-scans'

export interface WritingScanRow {
  session_id: string; path: string; content_type: string; bytes: number; uploaded_at: string
}

/** 스캔본을 올릴 수 있는지 판단할 재료 — 한 번의 조회로 가져온다(라우트가 판정한다). */
export interface ScanUploadTarget {
  class_code_id: string; child_no: number; grade: number; form_id: string | null
  /** 검사 시작 시각 — 학기 구분용(스캔본 대상은 학기를 가리지 않는다 — 올리기 라우트, 2026-11-07) */
  started_at: string
  submitted_at: string | null; writing_mode: WritingMode
  writing_answers: { item_code: string }[]; sentence_scores: { item_code: string }[]
  scan: WritingScanRow | null
}

/** 1:1 관계 select는 객체로, 아니면 배열로 온다 — 어느 쪽이든 행 하나(또는 null)로 맞춘다. */
function one<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

export async function scanUploadTarget(sessionId: string): Promise<ScanUploadTarget | null> {
  const { data, error } = await sb().from('sessions')
    .select('class_code_id, child_no, grade, form_id, started_at, submitted_at, writing_mode, writing_answers(item_code), sentence_scores(item_code), '
      + 'writing_scans(session_id, path, content_type, bytes, uploaded_at)')
    .eq('id', sessionId).maybeSingle()
  fail(error)
  if (!data) return null
  const r = data as unknown as Omit<ScanUploadTarget, 'scan'> & { writing_scans: WritingScanRow | WritingScanRow[] | null }
  return {
    class_code_id: r.class_code_id, child_no: r.child_no, grade: r.grade, form_id: r.form_id ?? null, started_at: r.started_at,
    submitted_at: r.submitted_at, writing_mode: r.writing_mode,
    writing_answers: r.writing_answers ?? [], sentence_scores: r.sentence_scores ?? [], scan: one(r.writing_scans),
  }
}

/**
 * 같은 학급·같은 번호 아이의 **가장 최근에 제출된 검사** id — 스캔본이 붙을 검사(lib/results-view
 * scanTargetSession과 같은 규칙, started_at 기준). 제출된 검사가 없으면 null.
 * 올리기 라우트가 화면이 보낸 검사와 대조한다 — 열어 둔 지 오래된 결과지 탭은 그사이 제출된 재검사를 몰라,
 * 새 기록지를 앞 차수 검사에 붙인다(QR에는 반과 번호만 있다).
 * 학기로 거르지 않는다 — 라우트가 보낸 검사가 **지금 학기**인지 먼저 확인하므로(학기 구분, 2026-11-05), 그 검사가 학급·번호
 * 전체에서 가장 최근 제출이면 지금 학기 안에서도 가장 최근 제출이다(지금 학기보다 뒤의 검사는 없다).
 */
export async function latestSubmittedSessionId(classCodeId: string, childNo: number): Promise<string | null> {
  const { data, error } = await sb().from('sessions').select('id')
    .eq('class_code_id', classCodeId).eq('child_no', childNo).not('submitted_at', 'is', null)
    .order('started_at', { ascending: false }).limit(1)
  fail(error)
  return (data?.[0] as { id: string } | undefined)?.id ?? null
}

export async function uploadScanObject(path: string, bytes: Buffer, mime: string): Promise<void> {
  const doUpload = () => sb().storage.from(SCAN_BUCKET).upload(path, bytes, { contentType: mime, upsert: false })
  let { error } = await doUpload()
  if (!error) return
  ;({ error } = await doUpload())  // 일시 오류는 한 번 더(녹음 업로드와 같은 방침)
  // 경로가 매번 새것이라 「이미 있음」은 첫 시도가 저장됐는데 응답만 끊긴 것이다 — 성공으로 본다
  if (error && /exist|duplicate/i.test(error.message)) return
  if (error) throw new Error(`스캔본 업로드 실패: ${error.message}`)
}

/** 스캔본 행을 넣거나 바꾼다(세션당 한 장). */
export async function upsertWritingScan(r: { sessionId: string; path: string; contentType: string; bytes: number }): Promise<void> {
  const { error } = await sb().from('writing_scans').upsert({
    session_id: r.sessionId, path: r.path, content_type: r.contentType, bytes: r.bytes,
    uploaded_at: new Date().toISOString(),
  }, { onConflict: 'session_id' })
  fail(error)
}

/** 스캔본 행을 앞 상태로 되돌린다 — 옛 행이 있었으면 그 값으로, 없었으면 지운다(업로드 경쟁의 보상). */
export async function restoreWritingScan(sessionId: string, prev: WritingScanRow | null): Promise<void> {
  const { error } = await (prev
    ? sb().from('writing_scans').upsert(prev, { onConflict: 'session_id' })
    : sb().from('writing_scans').delete().eq('session_id', sessionId))
  fail(error)
}

/** 지금 붙어 있는 스캔본의 올린 시각 — 담당자가 **본 그림**으로 채점하는지 저장 라우트가 대조한다. 없으면 null. */
export async function scanUploadedAt(sessionId: string): Promise<string | null> {
  const { data, error } = await sb().from('writing_scans').select('uploaded_at').eq('session_id', sessionId).maybeSingle()
  fail(error)
  return (data as { uploaded_at: string } | null)?.uploaded_at ?? null
}

export async function removeScanObjects(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const { error } = await sb().storage.from(SCAN_BUCKET).remove(paths)
  fail(error)
}

export async function signedScanUrl(path: string): Promise<string> {
  const { data, error } = await sb().storage.from(SCAN_BUCKET).createSignedUrl(path, 3600)
  fail(error)
  return data!.signedUrl
}

/**
 * 담당자의 「연결 해제」 — 다른 아이 기록지가 잘못 붙었을 때(또는 스캔본 없이 잘못 넣은 쓰기를 지울 때).
 * 스캔본(파일·행)과 **그 스캔본으로 넣은 쓰기 채점**을 함께 지워 「스캔 대기」로 되돌린다. 채점만 남기면
 * 근거 그림 없이 점수가 남는다.
 * 채점 → 행 → 파일 순서: 어디서 실패해도 **행이 가리키는 파일은 남아 있다** — 결과지가 열리고 다시 누를 수
 * 있다. 파일을 먼저 지우면 그 뒤가 실패했을 때 행이 없는 파일을 가리켜 서명 URL부터 실패한다. 마지막 파일
 * 삭제가 실패하면 고아 파일일 뿐이고(가리키는 행이 없다) 검사를 지울 때 폴더째 정리된다 — 로그만 남긴다.
 */
export async function unlinkWritingScan(
  sessionId: string, kind: 'word' | 'sentence', ownedCodes: string[],
): Promise<void> {
  await saveWriting(sessionId, kind, [], ownedCodes)
  const { error } = await sb().from('writing_scans').delete().eq('session_id', sessionId)
  fail(error)
  try {
    await removeScanObjects(await listPrefix(SCAN_BUCKET, sessionId))
  } catch (e) {
    console.error('[unlinkWritingScan] 스캔본 파일 정리 실패(행은 지웠다)', e)
  }
}

/**
 * 아동 식별값(번호·이름·성별·생년월일)을 고친다. 세션이 없으면 `null`을 돌려준다 —
 * 호출부가 404와 500(장애)을 구분할 수 있게(`sessionDetail`과 같은 규약).
 *
 * **점수는 건드리지 않는다.** 녹음도 옮기지 않는다 — 저장 경로가
 * `{sessionId}/{itemCode}_{attemptNo}`라 아동 번호·이름이 들어가지 않기 때문이다.
 * 번호를 고쳐도 파일이 고아가 되지 않는 것이 이 기능을 안전하게 만드는 전제다.
 *
 * `original_identity`는 **처음 고칠 때만** 채운다(`?? 현재값`). 두 번째 수정에서 덮어쓰면
 * "처음 들어온 값"을 잃어, 잘못 고친 것을 되돌릴 근거가 사라진다.
 */
export async function updateSessionIdentity(
  id: string,
  v: { childNo: number; name: string; gender: string; birthYmd: string },
): Promise<SessionRow | null> {
  // 원본 보존 여부를 판단하려면 현재 값을 먼저 읽어야 한다. 읽기와 쓰기 사이에 다른
  // 관리자가 같은 세션을 고치면 나중 쓰기가 이긴다 — 관리자는 소수라 낙관적으로 둔다.
  const { data: cur, error: readErr } = await sb()
    .from('sessions').select(SESSION_COLS).eq('id', id).maybeSingle()
  fail(readErr)
  if (!cur) return null
  const prev = cur as unknown as SessionRow

  const { data, error } = await sb().from('sessions').update({
    child_no: v.childNo, child_name: v.name, gender: v.gender, birth_ymd: v.birthYmd,
    edited_at: prev.edited_at ?? new Date().toISOString(),
    original_identity: prev.original_identity ?? {
      child_no: prev.child_no, child_name: prev.child_name,
      gender: prev.gender, birth_ymd: prev.birth_ymd,
    },
  }).eq('id', id).select(SESSION_COLS).maybeSingle()
  fail(error)
  return (data as unknown as SessionRow) ?? null
}

export async function uploadRecording(path: string, bytes: Buffer, mime: string): Promise<void> {
  const doUpload = () => sb().storage.from('recordings')
    .upload(path, bytes, { contentType: mime, upsert: true })
  let { error } = await doUpload()
  // 스토리지 일시 오류는 즉시 한 번 더 쏘면 대부분 넘어간다. 1회로 끊는 이유: 검사 화면은
  // 녹음을 낙관적으로 "완료"로 표시하고 뒤에서 올리므로, 여기서 오래 끌수록 실패가 재시도
  // 배너에 늦게 뜬다 — 아이는 이미 다음 문항으로 넘어간 뒤다.
  if (error) ({ error } = await doUpload())
  if (error) throw new Error(`녹음 업로드 실패: ${error.message}`)
}

export async function signedAudioUrl(path: string): Promise<string> {
  const { data, error } = await sb().storage.from('recordings').createSignedUrl(path, 3600)
  fail(error)
  return data!.signedUrl
}

// ---------- 학급 코드 (스펙 2026-08-13 — 관리자 발급, 세션 생성이 비정규화 복사) ----------

export interface ClassCodeRow {
  id: string
  code: string
  school_region: string; school_id: string; school_name: string
  grade: number; class_no: number
  teacher_name: string; teacher_phone: string | null; teacher_email: string | null
  created_at: string
  /** 'pending' = 교사 신청 접수만 된 상태(관리자 승인 전) — 검사 시작에 쓸 수 없다 */
  status: 'pending' | 'active'
  /** 신청 접수 시각. 관리자 직접 발급분은 null(승인 절차를 거치지 않았다) */
  applied_at: string | null
  /** 신청 순번(migration 010) — 아동 코드 `017-03`의 앞자리(lib/child-code). DB 시퀀스가 매기고 앱은 넣지 않는다.
   *  6자리 코드 대신 쓰는 이유는 migration 010 주석(형식은 담당자 확정 2026-11-06, 6자리 코드 대신 순번은 사용자 확정 2026-11-05) */
  apply_seq: number
  /** 학년도(migration 012) — DB 기본값이 만들 때의 학년도(한국 시각 3월 시작)를 넣고 앱은 넣지 않는다. 지난 학년도 학급은 새 검사를
   *  막고 결과 보기는 둔다(`pastSchoolYear`, 사용자 확정 2026-11-29) */
  school_year: number
  /** 신청한 선생님의 역할(migration 013) — homeroom 담임, basic 기초학습 담당. 관리자 직접 발급과 기존 행은 담임.
   *  화면과 메일의 「담임」 표기가 이 값을 따른다(lib/format `roleLabel`) */
  applicant_role: 'homeroom' | 'basic'
  /** 한 신청서로 함께 들어온 학급 묶음(migration 013). null = 혼자 들어온 학급. 승인은 묶음 단위로 한 번에 */
  apply_batch: string | null
}

const CLASS_CODE_COLS = 'id, code, school_region, school_id, school_name, grade, class_no, teacher_name, teacher_phone, teacher_email, created_at, status, applied_at, apply_seq, school_year, applicant_role, apply_batch'

export interface NewClassCodeInput {
  code: string
  schoolRegion: string; schoolId: string; schoolName: string
  grade: number; classNo: number
  teacherName: string
  /** 전화·이메일 중 하나는 non-null(스키마가 보장). 전화는 하이픈 없는 숫자만 */
  teacherPhone: string | null; teacherEmail: string | null
}

/** unique 충돌이면 'duplicate' — 라우트가 새 코드로 재시도한다(23505 = unique_violation). */
export async function insertClassCode(c: NewClassCodeInput): Promise<ClassCodeRow | 'duplicate'> {
  const { data, error } = await sb().from('class_codes').insert({
    code: c.code,
    school_region: c.schoolRegion, school_id: c.schoolId, school_name: c.schoolName,
    grade: c.grade, class_no: c.classNo,
    teacher_name: c.teacherName, teacher_phone: c.teacherPhone, teacher_email: c.teacherEmail,
  }).select(CLASS_CODE_COLS).single()
  if ((error as { code?: string } | null)?.code === '23505') return 'duplicate'
  fail(error)
  return data as unknown as ClassCodeRow
}

/**
 * 교사 신청 접수: pending 코드 + 명단을 넣는다.
 * supabase 클라이언트에는 트랜잭션이 없어, 명단 삽입이 실패하면 코드 행을 지워 되돌린다 —
 * 명단 없는 pending이 남으면 승인 화면에 빈 학급이 떠서 관리자가 판단할 수 없다.
 * (cascade가 있으므로 코드 행 삭제로 부분 삽입된 명단도 함께 정리된다.)
 *
 * 빈 명단은 막지 않는다 — 최소 1명 규칙은 `applySchema`(schema.ts)가 단일 소스로 갖는다.
 * 여기서 한 번 더 세면 규칙이 두 곳으로 갈라져, 고칠 때 한쪽만 고치게 된다.
 */
export async function insertApplication(
  c: NewClassCodeInput, roster: RosterChild[],
  /** 신청한 선생님의 역할과 한 신청서로 함께 들어온 반 묶음(migration 013) — 없으면 담임 한 반 */
  opts: { role?: 'homeroom' | 'basic'; batch?: string | null } = {},
): Promise<ClassCodeRow | 'duplicate'> {
  const { data, error } = await sb().from('class_codes').insert({
    code: c.code,
    school_region: c.schoolRegion, school_id: c.schoolId, school_name: c.schoolName,
    grade: c.grade, class_no: c.classNo,
    teacher_name: c.teacherName, teacher_phone: c.teacherPhone, teacher_email: c.teacherEmail,
    status: 'pending', applied_at: new Date().toISOString(),
    applicant_role: opts.role ?? 'homeroom', apply_batch: opts.batch ?? null,
  }).select(CLASS_CODE_COLS).single()
  if ((error as { code?: string } | null)?.code === '23505') return 'duplicate'
  fail(error)
  const row = data as unknown as ClassCodeRow

  const { error: e2 } = await sb().from('class_roster').insert(roster.map(r => ({
    class_code_id: row.id, child_no: r.childNo, child_name: r.name,
    gender: r.gender, birth_ymd: r.birthYmd,
  })))
  if (e2) {
    const { error: rollbackErr } = await sb().from('class_codes').delete().eq('id', row.id)
    // 롤백까지 실패하면 명단 없는 pending이 그대로 남는다. 자동 정리 경로가 없으므로
    // 코드를 에러 문구에 실어, 로그를 본 사람이 무엇을 지워야 하는지 알 수 있게 한다.
    if (rollbackErr) throw new Error(`${e2.message} (pending 코드 ${row.code} 롤백 실패 — 수동 삭제 필요)`)
    fail(e2)
  }
  return row
}

/**
 * 승인: pending → active. 멱등 — 이미 active면 already:true로 알려 라우트가 승인 메일을
 * 다시 보내지 않게 한다(더블클릭·새로고침 재전송 방지).
 *
 * 가드를 여기 두는 이유: `.eq('status','pending')`이 붙은 **업데이트 한 방**만이 경쟁 없이
 * "내가 pending을 active로 바꾼 첫 호출인지"를 판정한다. 라우트가 먼저 조회해 확인하면
 * 조회~업데이트 사이에 다른 탭이 승인해도 둘 다 "내가 했다"로 보고 메일이 두 번 나간다.
 *
 * 업데이트 0건인데 행이 여전히 pending이면 던진다. **정상 경로로는 일어날 수 없다** —
 * service role 클라이언트라 RLS가 걸릴 일도 없고, 같은 행을 겨냥한 두 승인 중 하나는 반드시
 * active를 본다. 즉 이 분기는 원인을 아는 복구 로직이 아니라 이상 감지기다(공짜이고
 * fail-closed라 남겨 둔다). 그래도 already:true로 뭉개면 안 되는 이유는 분명하다 —
 * 라우트가 메일을 건너뛰어 교사는 코드를 못 받고 관리자는 보냈다고 생각한다.
 */
export async function approveClassCode(
  id: string,
): Promise<{ row: ClassCodeRow; already: boolean } | null> {
  const { data, error } = await sb().from('class_codes')
    .update({ status: 'active' }).eq('id', id).eq('status', 'pending')
    .select(CLASS_CODE_COLS)
  fail(error)
  if ((data ?? []).length > 0) return { row: data![0] as unknown as ClassCodeRow, already: false }
  const { data: cur, error: e2 } = await sb().from('class_codes')
    .select(CLASS_CODE_COLS).eq('id', id).maybeSingle()
  fail(e2)
  if (!cur) return null
  const row = cur as unknown as ClassCodeRow
  if (row.status !== 'active') throw new Error(`승인이 반영되지 않았습니다(코드 ${row.code}) — 다시 시도해 주세요.`)
  return { row, already: true }
}

/**
 * 신청 승인 — 한 신청서로 함께 들어온 반(묶음, migration 013)은 **한 번에** 승인한다(체크리스트 3.19·3.20 — 기초학습 담당이 여러 반을
 * 신청하면 메일 한 통에 반별 코드를 받는다). 누른 반은 `approveClassCode`(멱등 가드)로, 나머지는 묶음의 pending만 active로 바꾼다.
 * 다른 탭이 일부만 승인했어도 남은 반을 마저 승인한다. `already`는 이 호출이 아무 반도 승인하지 않았을 때만 true(그때는 메일을 다시
 * 보내지 않는다). `rows`는 묶음의 모든 반(학년·반 순) — 묶음이 아니면 그 반 하나.
 */
export async function approveApplication(id: string): Promise<{ rows: ClassCodeRow[]; already: boolean } | null> {
  const r = await approveClassCode(id)
  if (!r) return null
  const batch = r.row.apply_batch
  if (!batch) return { rows: [r.row], already: r.already }
  const { data: upd, error } = await sb().from('class_codes')
    .update({ status: 'active' }).eq('apply_batch', batch).eq('status', 'pending').select('id')
  fail(error)
  const { data: all, error: e2 } = await sb().from('class_codes')
    .select(CLASS_CODE_COLS).eq('apply_batch', batch).order('grade').order('class_no')
  fail(e2)
  const rows = (all ?? []) as unknown as ClassCodeRow[]
  if (rows.some(x => x.status !== 'active')) throw new Error(`승인이 반영되지 않았습니다(묶음 ${batch}) — 다시 시도해 주세요.`)
  return { rows, already: r.already && (upd ?? []).length === 0 }
}

/** 명단 1줄. 신청 때 올라온 값은 고치지 않는다(틀렸으면 반려 = 삭제 후 재신청) — 바뀌는 것은 **빼기·되살리기**와
 *  검사 중 **추가**뿐이다(migration 009). 전학 간 아이를 명단에서 빼고 검사 기록은 남기는 것은 담당자 확정(2026-11-06, 답장에 대한 회신 원문 「오케이 고마워!!」).
 *  담임·관리자 둘 다·되살리기·검사 중 추가는 사용자 확정(2026-11-05) — 담당자 회신 아님. */
export interface RosterRow {
  child_no: number; child_name: string; gender: '남' | '여'; birth_ymd: string
  /** 검사 중 추가한 아이의 법정대리인 동의 확인 시각. null = 신청 때 함께 올라온 아이(확인은 학급의 `applied_at`) */
  consented_at: string | null
}

/** 관리 화면(관리자 명단·교사 결과지)용 — 뺀 아이까지. `removed`면 명단에서 뺀 아이다. */
export type ManagedRosterRow = RosterRow & { removed: boolean }

/** **명단에 있는** 아이만(뺀 아이 제외) — 시작 화면 드롭다운·명단 모드 세션 생성·결과지 표가 쓴다. **번호 순**으로
 *  고정한다 — 관리자는 이 표를 교사가 보낸 명렬표와 줄을 맞춰 보며 검토하므로, 순서가 흔들리면 같은 명단인지 눈으로
 *  확인할 수 없다. */
export async function listRoster(classCodeId: string): Promise<RosterRow[]> {
  const { data, error } = await sb().from('class_roster')
    .select('child_no, child_name, gender, birth_ymd, consented_at')
    .eq('class_code_id', classCodeId).is('removed_at', null).order('child_no')
  fail(error)
  return (data ?? []) as unknown as RosterRow[]
}

/** 뺀 아이까지 전부(번호 순) — 빼기·되살리기 화면이 쓴다. */
export async function listRosterAll(classCodeId: string): Promise<ManagedRosterRow[]> {
  const { data, error } = await sb().from('class_roster')
    .select('child_no, child_name, gender, birth_ymd, consented_at, removed_at')
    .eq('class_code_id', classCodeId).order('child_no')
  fail(error)
  return ((data ?? []) as unknown as (RosterRow & { removed_at: string | null })[])
    .map(({ removed_at, ...r }) => ({ ...r, removed: removed_at != null }))
}

/** 명단 행이 하나라도 있는 학급인가(뺀 아이 포함) — 명단 없이 운영하는 학급(관리자 직접 발급)에는 검사 중 추가를 하지
 *  않는다. 그 학급은 처음부터 직접 입력으로 검사하는 곳이라, 몇 명만 명단에 생기면 드롭다운과 직접 입력이 섞인다. */
export async function hasRoster(classCodeId: string): Promise<boolean> {
  const { count, error } = await sb().from('class_roster')
    .select('child_no', { count: 'exact', head: true }).eq('class_code_id', classCodeId)
  fail(error)
  return (count ?? 0) > 0
}

/** 명단에서 빼기(`removed: true`) · 되살리기(`false`). 검사 기록은 건드리지 않는다 — 세션은 명단이 아니라 학급 코드에
 *  붙어 있다. 그 번호의 행이 없으면 'missing'. 같은 상태로 다시 불러도 'ok'(두 화면이 같은 아이를 동시에 눌러도 된다). */
export async function setRosterRemoved(
  classCodeId: string, childNo: number, removed: boolean,
): Promise<'ok' | 'missing'> {
  const { data, error } = await sb().from('class_roster')
    .update({ removed_at: removed ? new Date().toISOString() : null })
    .eq('class_code_id', classCodeId).eq('child_no', childNo).select('child_no')
  fail(error)
  return (data ?? []).length > 0 ? 'ok' : 'missing'
}

/**
 * 검사 중 명단에 추가(시작 화면 「명단에 없는 학생이에요」 + 「명단에 추가」 체크). 사용자 확정(2026-11-05) — 직접
 * 입력한 아이는 다음 검사(재검사·다음 학기) 때 드롭다운에 없어 매번 다시 쳐야 했고, 오타가 나면 같은 아이로 이어지지 않았다.
 * - 그 번호가 명단에 **있으면** 'exists' — 덮어쓰지 않는다(시작 화면이 「N번은 명단의 ○○ 학생 번호예요」로 미리 알린다).
 * - 그 번호가 **뺀 아이** 자리면 그 행을 새 값으로 덮어 되살린다(번호는 학급 안에서 unique — 전학 간 아이의 번호를 받은 경우).
 * - 없으면 새로 넣는다. 동시에 두 기기가 같은 번호를 넣으면 unique 충돌(23505)이 나고 뒤의 것이 'exists'다.
 */
export async function addRosterChild(
  classCodeId: string,
  child: { childNo: number; name: string; gender: '남' | '여'; birthYmd: string },
  consentedAt: string,
): Promise<'added' | 'exists'> {
  const values = {
    child_name: child.name, gender: child.gender, birth_ymd: child.birthYmd,
    removed_at: null, consented_at: consentedAt,
  }
  // 뺀 자리 되살리기 — removed_at이 있는 행만 바꾼다(명단에 있는 아이는 이 조건에 걸리지 않아 덮이지 않는다)
  const { data: revived, error: e1 } = await sb().from('class_roster').update(values)
    .eq('class_code_id', classCodeId).eq('child_no', child.childNo).not('removed_at', 'is', null)
    .select('child_no')
  fail(e1)
  if ((revived ?? []).length > 0) return 'added'
  const { error: e2 } = await sb().from('class_roster')
    .insert({ class_code_id: classCodeId, child_no: child.childNo, ...values })
  if ((e2 as { code?: string } | null)?.code === '23505') return 'exists'
  fail(e2)
  return 'added'
}

/** 명단 + 각 아동의 검사 상태. 드롭다운이 "검사함"을 표시하기 위한 것 —
 *  학급 세션을 한 번에 읽어 childTestState와 같은 판정을 번호별로 만든다.
 *  **지금 학기(lib/format termKeyOf — 시작 시각의 KST 학년도·학기) 검사만 센다** — 학급 코드는 만료가 없어 같은 반이 1학기 코드로
 *  2학기에도 검사한다. 1학기 검사까지 세면 2학기 시작 화면에 「검사함」·「검사 완료 N명」·스캔 대기가 1학기 것으로 찬다
 *  (사용자 확정 2026-11-05, 담당자 회신 아님).
 *  (verify-code의 옛 방침 "번호 목록을 만들지 않는다"는 명단 도입으로 뒤집혔다:
 *   코드 소지 = 학급 접근이라는 전제에서, 명단을 주면서 검사 여부만 숨기는 것은 무의미하다.)
 *  참고(advisory, 실제 고치지는 않음): 직접 입력 모드로 만든 세션의 child_no가 우연히 명단의
 *  번호와 같으면, 그 세션이 명단에 없는 아이 것이라도 이 함수는 명단의 그 번호를 "검사함"으로
 *  표시한다 — child_no만으로 매칭하고 명단 소속 여부까지 확인하지 않기 때문이다. */
export async function rosterWithTested(
  classCodeId: string,
  /** 쓰기 문항 코드인지 — sentence_scores에 문장 읽기(rs..)와 문장 쓰기(sw..)가 섞여 있어 가려낸다(학년 양식이 정한다) */
  isWritingCode: (code: string) => boolean,
): Promise<{
  roster: {
    childNo: number; name: string; gender: '남' | '여'; birthYmd: string
    tested: 'submitted' | 'inProgress' | null
    /** 쓰기 상태(가장 최근에 제출된 검사 기준) — 기록지 인쇄 창이 「화면 입력함·스캔 올림·스캔 대기」를 보인다. 검사가 없으면 null */
    writing: ScanTargetState | null
  }[]
  /** 스캔본을 기다리는 아이 수(명단 밖 직접 입력 아이 포함, **명단에서 뺀 아이 제외**, 위 쓰기 상태 기준) — 시작 화면 「현재 검사 상황」 블록 */
  scanPending: number
}> {
  // 뺀 아이까지 읽어 번호를 가린다 — 뺀 아이는 교사 결과지의 올리기 대상(표)에 없어 스캔본을 올릴 길이 없다.
  // 세면 「스캔 대기 N명」이 영영 줄지 않는다(2026-11-07 통합 점검)
  const all = await listRosterAll(classCodeId)
  const roster = all.filter(r => !r.removed)
  const removedNos = new Set(all.filter(r => r.removed).map(r => r.child_no))
  const { data, error } = await sb().from('sessions')
    .select('child_no, started_at, submitted_at, writing_mode, writing_answers(item_code), sentence_scores(item_code), writing_scans(session_id)')
    .eq('class_code_id', classCodeId).order('started_at')
  fail(error)
  const term = termKeyOf(new Date().toISOString())
  const rows = (data ?? []) as unknown as ClassWritingRow[]
  const state = new Map<number, 'submitted' | 'inProgress'>()
  // 쓰기 상태는 스캔본이 붙을 검사 기준 — **가장 최근에 제출된 검사**, 없으면 가장 최근 검사
  // (lib/results-view scanTargetSession과 같은 규칙: 그만둔 재검사가 앞 차수의 스캔 대기를 가리지 않게).
  // started_at 오름차순이라 뒤에 오는 값이 더 최근이다.
  const writing = new Map<number, ScanTargetState>()
  // 쓰기 상태·스캔 대기는 **학기를 가리지 않는다**(사용자 확정 2026-11-07) — 기록지는 학기와 무관하게 그 아이의 가장 최근 제출 검사에
  // 붙어(올리기 라우트), 8월 말 검사의 스캔 대기는 9월 시작 화면에도 세야 한다. 「검사함」·「검사 완료 N명」만 지금 학기다.
  const submittedAny = new Set<number>()
  for (const s of rows) {
    if (removedNos.has(s.child_no)) continue
    if (termKeyOf(s.started_at) === term) {
      const cur = state.get(s.child_no)
      if (s.submitted_at) state.set(s.child_no, 'submitted')
      else if (cur !== 'submitted') state.set(s.child_no, 'inProgress')
    }
    if (!s.submitted_at && submittedAny.has(s.child_no)) continue
    if (s.submitted_at) submittedAny.add(s.child_no)
    writing.set(s.child_no, scanTargetState({
      // 컬럼은 not null default 'screen'이다 — 그래도 scan이 아닌 값은 전부 화면 방식으로 읽는다(스캔 대기로 잘못 세지 않게)
      submitted: !!s.submitted_at, mode: s.writing_mode === 'scan' ? 'scan' : 'screen', hasScan: one(s.writing_scans) !== null,
      hasWriting: [...(s.writing_answers ?? []), ...(s.sentence_scores ?? [])].some(x => isWritingCode(x.item_code)),
    }))
  }
  return {
    roster: roster.map(r => ({
      childNo: r.child_no, name: r.child_name, gender: r.gender, birthYmd: r.birth_ymd,
      tested: state.get(r.child_no) ?? null, writing: writing.get(r.child_no) ?? null,
    })),
    scanPending: [...writing.values()].filter(w => w === 'wait').length,
  }
}

interface ClassWritingRow {
  child_no: number; started_at: string; submitted_at: string | null; writing_mode: WritingMode
  writing_answers: { item_code: string }[] | null; sentence_scores: { item_code: string }[] | null
  writing_scans: { session_id: string } | { session_id: string }[] | null
}

export type ClassCodeListRow = ClassCodeRow & {
  sessions: { count: number }[]
  /** 신청 명단 인원 수. 목록에서 "몇 명 신청인지"를 보여줘 관리자가 명단을 펼칠지 판단한다
   *  (관리자 직접 발급분은 명단이 없어 0이다). */
  class_roster: { count: number }[]
}

export async function listClassCodes(): Promise<ClassCodeListRow[]> {
  const { data, error } = await sb().from('class_codes')
    .select(`${CLASS_CODE_COLS}, sessions(count), class_roster(count)`)
    .order('created_at', { ascending: false })
  fail(error)
  return (data ?? []) as unknown as ClassCodeListRow[]
}

/** 세션이 참조 중이면 'in_use'(23503 = foreign_key_violation — FK restrict가 최종 방어). */
export async function deleteClassCode(id: string): Promise<'ok' | 'in_use'> {
  const { error } = await sb().from('class_codes').delete().eq('id', id)
  if ((error as { code?: string } | null)?.code === '23503') return 'in_use'
  fail(error)
  return 'ok'
}

export async function findClassCode(code: string): Promise<ClassCodeRow | null> {
  const { data, error } = await sb().from('class_codes')
    .select(CLASS_CODE_COLS).eq('code', code).maybeSingle()
  fail(error)
  return (data as unknown as ClassCodeRow) ?? null
}

/** id로 코드 행 조회 — 결과지 토큰이 담는 주체가 id다. 없으면 null(.maybeSingle 관례). */
/** 세션의 학급과 시작 시각 — 학급 완료 알림(lib/class-notice)이 어느 학급, 어느 학기를 볼지 정한다. */
export async function sessionClassOf(sessionId: string): Promise<{ class_code_id: string; started_at: string } | null> {
  const { data, error } = await sb().from('sessions').select('class_code_id, started_at').eq('id', sessionId).maybeSingle()
  fail(error)
  return (data as { class_code_id: string; started_at: string } | null) ?? null
}

/** 학급 완료 알림을 이 학기에 보낼 권리를 잡는다(migration 014). 아직 이 학기에 보내지 않았으면 값을 적고 true —
 *  조건부 update 한 번이라 동시에 들어온 두 요청 중 하나만 true다. */
export async function claimClassNotice(classCodeId: string, kind: 'tested' | 'scored', term: string): Promise<boolean> {
  const col = kind === 'tested' ? 'tested_notice_term' : 'scored_notice_term'
  const { data, error } = await sb().from('class_codes').update({ [col]: term })
    .eq('id', classCodeId).or(`${col}.is.null,${col}.neq.${term}`).select('id')
  fail(error)
  return (data ?? []).length > 0
}

/** 메일을 보내지 못했으면 잡은 것을 놓는다 — 다음 제출, 채점 저장 때 다시 시도한다. */
export async function releaseClassNotice(classCodeId: string, kind: 'tested' | 'scored', term: string): Promise<void> {
  const col = kind === 'tested' ? 'tested_notice_term' : 'scored_notice_term'
  const { error } = await sb().from('class_codes').update({ [col]: null }).eq('id', classCodeId).eq(col, term)
  fail(error)
}

export async function findClassCodeById(id: string): Promise<ClassCodeRow | null> {
  const { data, error } = await sb().from('class_codes')
    .select(CLASS_CODE_COLS).eq('id', id).maybeSingle()
  fail(error)
  return (data as unknown as ClassCodeRow) ?? null
}

/** 교사 결과지용 세션 행 — `lib/results.ts`의 `ResultsSessionRow`와 모양을 맞춘다. */
export type ClassResultsRow = Pick<SessionRow,
  'id' | 'child_no' | 'child_name' | 'gender' | 'grade' | 'form_id' | 'birth_ymd' | 'checklist' | 'started_at' | 'submitted_at'
  | 'writing_mode'> & {
  recordings: { item_code: string }[]
  reading_marks: { item_code: string; correct: boolean }[]
  sentence_scores: { item_code: string; words: number; marks?: string | null }[]
  sentence_times: { item_code: string; seconds: number }[]
  writing_answers: { item_code: string; can_write: boolean }[]
  /** 스캔본이 올라왔으면 그 시각 — 1:1이라 행 하나 또는 null(select가 배열로 줄 때도 맞춘다) */
  writing_scan: { uploaded_at: string } | null
}

/**
 * 한 학급의 세션 전부 + 채점 행을 관계 select로 **한 번에**. 교사 결과지 목록·PDF가 쓴다.
 * started_at 오름차순 — 재검사 차수(1차·2차…)가 이 순서에서 나온다(lib/results.ts).
 * 세션당 5번 따로 읽으면 25명 반에서 125회가 된다.
 */
export async function classResults(classCodeId: string): Promise<ClassResultsRow[]> {
  const { data, error } = await sb().from('sessions')
    .select('id, child_no, child_name, gender, grade, form_id, birth_ymd, checklist, started_at, submitted_at, writing_mode, '
      + 'recordings(item_code), reading_marks(item_code, correct), '
      + 'sentence_scores(item_code, words, marks), sentence_times(item_code, seconds), '
      + 'writing_answers(item_code, can_write), writing_scans(uploaded_at)')
    .eq('class_code_id', classCodeId)
    .order('started_at')
  fail(error)
  return ((data ?? []) as unknown as (Omit<ClassResultsRow, 'writing_scan'> & {
    writing_scans: { uploaded_at: string } | { uploaded_at: string }[] | null
  })[]).map(({ writing_scans, ...r }) => ({ ...r, writing_scan: one(writing_scans) }))
}

/** 담임 이메일 수정 — 잘못 등록된 주소를 관리자가 바로잡는 유일한 경로(결과지 링크가 이 주소로만
 *  간다). 이 한 컬럼만 받는다: 학급 정보를 바꾸는 것은 임상 기록(세션에 복사된 값)과 어긋나게 한다. */
export async function updateClassCodeEmail(id: string, teacherEmail: string): Promise<ClassCodeRow | null> {
  const { data, error } = await sb().from('class_codes')
    .update({ teacher_email: teacherEmail }).eq('id', id)
    .select(CLASS_CODE_COLS).maybeSingle()
  fail(error)
  return (data as unknown as ClassCodeRow) ?? null
}

/** 같은 학급·같은 아동 번호의 기존 검사 상태 — 중복 검사 경고용.
 *  제출본이 하나라도 있으면 'submitted', 미제출만 있으면 'inProgress', 없으면 null.
 *  **지금 학기 검사만** 본다(rosterWithTested와 같은 규칙 — 1학기에 검사한 아이를 2학기에 검사하는 것은 재검사가 아니다).
 *  ⚠️ 번호 목록을 만들지 않는다 — 물어본 번호 하나에 대해서만 답한다(스펙 "중복 검사 경고"). */
export async function childTestState(
  classCodeId: string, childNo: number,
): Promise<'submitted' | 'inProgress' | null> {
  const { data, error } = await sb().from('sessions').select('started_at, submitted_at')
    .eq('class_code_id', classCodeId).eq('child_no', childNo)
  fail(error)
  const term = termKeyOf(new Date().toISOString())
  const rows = (data ?? []).filter(r => termKeyOf(r.started_at) === term)
  if (rows.length === 0) return null
  return rows.some(r => r.submitted_at) ? 'submitted' : 'inProgress'
}

/**
 * 그 번호가 **명단에서 뺀 아이** 자리인가 — 아니면(명단에 있음·명단에 없는 번호·명단 없는 학급) null, 뺀 자리면 그 번호로 이
 * 학급에 남은 검사가 있는지(`hasTests`, 학기 무관). 사용자 확정(2026-11-07, 담당자 회신 아님): 결과는 (학급, 번호)로 묶이므로
 * 전학 온 아이를 뺀 번호로 직접 입력하면 뺀 아이의 검사와 섞이고, 명단에 넣지 않으면 뺀 번호라 결과지 표에서 숨는다 —
 * 세션 생성(app/api/sessions)이 이것으로 막고, 시작 화면 확인 창(verify-code `removedNo`)이 미리 알린다.
 */
export async function removedRosterState(
  classCodeId: string, childNo: number,
): Promise<{ hasTests: boolean } | null> {
  const { data, error } = await sb().from('class_roster').select('removed_at')
    .eq('class_code_id', classCodeId).eq('child_no', childNo).maybeSingle()
  fail(error)
  if (!data || data.removed_at == null) return null
  const { count, error: e2 } = await sb().from('sessions')
    .select('id', { count: 'exact', head: true }).eq('class_code_id', classCodeId).eq('child_no', childNo)
  fail(e2)
  return { hasTests: (count ?? 0) > 0 }
}

// ---------- 관리자 로그인 레이트리밋 (DB 공유 저장소 — 서버리스에서도 유효) ----------

/** 해당 IP가 현재 잠금 상태인지 (실패 임계 도달 + 잠금시각 이내) */
export async function isLoginLocked(ip: string, maxFails: number): Promise<boolean> {
  const { data, error } = await sb().from('login_attempts')
    .select('fail_count, locked_until').eq('ip', ip).maybeSingle()
  fail(error)
  if (!data) return false
  return data.fail_count >= maxFails && !!data.locked_until && new Date(data.locked_until) > new Date()
}

/** 해당 키(IP 또는 글로벌 버킷)의 현재 누적 실패 수(없으면 0). 글로벌 백오프 지연 계산용. */
export async function loginFailureCount(ip: string): Promise<number> {
  const { data, error } = await sb().from('login_attempts')
    .select('fail_count').eq('ip', ip).maybeSingle()
  fail(error)
  return data?.fail_count ?? 0
}

/** 로그인 실패 1건 기록 (fail_count 원자적 증가, 잠금시각 갱신). read-then-write 경쟁조건을 피하기 위해 RPC로 위임. */
export async function recordLoginFailure(ip: string, lockMs: number): Promise<void> {
  const { error } = await sb().rpc('record_login_failure', { p_ip: ip, p_lock_ms: lockMs })
  fail(error)
}

/** 로그인 성공 시 해당 IP 실패 기록 제거 */
export async function clearLoginFailures(ip: string): Promise<void> {
  const { error } = await sb().from('login_attempts').delete().eq('ip', ip)
  fail(error)
}

// ---------- 관리자 조회 ----------

export interface SessionRow {
  id: string
  /** 발급된 학급 코드 참조. 학급 정보는 생성 시점에 아래 컬럼들로 복사돼 있다 */
  class_code_id: string
  /** 학급 내 출석 번호(1~99). 같은 번호의 재검사가 있을 수 있다 */
  child_no: number
  school_region: string; school_id: string; school_name: string
  birth_ymd: string; grade: number; class_no: number; gender: string
  /** 검사 당시 양식(`SurveyForm.id`, migration 008). null = 그 전에 만든 세션 — 학년만으로 고르던 옛 규칙으로 읽는다
   *  (lib/forms `formOfSession`). 학년처럼 **고칠 수 없다**: 점수가 이 양식의 문항 코드로 쌓여 있다 */
  form_id: string | null
  child_name: string; teacher_name: string
  teacher_phone: string | null; teacher_email: string | null
  checklist: string[]
  started_at: string; submitted_at: string | null
  /** 법정대리인 동의 확인 시각. null은 확인 기록이 없다는 뜻이다 — 도입 전 수집분, 그리고 2026-10-22부터는 명단 밖 직접 입력 아동과
   *  관리자 직접 발급 학급의 아동(검사할 때 동의를 받지 않고 신청 때 명단 아동만 확인한다 — createSession `consentedAt`) */
  guardian_consented_at: string | null
  /** 아동 식별값을 관리자가 고친 시각. null이면 한 번도 고치지 않았다 */
  edited_at: string | null
  /** 최초 수정 직전의 아동 식별값. 두 번째 수정부터는 덮어쓰지 않는다 —
   *  알고 싶은 것은 "처음 들어온 값"이지 중간 단계가 아니다 */
  original_identity: OriginalIdentity | null
  /** 쓰기 방식(migration 006). 도입 전 검사는 기본값 screen — 그때는 화면 입력뿐이었다 */
  writing_mode: WritingMode
  /** 녹음을 시도했는데 제출 때 서버에 하나도 없던 페이지 코드(migration 007) — 결과지의 「저장 실패」 표시.
   *  채점에는 쓰지 않는다(미녹음과 똑같이 고정 채점). 도입 전 검사는 빈 배열 */
  upload_failed: string[]
}

/** 수정 전 아동 식별값 스냅샷(jsonb). 표시 전용이라 읽기만 한다. */
export interface OriginalIdentity {
  child_no: number; child_name: string; gender: string; birth_ymd: string
}

export interface RecordingRow {
  item_code: string; attempt_no: number; audio_path: string
  duration_sec: number | null; created_at: string
}

export interface WritingRow { item_code: string; can_write: boolean }

const SESSION_COLS = 'id, class_code_id, child_no, school_region, school_id, school_name, birth_ymd, grade, form_id, class_no, gender, child_name, teacher_name, teacher_phone, teacher_email, checklist, started_at, submitted_at, guardian_consented_at, edited_at, original_identity, writing_mode, upload_failed'

/** 목록 행의 진행률·최종결과 재료 — 서버가 `progress`·`final`을 계산하는 데만 쓰고 **응답에는 싣지 않는다**(listSessions). */
export type SessionProgressSource = SessionRow & {
  recordings: { item_code: string }[]
  /** 진행률 분자(응답 존재 여부)에 값이 필요해 can_write까지 싣는다 */
  writing_answers: { item_code: string; can_write: boolean }[]
  /** 문장 읽기유창성(rs..)과 문장 쓰기(sw..)가 섞여 있다 — 진행률은 쓰기 코드만 센다 */
  sentence_scores: { item_code: string; words: number; marks?: string | null }[]
  /** 낱말 해독 O/X와 문장 읽은 시간은 최종결과만 쓴다 */
  reading_marks: { item_code: string; correct: boolean }[]
  sentence_times: { item_code: string; seconds: number }[]
  /** 쓰기 기록지 스캔본이 올라왔는지(1:1이라 객체·배열·null 어느 모양으로도 온다 — sessionProgress가 흡수) */
  writing_scans?: { uploaded_at: string } | { uploaded_at: string }[] | null
}

export type SessionListRow = SessionRow & {
  /** 진행률 — listSessions가 서버에서 계산해 싣는다(화면이 lib/forms를 import하지 않도록) */
  progress: SessionProgress
  /** 최종결과(양호·주의·위험): 진행 중이면 null, 제출됐는데 세 과제 채점이 다 끝나지 않았으면 'unscored'.
   *  교사 결과지·결과보고서 PDF와 같은 판정을 서버가 계산해 싣는다(lib/results `finalResultOf`) */
  final: Verdict | 'unscored' | null
  /** 결과보고서를 받을 수 있는 검사인지(읽기 두 과제 채점 완료 — 교사 결과지와 같은 기준). 「결과지 받기」 창이 반마다 센다 */
  sheetReady: boolean
  /** 판정 기준이 임시값인지(lib/scoring `criteriaProvisional`: 1학기 양식·종전 1학년 양식으로 검사한 3~6학년). 목록이 「임시」를 붙인다 */
  provisional: boolean
}

const MAX_LIST_ROWS = 5000

/**
 * 관리자 목록 — 세션 전부(최근 시작 순, 상한 `MAX_LIST_ROWS`).
 *
 * **페이지를 넘기며 받는다.** Supabase(PostgREST)는 한 요청에 정해진 행 수(API 설정 Max Rows, 기본 1000)까지만 돌려주고
 * 나머지는 오류 없이 자른다 — `.limit(5000)`으로 한 번에 받던 때는 1000건이 넘으면 오래된 검사가 목록·KPI·학교별 현황에서
 * 조용히 사라졌다(2026-10-22 출시 전 점검, 1129건 → 1000건 재현). 서버가 실제로 준 행 수만큼 넘기므로 Max Rows가 얼마든
 * 맞다. 넘기는 사이 새 검사가 생기면 경계의 행이 두 번 올 수 있어 id로 거른다.
 * 진행률·최종결과 재료(녹음·채점 배열)는 계산 뒤 버린다 — 화면은 `progress`·`final`만 쓰고, 행마다 실으면 수천 건에서 응답이 몇 MB가 된다.
 */
export async function listSessions(): Promise<SessionListRow[]> {
  const rows: SessionProgressSource[] = []
  const seen = new Set<string>()
  while (rows.length < MAX_LIST_ROWS) {
    const from = rows.length
    const { data, error } = await sb().from('sessions')
      .select(`${SESSION_COLS}, recordings(item_code), writing_answers(item_code, can_write), sentence_scores(item_code, words, marks), `
        + 'reading_marks(item_code, correct), sentence_times(item_code, seconds), writing_scans(uploaded_at)')
      .order('started_at', { ascending: false }).order('id')
      .range(from, MAX_LIST_ROWS - 1)
    fail(error)
    const page = (data ?? []) as unknown as SessionProgressSource[]
    const fresh = page.filter(r => !seen.has(r.id))
    if (fresh.length === 0) break
    for (const r of fresh) { seen.add(r.id); rows.push(r) }
  }
  if (rows.length >= MAX_LIST_ROWS)
    console.warn(`[listSessions] 상한(${MAX_LIST_ROWS}) 도달 — 서버 페이지네이션 도입 검토 필요`)
  return rows.slice(0, MAX_LIST_ROWS).map(r => {
    const { recordings: _r, writing_answers: _w, sentence_scores: _s, reading_marks: _m, sentence_times: _t, writing_scans: _c, ...row } = r
    return {
      ...row, progress: sessionProgress(r),
      ...listResultOf({ ...r, writing_scan: one(r.writing_scans) }),
      provisional: criteriaProvisional(formOfSession(r), r.grade),
    }
  })
}

/** 내보내기가 한 번에 받는 행 수와 전체 상한 — 상한은 고장 난 페이지 넘기기가 끝없이 돌지 않게 하는 안전띠다(운영 규모의 수십 배) */
const EXPORT_PAGE = 1000
const MAX_EXPORT_ROWS = 50_000

/**
 * 엑셀 내보내기(GET /api/admin/export.xlsx)의 재료 — **제출된** 검사 전부와 채점 행, 학급 신청 순번(아동 코드 앞자리).
 * 담당자 확정(2026-11-06) 「엑셀에서는 아동 코드만 있어야 할 것 같아!」 — 그래서 이름·생년월일·학교·담임은 **읽지도 않는다**.
 * 목록(`listSessions`)처럼 페이지를 넘기며 받는다(Supabase Max Rows가 나머지를 오류 없이 자른다 — 같은 주석). 줄 고르기(아이·학기마다
 * 마지막 검사)와 채점은 lib/excel-export가 한다.
 */
export async function exportSessions(): Promise<ExportSessionRow[]> {
  const rows: ExportSessionRow[] = []
  const seen = new Set<string>()
  while (rows.length < MAX_EXPORT_ROWS) {
    const from = rows.length
    const { data, error } = await sb().from('sessions')
      .select('id, class_code_id, child_no, gender, grade, form_id, checklist, started_at, submitted_at, '
        + 'recordings(item_code), reading_marks(item_code, correct), sentence_scores(item_code, words, marks), '
        + 'sentence_times(item_code, seconds), writing_answers(item_code, can_write), class_codes(apply_seq)')
      .not('submitted_at', 'is', null)
      .order('started_at').order('id')
      .range(from, from + EXPORT_PAGE - 1)
    fail(error)
    const page = (data ?? []) as unknown as (Omit<ExportSessionRow, 'apply_seq'> & {
      class_codes: { apply_seq: number } | { apply_seq: number }[] | null
    })[]
    const fresh = page.filter(r => !seen.has(r.id))
    if (fresh.length === 0) break
    for (const { class_codes, ...r } of fresh) {
      const cc = one(class_codes)
      // 세션은 학급 코드를 on delete restrict로 참조하므로 없을 수 없다 — 있으면 아동 코드를 만들 수 없어 던진다(라우트 500)
      if (!cc) throw new Error(`학급 신청 순번이 없다: ${r.id}`)
      seen.add(r.id)
      rows.push({ ...r, apply_seq: cc.apply_seq })
    }
  }
  if (rows.length >= MAX_EXPORT_ROWS) throw new Error(`내보내기 상한(${MAX_EXPORT_ROWS}) 도달 — 나눠 받는 기능 필요`)
  return rows
}

/**
 * 같은 학급·같은 번호의 검사 전부(id·시작 시각만) — 재검사 회차(lib/adminStats retestOrdinals)를 결과지 머리와 결과보고서 PDF
 * 파일명에 붙이는 데 쓴다. 목록과 같은 묶음(학급 코드 + 번호, 학기는 retestOrdinals가 가른다)이라 목록의 「2/2회차」와 같은 숫자가 나온다.
 */
export async function childSessions(
  classCodeId: string, childNo: number,
): Promise<Pick<SessionRow, 'id' | 'class_code_id' | 'child_no' | 'started_at'>[]> {
  const { data, error } = await sb().from('sessions').select('id, class_code_id, child_no, started_at')
    .eq('class_code_id', classCodeId).eq('child_no', childNo)
  fail(error)
  return (data ?? []) as Pick<SessionRow, 'id' | 'class_code_id' | 'child_no' | 'started_at'>[]
}

export interface MarkRow { item_code: string; correct: boolean }

export interface SentenceScoreRow { item_code: string; words: number; marks?: string | null }

export interface SentenceTimeRow { item_code: string; seconds: number }

/** 세션이 없으면 `session`이 null이다 — 호출부가 404와 500(장애)을 구분할 수 있게 한다.
 *  `.single()`을 쓰면 행이 0개일 때 throw해서 삭제된 세션이 장애와 같은 500으로 뭉뚱그려진다
 *  (실제로 그랬다 — E2E 2026-08-14에서 확인). 조회 계열은 `.maybeSingle()`로 통일한다. */
export async function sessionDetail(sessionId: string): Promise<{
  session: SessionRow | null; recordings: RecordingRow[]; writing: WritingRow[]
  marks: MarkRow[]; sentences: SentenceScoreRow[]; times: SentenceTimeRow[]
  /** 쓰기 기록지 스캔본(스캔 방식이고 올라왔을 때만) */
  scan: WritingScanRow | null
}> {
  const [{ data: s, error: e1 }, { data: recs, error: e2 }, { data: ans, error: e3 },
    { data: mk, error: e4 }, { data: ss, error: e5 }, { data: st, error: e6 }, { data: sc, error: e7 }] = await Promise.all([
      sb().from('sessions').select(SESSION_COLS).eq('id', sessionId).maybeSingle(),
      sb().from('recordings').select('item_code, attempt_no, audio_path, duration_sec, created_at')
        .eq('session_id', sessionId).order('item_code').order('attempt_no'),
      sb().from('writing_answers').select('item_code, can_write').eq('session_id', sessionId),
      sb().from('reading_marks').select('item_code, correct').eq('session_id', sessionId),
      sb().from('sentence_scores').select('item_code, words, marks').eq('session_id', sessionId),
      sb().from('sentence_times').select('item_code, seconds').eq('session_id', sessionId),
      sb().from('writing_scans').select('session_id, path, content_type, bytes, uploaded_at').eq('session_id', sessionId).maybeSingle(),
    ])
  fail(e1); fail(e2); fail(e3); fail(e4); fail(e5); fail(e6); fail(e7)
  return {
    session: (s as unknown as SessionRow) ?? null,
    recordings: (recs ?? []) as RecordingRow[],
    writing: (ans ?? []) as WritingRow[],
    marks: (mk ?? []) as MarkRow[],
    sentences: (ss ?? []) as SentenceScoreRow[],
    times: (st ?? []) as SentenceTimeRow[],
    scan: (sc as WritingScanRow | null) ?? null,
  }
}

// ---------- 선생님 계정 (migration 013 — 체크리스트 3.1·3.6) ----------
// 계정은 학급을 갖지 않는다 — 학급은 class_codes.teacher_email로 찾는다(이메일 하나 = 반 여러 개, 기초학습 담당).
// 이메일은 소문자로 다룬다(migration 013이 기존 학급 이메일을 소문자로 맞췄고, 신청·발급 스키마가 소문자로 받는다).

export interface TeacherAccountRow {
  email: string
  /** null = 아직 비밀번호를 정하지 않음(링크만 받은 상태) */
  password_hash: string | null
  password_ver: number
}

export async function findTeacherAccount(email: string): Promise<TeacherAccountRow | null> {
  const { data, error } = await sb().from('teacher_accounts')
    .select('email, password_hash, password_ver').eq('email', email).maybeSingle()
  fail(error)
  return (data as TeacherAccountRow | null) ?? null
}

/** 계정 행이 없으면 만든다(비밀번호 없이). 이미 있으면 그대로 — 동시에 두 번 불러도 unique 충돌을 무시한다. */
export async function ensureTeacherAccount(email: string): Promise<TeacherAccountRow> {
  const { error } = await sb().from('teacher_accounts').upsert({ email }, { onConflict: 'email', ignoreDuplicates: true })
  fail(error)
  const row = await findTeacherAccount(email)
  if (!row) throw new Error('선생님 계정을 만들지 못했습니다')
  return row
}

/** 이 이메일로 승인된(active) 학급 — 선생님 페이지의 반 목록. 학년도 최신 → 학년 → 반 순 */
export async function teacherClasses(email: string): Promise<ClassCodeRow[]> {
  const { data, error } = await sb().from('class_codes').select(CLASS_CODE_COLS)
    .eq('teacher_email', email).eq('status', 'active')
    .order('school_year', { ascending: false }).order('grade').order('class_no')
  fail(error)
  return (data ?? []) as unknown as ClassCodeRow[]
}

/** 이 이메일의 가장 최근 링크 발급 시각(없으면 null) — 재발송 간격을 DB로 잰다(서버리스라 인스턴스 메모리는 못 믿는다) */
export async function latestTeacherLinkAt(email: string): Promise<string | null> {
  const { data, error } = await sb().from('teacher_links').select('created_at')
    .eq('email', email).order('created_at', { ascending: false }).limit(1)
  fail(error)
  return (data?.[0]?.created_at as string | undefined) ?? null
}

/** 링크 한 장. 토큰 원문은 메일에만 있고 여기는 sha256만 넣는다(migration 013) */
export async function insertTeacherLink(v: { tokenHash: string; email: string; purpose: 'setup' | 'reset'; expiresAt: string }): Promise<void> {
  const { error } = await sb().from('teacher_links').insert({
    token_hash: v.tokenHash, email: v.email, purpose: v.purpose, expires_at: v.expiresAt,
  })
  fail(error)
}

/** 링크를 열었을 때 화면에 보일 것 — 쓸 수 있는 링크면 { email, purpose }, 아니면 null. **소진하지 않는다**(메일 보안 검사기가 미리 연다) */
export async function teacherLinkInfo(tokenHash: string): Promise<{ email: string; purpose: 'setup' | 'reset' } | null> {
  const { data, error } = await sb().from('teacher_links').select('email, purpose, expires_at, used_at')
    .eq('token_hash', tokenHash).maybeSingle()
  fail(error)
  if (!data || data.used_at || new Date(data.expires_at) <= new Date()) return null
  return { email: data.email, purpose: data.purpose }
}

/** [저장] — 링크 소진과 비밀번호 저장을 한 트랜잭션으로(DB 함수 consume_teacher_link). 쓸 수 없는 링크면 null */
export async function consumeTeacherLink(tokenHash: string, passwordHash: string): Promise<string | null> {
  const { data, error } = await sb().rpc('consume_teacher_link', { p_token_hash: tokenHash, p_password_hash: passwordHash })
  fail(error)
  return (data as string | null) ?? null
}

/** 로그인한 선생님의 [비밀번호 바꾸기] — 지금 버전일 때만 바꾼다(그사이 다른 기기에서 바꿨으면 'stale'). 새 버전을 돌려준다 */
export async function changeTeacherPassword(email: string, fromVer: number, passwordHash: string): Promise<number | 'stale'> {
  const { data, error } = await sb().from('teacher_accounts')
    .update({ password_hash: passwordHash, password_ver: fromVer + 1, updated_at: new Date().toISOString() })
    .eq('email', email).eq('password_ver', fromVer).select('password_ver')
  fail(error)
  return data && data.length > 0 ? (data[0].password_ver as number) : 'stale'
}
