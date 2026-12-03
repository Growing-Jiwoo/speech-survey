import { describe, it, expect } from 'vitest'
import {
  maskEmail, evaluateSession, finalResultOf, scoreInputFor, buildChildren, latestSession, childVerdict, representativeSession,
  summarize, summaryVerdict, sheetsFileName, latestScored, sessionLabel, awaitsScanWriting, scanTargetSession, scanTargets,
  termGroups, defaultTerm, type ResultsSessionRow,
} from '@/lib/results'

/** G1 세션 행 골격. 채점 행은 테스트마다 채운다. */
function row(over: Partial<ResultsSessionRow> & { id: string; child_no: number }): ResultsSessionRow {
  return {
    child_name: `아이${over.child_no}`, gender: '여', grade: 1, form_id: null, birth_ymd: '190312', checklist: [],
    started_at: '2026-09-22T01:00:00.000Z', submitted_at: '2026-09-22T01:20:00.000Z',
    recordings: [], reading_marks: [], sentence_scores: [], sentence_times: [], writing_answers: [],
    writing_mode: 'screen', writing_scan: null,
    ...over,
  }
}
/** 낱말 14 O/X + 문장 4 어절·시간 = 읽기 두 과제 채점 완료. 쓰기는 비움.
 *  문장은 36어절 ÷ 18초 × 10 = 20.00 어절/10초. 녹음도 전부 있다 — 녹음 없는 페이지는 저장값과 무관하게
 *  X·0어절·20초로 고정되므로(lib/scoring withUnrecordedFixed) 녹음 없이는 채점한 값이 계산에 들어가지 않는다. */
const READ_SCORED = {
  recordings: ['p_rw_meaning', 'p_rw_nonsense', 'p_rs01', 'p_rs02', 'p_rs03', 'p_rs04'].map(item_code => ({ item_code })),
  reading_marks: Array.from({ length: 14 }, (_, i) => ({ item_code: `rw${String(i + 1).padStart(2, '0')}`, correct: i < 10 })),
  sentence_scores: [{ item_code: 'rs01', words: 7 }, { item_code: 'rs02', words: 7 }, { item_code: 'rs03', words: 8 }, { item_code: 'rs04', words: 14 }],
  sentence_times: [{ item_code: 'rs01', seconds: 4 }, { item_code: 'rs02', seconds: 4 }, { item_code: 'rs03', seconds: 4.5 }, { item_code: 'rs04', seconds: 5.5 }],
}
const WRITE_SCORED = {
  writing_answers: Array.from({ length: 10 }, (_, i) => ({ item_code: `ww${String(i + 1).padStart(2, '0')}`, can_write: i < 8 })),
}
/** 세 과제 모두 채점됐고 낱말 해독·쓰기가 주의 = 판정이 실제로 나오는 위험(주의 2개 이상,
 *  담당자 확정 2026-10-19). A안에서 판정은 **채점이 끝난 세션에서만** 나오므로, 정렬·집계 픽스처는
 *  쓰기까지 채워야 한다. */
const ALL_SCORED_FAIL = {
  ...READ_SCORED,
  reading_marks: READ_SCORED.reading_marks.map(m => ({ ...m, correct: false })),
  writing_answers: WRITE_SCORED.writing_answers.map((w, i) => ({ ...w, can_write: i < 3 })),
}

describe('maskEmail — 시작 화면에 주소를 통째로 내지 않는다', () => {
  it('로컬 첫 글자 + *** @ 도메인 앞 3글자 + *** . TLD', () => {
    expect(maskEmail('kim@school.kr')).toBe('k***@sch***.kr')
    expect(maskEmail('jiwoo.frontdev@gmail.com')).toBe('j***@gma***.com')
  })
  it('짧은 도메인·다단계 TLD도 깨지지 않는다', () => {
    expect(maskEmail('a@b.co.kr')).toBe('a***@b***.kr')
    expect(maskEmail('x@yz.io')).toBe('x***@yz***.io')
  })
})

describe('evaluateSession — 상태·점수·판정 (관리자 sheetPdfGate와 같은 기준, 사용자 확정 A안)', () => {
  it('미제출은 unsubmitted, 점수·판정 없음', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, submitted_at: null, ...READ_SCORED }))
    expect(r).toEqual({ status: 'unsubmitted', scores: null, verdict: null, complete: null, taskVerdict: null, writingMode: 'screen', scanState: 'unsubmitted' })
  })
  it('제출됐지만 낱말 채점이 비면 scoring', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, sentence_scores: READ_SCORED.sentence_scores,
      recordings: [{ item_code: 'p_rw_meaning' }, { item_code: 'p_rw_nonsense' }] }))
    expect(r.status).toBe('scoring')
    expect(r.scores).toBeNull()
  })
  it('읽기 두 과제가 채점되면 쓰기가 비어도 scored — (화면 방식) 쓰기는 관리자가 채울 수 없어 막으면 영원히 못 받는다', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED }))
    expect(r.status).toBe('scored')
    expect(r.scores).toEqual({ wordReading: 10, sentenceReading: 20, writing: 0 })
  })
  it('[REGRESSION] 녹음이 있는 문장에 읽은 시간이 없으면 scoring — 시간 없이는 10초당 어절을 낼 수 없다', () => {
    const recorded = ['p_rw_meaning', 'p_rw_nonsense', 'p_rs01', 'p_rs02', 'p_rs03', 'p_rs04'].map(item_code => ({ item_code }))
    const r = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, recordings: recorded, sentence_times: [] }))
    expect(r.status).toBe('scoring')
    expect(r.scores).toBeNull()
  })
  // 이 0은 「0점을 받았다」가 아니라 「아직 채점 전」이다. 관리자 결과지가 채점 전 과제의 판정을
  // 감추는 것과 같아야 한다 — 두 화면이 같은 아이를 다르게 말하면 안 된다(사용자 확정 2026-09-22 A안).
  it('[REGRESSION] 쓰기가 채점 전이면 판정을 보류한다 — 미채점 0점으로 아동을 낙제시키지 않는다', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED }))
    expect(r.complete).toEqual({ wordReading: true, sentenceReading: true, writing: false })
    expect(r.verdict).toBeNull()
  })
  it('세 과제가 모두 채점되면 complete가 전부 true이고 판정이 나온다', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }))
    expect(r.complete).toEqual({ wordReading: true, sentenceReading: true, writing: true })
    expect(r.verdict).toBe('good')
  })
  it('[REGRESSION] 녹음 없는 페이지는 X·0점으로 채워져 채점 완료로 본다(사용자 확정 2026-08-12) — 채점 행이 하나도 없어도 녹음이 없으면 scored', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, recordings: [] }))
    expect(r.status).toBe('scored')
    expect(r.scores).toEqual({ wordReading: 0, sentenceReading: 0, writing: 0 })
    // 미녹음 기본값은 **녹음 페이지(읽기)에만** 적용된다 — 쓰기는 녹음이 없어 기본값이 없다.
    // 그래서 아무것도 안 한 세션도 쓰기는 채점 전이고, A안에 따라 판정을 보류한다.
    expect(r.complete).toEqual({ wordReading: true, sentenceReading: true, writing: false })
    expect(r.verdict).toBeNull()
  })
  // 담당자 확정(2026-10-19) 주의 1개 → 주의, 주의 2개 이상 → 위험 — lib/scoring의 finalVerdict.
  it('판정: 주의가 2개 이상이면 위험, 쓰기 하나만 주의면 주의 (1학기 임시 기준 「8점 이하 · 9.99 이하 · 5점 이하」 주의)', () => {
    const pass = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }))
    expect(pass.verdict).toBe('good')
    const failWriting = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED,
      writing_answers: WRITE_SCORED.writing_answers.map((w, i) => ({ ...w, can_write: i < 3 })) }))
    expect(failWriting.verdict).toBe('caution')
    // 읽기 두 과제가 미녹음(X·0점)이면 주의 2개 → 최종 위험
    const failReading = evaluateSession(row({ id: 's', child_no: 1, recordings: [], ...WRITE_SCORED }))
    expect(failReading.verdict).toBe('risk')
  })
  it('과제별 판정(taskVerdict)을 함께 싣는다 — 교사 화면이 주의·위험 점수에만 색을 칠하는 근거', () => {
    const failWriting = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED,
      writing_answers: WRITE_SCORED.writing_answers.map((w, i) => ({ ...w, can_write: i < 3 })) }))
    expect(failWriting.taskVerdict).toEqual({ wordReading: 'good', sentenceReading: 'good', writing: 'caution' })
    expect(evaluateSession(row({ id: 's', child_no: 1, submitted_at: null })).taskVerdict).toBeNull()
  })
})

describe('evaluateSession — 세션의 양식(form_id)으로 판정한다', () => {
  it('[REGRESSION] 같은 해독 10점도 1학기 임시 기준은 양호, 1학년 2학기 기준(12 이하 주의)은 주의', () => {
    const legacy = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }))
    const s2 = evaluateSession(row({ id: 's', child_no: 1, form_id: 'KODYS-G1-S2', ...READ_SCORED, ...WRITE_SCORED }))
    expect([legacy.taskVerdict?.wordReading, legacy.verdict]).toEqual(['good', 'good'])
    expect([s2.taskVerdict?.wordReading, s2.verdict]).toEqual(['caution', 'caution'])
  })
})

describe('finalResultOf — 관리자 목록 「최종결과」 칸(담당자 요청 2026-10-24)', () => {
  it('진행 중은 null — 채점할 것이 아직 없다', () => {
    expect(finalResultOf(row({ id: 's', child_no: 1, submitted_at: null, ...READ_SCORED, ...WRITE_SCORED }))).toBeNull()
  })
  it('[REGRESSION] 세 과제 중 하나라도 채점 전이면 「채점 전」 — 쓰기만 남아도 미채점 0점으로 판정하지 않는다', () => {
    expect(finalResultOf(row({ id: 's', child_no: 1, sentence_scores: READ_SCORED.sentence_scores,
      recordings: READ_SCORED.recordings }))).toBe('unscored')
    expect(finalResultOf(row({ id: 's', child_no: 1, ...READ_SCORED }))).toBe('unscored')
  })
  it('다 채점됐으면 교사 결과지·결과보고서 PDF와 같은 최종결과', () => {
    for (const r of [
      row({ id: 's', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 's', child_no: 1, form_id: 'KODYS-G1-S2', ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 's', child_no: 1, ...ALL_SCORED_FAIL }),
    ]) expect(finalResultOf(r)).toBe(evaluateSession(r).verdict)
    expect(finalResultOf(row({ id: 's', child_no: 1, ...ALL_SCORED_FAIL }))).toBe('risk')
  })
})

describe('evaluateSession — 문장 읽기유창성(어절/10초)', () => {
  const recordedAll = ['p_rw_meaning', 'p_rw_nonsense', 'p_rs01', 'p_rs02', 'p_rs03', 'p_rs04'].map(item_code => ({ item_code }))
  it('교사 결과표의 문장 읽기 점수는 관리자 결과지와 같은 어절/10초다', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, recordings: recordedAll, ...WRITE_SCORED }))
    expect(r.scores?.sentenceReading).toBe(20)
  })
  it('녹음 없는 문장이 섞이면 그 문장은 20초·0어절로 들어간다 — 교사 쪽도 같은 기본값', () => {
    // 1번 문장만 녹음·채점(7어절 5초), 2~4번 미녹음 → 7 ÷ 65 × 10 = 1.08
    const r = evaluateSession(row({ id: 's', child_no: 1,
      recordings: recordedAll.filter(x => !['p_rs02', 'p_rs03', 'p_rs04'].includes(x.item_code)),
      reading_marks: READ_SCORED.reading_marks,
      sentence_scores: [{ item_code: 'rs01', words: 7 }], sentence_times: [{ item_code: 'rs01', seconds: 5 }] }))
    expect(r.status).toBe('scored')
    expect(r.scores?.sentenceReading).toBe(1.08)
  })
  it('[REGRESSION] 녹음 없는 문장에 예전에 저장한 값이 남아 있어도 20초·0어절로 계산한다 — 관리자 화면이 그 칸을 잠근다', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1,
      recordings: recordedAll.filter(x => !['p_rs02', 'p_rs03', 'p_rs04'].includes(x.item_code)),
      reading_marks: READ_SCORED.reading_marks,
      sentence_scores: READ_SCORED.sentence_scores, sentence_times: READ_SCORED.sentence_times }))
    expect(r.scores?.sentenceReading).toBe(1.09)   // 7 ÷ (4 + 60) × 10 — rs02~04의 7·8·14어절, 4·4.5·5.5초는 보지 않는다
  })
  it('G2 세션도 같다 — 정확 어절 35 ÷ 20초 × 10 = 17.5', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, grade: 2, recordings: recordedAll,
      reading_marks: READ_SCORED.reading_marks,
      sentence_scores: [{ item_code: 'rs01', words: 7 }, { item_code: 'rs02', words: 8 }, { item_code: 'rs03', words: 9 }, { item_code: 'rs04', words: 11 }],
      sentence_times: ['rs01', 'rs02', 'rs03', 'rs04'].map(item_code => ({ item_code, seconds: 5 })) }))
    expect(r.scores?.sentenceReading).toBe(17.5)
  })
})

describe('scoreInputFor — PDF가 관리자와 같은 입력을 쓴다', () => {
  it('제출된 세션은 미녹음 기본값이 적용되고 form은 학년 양식', () => {
    const { form, input } = scoreInputFor(row({ id: 's', child_no: 1, recordings: [] }))
    expect(form.id).toBe('KODYS-G1')
    expect(input.marks.rw01).toBe(false)
    expect(input.sentences.rs01).toBe(0)
    expect(input.times.rs01).toBe(20)   // 녹음 없는 문장의 읽은 시간 = 제한 시간(lib/scoring unrecordedTimes)
  })
  it('미제출 세션은 기본값을 적용하지 않는다 — 아직 안 한 것이지 오반응이 아니다', () => {
    const { input } = scoreInputFor(row({ id: 's', child_no: 1, submitted_at: null, recordings: [] }))
    expect(input.marks.rw01).toBeUndefined()
  })
})

describe('buildChildren — 명단 ∪ 세션, 아이당 한 줄', () => {
  const roster = [
    { child_no: 1, child_name: '김가나', gender: '여' as const },
    { child_no: 2, child_name: '김가나', gender: '남' as const },
    { child_no: 5, child_name: '정도윤', gender: '남' as const },
  ]
  it('명단에만 있으면 sessions가 빈 행(미실시)', () => {
    const c = buildChildren(roster, [])
    expect(c.map(x => x.childNo)).toEqual([1, 2, 5])
    expect(c[0].sessions).toEqual([])
    expect(c[0].name).toBe('김가나')
  })
  it('명단에 없는 번호의 세션도 행이 된다(직접 입력 아동) — 이름은 세션 값', () => {
    const c = buildChildren(roster, [row({ id: 's9', child_no: 9, child_name: '전학생' })])
    expect(c.find(x => x.childNo === 9)?.name).toBe('전학생')
  })
  it('명단 없는 학급(관리자 직접 발급)은 세션만으로 표를 만든다', () => {
    const c = buildChildren([], [row({ id: 'a', child_no: 3 }), row({ id: 'b', child_no: 1 })])
    expect(c.map(x => x.childNo)).toEqual([1, 3])
  })
  it('재검사: started_at 오름차순으로 attemptNo 1,2,3… — 이름은 최신 세션 값', () => {
    const c = buildChildren(roster, [
      row({ id: 'late', child_no: 1, child_name: '김가나(수정)', started_at: '2026-09-22T03:00:00.000Z' }),
      row({ id: 'early', child_no: 1, started_at: '2026-09-22T01:00:00.000Z' }),
    ])
    const k = c.find(x => x.childNo === 1)!
    expect(k.sessions.map(s => [s.id, s.attemptNo])).toEqual([['early', 1], ['late', 2]])
    expect(k.name).toBe('김가나(수정)')
  })
  it('정렬: 최신 세션이 Fail인 아이가 먼저, 그 안에서 번호순', () => {
    const c = buildChildren(roster, [
      row({ id: 'p', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }),   // pass
      row({ id: 'f', child_no: 5, ...ALL_SCORED_FAIL }),                 // fail
    ])
    expect(c.map(x => x.childNo)).toEqual([5, 1, 2])
  })
})

describe('latestSession · childVerdict', () => {
  it('세션이 없으면 둘 다 null', () => {
    const [c] = buildChildren([{ child_no: 1, child_name: '가', gender: '여' }], [])
    expect(latestSession(c)).toBeNull()
    expect(childVerdict(c)).toBeNull()
  })
  it('제출된 재검사가 채점 중이면 판정 null — 앞 차수의 판정을 지금 판정처럼 보이지 않는다', () => {
    const [c] = buildChildren([], [
      row({ id: 'old', child_no: 1, ...ALL_SCORED_FAIL, started_at: '2026-09-22T01:00:00.000Z' }),
      row({ id: 'new', child_no: 1, recordings: READ_SCORED.recordings, started_at: '2026-09-22T02:00:00.000Z' }),
    ])
    expect(latestSession(c)?.id).toBe('new')
    expect(c.sessions[1].status).toBe('scoring')
    expect(childVerdict(c)).toBeNull()
  })
})

// 대표 검사 = 가장 최근에 제출된 검사(없으면 최신). 접힌 행·판정·정렬·요약 칸이 모두 이것을 본다.
// 종전에는 표가 최신 세션을, 요약이 받을 수 있는 앞 차수를, 받는 PDF가 또 앞 차수를 봐서 같은 아이를
// 화면 곳곳이 다르게 말했다(2026-10-12 점검 — 1차 FAIL + 2차 중단인 아이).
describe('대표 검사 — 접힌 행·판정·정렬·요약이 같은 검사를 본다', () => {
  it('[REGRESSION] 1차 위험(채점 완료) + 2차 중단 → 대표는 1차, 판정 위험, 정렬에서 위', () => {
    const c = buildChildren([], [
      row({ id: 'p', child_no: 3, ...READ_SCORED, ...WRITE_SCORED }),                                    // 3번 pass
      row({ id: 'f1', child_no: 7, started_at: '2026-09-21T01:00:00.000Z', ...ALL_SCORED_FAIL }),      // 7번 1차 fail
      row({ id: 'f2', child_no: 7, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),      // 7번 2차 중단
    ])
    const seven = c.find(x => x.childNo === 7)!
    expect(representativeSession(seven)?.id).toBe('f1')
    expect(childVerdict(seven)).toBe('risk')
    expect(c.map(x => x.childNo)).toEqual([7, 3])
    expect(summarize(c)).toMatchObject({ scored: 2, risk: 1, caution: 0, unsubmitted: 0 })
  })
  it('1차 PASS + 2차 제출·채점 중 → 대표는 2차, 판정 없음·채점 중(받을 수는 있다 — 1차)', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', recordings: READ_SCORED.recordings }),
    ])
    expect(representativeSession(c)?.id).toBe('a2')
    expect(childVerdict(c)).toBeNull()
    expect(latestScored(c)?.id).toBe('a1')
    expect(summarize([c])).toEqual({ tested: 1, scored: 0, scoring: 1, scanWait: 0, unsubmitted: 0, risk: 0, caution: 0, good: 0, untested: 0, downloadable: 1 })
  })
  it('제출된 검사가 하나도 없으면 최신 검사가 대표다', () => {
    const [c] = buildChildren([], [
      row({ id: 'u1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', submitted_at: null }),
      row({ id: 'u2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(representativeSession(c)?.id).toBe('u2')
  })
  it('스캔본이 붙을 검사와 대표 검사는 같은 규칙이다 — 갈리면 대표 검사가 「재검사로 대체」로 그려진다', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN, ...READ_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(scanTargetSession(c)?.id).toBe(representativeSession(c)?.id)
  })
  it('[REGRESSION] 요약의 네 칸은 접힌 행의 상태 배지 수와 같다', () => {
    const c = buildChildren([{ child_no: 9, child_name: '명단만', gender: '여' }], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...ALL_SCORED_FAIL }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),        // 채점 완료(1차)
      row({ id: 'b1', child_no: 2, started_at: '2026-09-21T01:00:00.000Z', ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 'b2', child_no: 2, started_at: '2026-09-22T01:00:00.000Z', recordings: READ_SCORED.recordings }), // 채점 중(2차)
      row({ id: 'c1', child_no: 3, ...SCAN, ...READ_SCORED }),                                          // 스캔 대기
      row({ id: 'd1', child_no: 4, ...UPLOADED, ...READ_SCORED }),                                      // 채점 중(쓰기 남음)
      row({ id: 'e1', child_no: 5, submitted_at: null }),                                               // 미제출
    ])
    const badges = { scored: 0, scoring: 0, scanWait: 0, unsubmitted: 0 }
    for (const x of c) {
      const rep = representativeSession(x)
      if (rep) badges[sessionLabel(rep, scanTargetSession(x)?.id) as keyof typeof badges]++
    }
    expect(badges).toEqual({ scored: 1, scoring: 2, scanWait: 1, unsubmitted: 1 })
    expect(summarize(c)).toMatchObject({ ...badges, tested: 5, untested: 1, risk: 1, caution: 0, downloadable: 4 })
  })
})

describe('latestScored — 받을 수 있는 것 중 최신 (전수 점검 2026-09-22)', () => {
  it('[REGRESSION] 최신이 중단된 재검사여도 채점이 끝난 앞 차수를 돌려준다 — 그 아이를 통째로 빼면 결과지를 영영 못 받는다', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(latestSession(c)?.id).toBe('a2')
    expect(latestScored(c)?.id).toBe('a1')
    // 판정 표시도 중단된 재검사를 보지 않는다 — 대표 검사(가장 최근에 제출된 검사)가 1차다(2026-10-12 점검)
    expect(childVerdict(c)).toBe('good')
  })
  it('채점 완료가 하나도 없으면 null', () => {
    const [c] = buildChildren([], [row({ id: 's', child_no: 1, submitted_at: null })])
    expect(latestScored(c)).toBeNull()
  })
  it('채점 완료가 여럿이면 마지막 것', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...ALL_SCORED_FAIL }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', ...READ_SCORED, ...WRITE_SCORED }),
    ])
    expect(latestScored(c)?.id).toBe('a2')
  })
})

describe('summarize — 상단 한 줄', () => {
  it('검사·채점 완료·Fail·채점 중·미제출·미실시를 센다', () => {
    const c = buildChildren(
      [{ child_no: 1, child_name: 'a', gender: '여' }, { child_no: 2, child_name: 'b', gender: '남' }, { child_no: 3, child_name: 'c', gender: '남' }],
      [
        row({ id: 's1', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }),          // scored pass
        row({ id: 's2', child_no: 2, ...ALL_SCORED_FAIL }),                         // scored fail
        row({ id: 's4', child_no: 4, submitted_at: null }),                         // unsubmitted (명단 밖)
        row({ id: 's5', child_no: 5, sentence_scores: READ_SCORED.sentence_scores,  // scoring
          recordings: [{ item_code: 'p_rw_meaning' }] }),
      ])
    expect(summarize(c)).toEqual({ tested: 4, scored: 2, risk: 1, caution: 0, good: 1, scoring: 1, scanWait: 0, unsubmitted: 1, untested: 1, downloadable: 2 })
  })
  it('판정 필터는 요약과 같은 기준으로 아이를 고른다 — 채점 완료만, 채점 중·미제출·미실시는 어느 판정에도 들지 않는다', () => {
    const c = buildChildren(
      [{ child_no: 1, child_name: 'a', gender: '여' }, { child_no: 2, child_name: 'b', gender: '남' }, { child_no: 3, child_name: 'c', gender: '남' }],
      [
        row({ id: 's1', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }),
        row({ id: 's2', child_no: 2, ...ALL_SCORED_FAIL }),
        row({ id: 's4', child_no: 4, submitted_at: null }),
        row({ id: 's5', child_no: 5, sentence_scores: READ_SCORED.sentence_scores, recordings: [{ item_code: 'p_rw_meaning' }] }),
      ])
    const s = summarize(c)
    const count = (v: 'risk' | 'caution' | 'good') => c.filter(x => summaryVerdict(x) === v).length
    expect([count('risk'), count('caution'), count('good')]).toEqual([s.risk, s.caution, s.good])
    expect(c.filter(x => summaryVerdict(x) === null).map(x => x.childNo).sort()).toEqual([3, 4, 5])
  })
  it('[REGRESSION] 중단된 재검사가 있어도 「채점 완료」로 센다 — 버튼이 내려받는 것과 같은 기준', () => {
    const c = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...ALL_SCORED_FAIL }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    // 칸은 겹치지 않는다 — 이 아이는 「채점 완료」에만 센다(미제출로 두 번 세지 않는다).
    // Fail도 대표 검사(1차) 판정으로 센다 — 받는 결과지가 1차 FAIL인데 Fail 0으로 세지 않는다(2026-10-12 점검)
    expect(summarize(c)).toEqual({ tested: 1, scored: 1, risk: 1, caution: 0, good: 0, scoring: 0, scanWait: 0, unsubmitted: 0, untested: 0, downloadable: 1 })
  })
})

describe('sheetsFileName — 관리자 규약 계승', () => {
  const base = { grade: 1, classNo: 2, date: '2026-09-22' }
  it('전체', () => {
    expect(sheetsFileName({ ...base, all: true, picked: [] })).toBe('1-2_결과지_전체_2026-09-22.pdf')
  })
  it('여럿', () => {
    expect(sheetsFileName({ ...base, all: false, picked: [
      { childNo: 1, name: 'a', attemptNo: 1, attemptCount: 1, startedDate: '2026-09-22' },
      { childNo: 3, name: 'b', attemptNo: 1, attemptCount: 1, startedDate: '2026-09-22' },
    ] })).toBe('1-2_결과지_2명_2026-09-22.pdf')
  })
  it('한 장 — 두 자리 번호_이름_검사일(관리자 규약)', () => {
    expect(sheetsFileName({ ...base, all: false, picked: [
      { childNo: 3, name: '박서준', attemptNo: 1, attemptCount: 1, startedDate: '2026-09-21' },
    ] })).toBe('03_박서준_2026-09-21.pdf')
  })
  it('[REGRESSION] 한 장인데 그 아이에 재검사가 있으면 차수를 붙인다 — 같은 이름으로 덮어써지지 않게', () => {
    expect(sheetsFileName({ ...base, all: false, picked: [
      { childNo: 3, name: '박서준', attemptNo: 2, attemptCount: 3, startedDate: '2026-09-21' },
    ] })).toBe('03_박서준_2차_2026-09-21.pdf')
  })
  // 「명」은 서로 다른 아이 수, 장 수는 「장」(2026-10-12 점검 — 한 아이의 1·2차를 받았는데 「2명」이 찍혔다)
  it('[REGRESSION] 한 아이의 여러 장은 「명」이 아니라 그 아이 이름 + 장 수', () => {
    expect(sheetsFileName({ ...base, all: false, picked: [
      { childNo: 3, name: '박서준', attemptNo: 1, attemptCount: 2, startedDate: '2026-09-15' },
      { childNo: 3, name: '박서준', attemptNo: 2, attemptCount: 2, startedDate: '2026-09-21' },
    ] })).toBe('03_박서준_2장_2026-09-22.pdf')
  })
  it('여러 아이인데 장 수가 더 많으면 「N명_M장」, 같으면 「N명」만', () => {
    const p = (childNo: number, attemptNo: number) => ({ childNo, name: `아이${childNo}`, attemptNo, attemptCount: 2, startedDate: '2026-09-21' })
    expect(sheetsFileName({ ...base, all: false, picked: [p(1, 1), p(1, 2), p(3, 1)] })).toBe('1-2_결과지_2명_3장_2026-09-22.pdf')
    expect(sheetsFileName({ ...base, all: false, picked: [p(1, 2), p(3, 1)] })).toBe('1-2_결과지_2명_2026-09-22.pdf')
  })
  it('단일학급(반 0)은 학년만', () => {
    expect(sheetsFileName({ grade: 2, classNo: 0, date: '2026-09-22', all: true, picked: [] })).toBe('2학년_결과지_전체_2026-09-22.pdf')
  })
  it('학기를 주면 반 단위 이름의 학급 뒤에 붙는다 — 같은 반의 1·2학기 「결과지_전체」가 같은 이름이 되지 않게(2026-11-05)', () => {
    const p = (childNo: number) => ({ childNo, name: `아이${childNo}`, attemptNo: 1, attemptCount: 1, startedDate: '2026-09-21' })
    expect(sheetsFileName({ ...base, term: '2026-2학기', all: true, picked: [] })).toBe('1-2_2026-2학기_결과지_전체_2026-09-22.pdf')
    expect(sheetsFileName({ ...base, term: '2026-2학기', all: false, picked: [p(1), p(3)] })).toBe('1-2_2026-2학기_결과지_2명_2026-09-22.pdf')
    // 한 아이 한 장은 검사일이 학기를 말한다
    expect(sheetsFileName({ ...base, term: '2026-2학기', all: false, picked: [p(3)] })).toBe('03_아이3_2026-09-21.pdf')
  })
})

// ---------- 학기 구분(사용자 확정 2026-11-05 — 담당자 회신 아님) ----------

describe('termGroups — 세션을 학기별로 나눈다', () => {
  const NOW = '2026-11-05T03:00:00.000Z'   // 2026학년도 2학기
  it('검사 시작 시각의 KST 학년도·학기로 나누고, 최근 학기 먼저. 지금 학기는 검사가 없어도 넣는다', () => {
    const rows = [
      row({ id: 'a', child_no: 1, started_at: '2026-05-01T01:00:00.000Z' }),
      row({ id: 'b', child_no: 1, started_at: '2025-10-01T01:00:00.000Z' }),
      row({ id: 'c', child_no: 2, started_at: '2026-02-20T01:00:00.000Z' }),   // 2026년 2월 = 2025학년도 2학기
    ]
    expect(termGroups(rows, NOW).map(g => [g.key, g.current, g.rows.map(r => r.id)])).toEqual([
      ['2026-2', true, []],
      ['2026-1', false, ['a']],
      ['2025-2', false, ['b', 'c']],
    ])
  })
  it('[REGRESSION] 학기마다 buildChildren을 부르면 다른 학기의 검사는 재검사가 아니다 — 차수·대표 검사·「N차 미제출」이 학기 안에서 정해진다', () => {
    const rows = [
      row({ id: 'spring', child_no: 1, started_at: '2026-05-01T01:00:00.000Z', submitted_at: '2026-05-01T01:20:00.000Z', ...ALL_SCORED_FAIL }),
      row({ id: 'fall', child_no: 1, started_at: '2026-10-01T01:00:00.000Z', submitted_at: null }),
    ]
    const [fall, spring] = termGroups(rows, NOW).map(g => buildChildren([], g.rows))
    expect(fall[0].sessions.map(s => [s.id, s.attemptNo])).toEqual([['fall', 1]])
    expect(spring[0].sessions.map(s => [s.id, s.attemptNo])).toEqual([['spring', 1]])
    // 2학기는 중단된 검사뿐 — 1학기의 위험 판정을 2학기의 대표로 삼지 않는다
    expect(representativeSession(fall[0])?.id).toBe('fall')
    expect(childVerdict(fall[0])).toBeNull()
    expect(childVerdict(spring[0])).toBe('risk')
    // 섞어서 부르면 1학기 검사가 2학기의 1차가 된다 — 이것이 고친 버그다
    expect(buildChildren([], rows)[0].sessions.map(s => s.attemptNo)).toEqual([1, 2])
  })
})

describe('defaultTerm — 교사 결과지가 처음 보일 학기', () => {
  const t = (key: string, current: boolean, sessions: number) => ({
    key, current, children: [{ childNo: 1, name: '가', gender: '여', inRoster: true, sessions: buildChildren([], Array.from({ length: sessions }, (_, i) =>
      row({ id: `${key}-${i}`, child_no: 1 })))[0]?.sessions ?? [] }],
  })
  it('지금 학기에 검사가 있으면 지금 학기', () => {
    expect(defaultTerm([t('2026-2', true, 1), t('2026-1', false, 2)])?.key).toBe('2026-2')
  })
  it('지금 학기에 검사가 없으면 검사가 있는 가장 최근 학기 — 3월 초에 지난 학년도 결과지를 받으러 온 선생님', () => {
    expect(defaultTerm([t('2027-1', true, 0), t('2026-2', false, 3), t('2026-1', false, 1)])?.key).toBe('2026-2')
  })
  it('아무 검사도 없으면 지금 학기', () => {
    expect(defaultTerm([t('2026-2', true, 0)])?.key).toBe('2026-2')
    expect(defaultTerm([])).toBeNull()
  })
})

// ---------- 쓰기 스캔본(사용자 확정 2026-09-30) ----------

const SCAN = { writing_mode: 'scan' as const }
const UPLOADED = { ...SCAN, writing_scan: { uploaded_at: '2026-09-30T05:00:00.000Z' } }

describe('evaluateSession — 쓰기 방식·스캔 상태', () => {
  it('스캔본 방식 · 안 올림 · 쓰기 없음 → scanState wait. 읽기가 채점됐으면 받을 수는 있다(A안 status scored)', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...SCAN, ...READ_SCORED }))
    expect(r).toMatchObject({ status: 'scored', writingMode: 'scan', scanState: 'wait', verdict: null })
    expect(r.complete?.writing).toBe(false)
  })
  it('올렸고 담당자가 아직 안 찍었다 → uploaded', () => {
    expect(evaluateSession(row({ id: 's', child_no: 1, ...UPLOADED, ...READ_SCORED })).scanState).toBe('uploaded')
  })
  it('담당자가 쓰기를 하나라도 넣었다 → scored(그 뒤로 선생님이 스캔본을 못 바꾼다)', () => {
    const r = evaluateSession(row({ id: 's', child_no: 1, ...UPLOADED, ...READ_SCORED,
      writing_answers: [{ item_code: 'ww01', can_write: true }] }))
    expect(r.scanState).toBe('scored')
  })
  it('읽기 채점이 남은(scoring) 검사도 스캔 상태를 싣는다 — 선생님이 올릴 대상인지는 읽기와 무관하다', () => {
    // 녹음은 있는데 채점 전 — 녹음이 없으면 미녹음 고정(X·0)으로 읽기가 「채점됨」이 된다
    const r = evaluateSession(row({ id: 's', child_no: 1, ...SCAN, recordings: READ_SCORED.recordings }))
    expect(r).toMatchObject({ status: 'scoring', scanState: 'wait' })
  })
  it('화면 방식은 screen, 쓰기 방식이 비어 오면(옛 행) 화면 방식으로 읽는다', () => {
    expect(evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED })).scanState).toBe('screen')
    expect(evaluateSession(row({ id: 's', child_no: 1, ...READ_SCORED, writing_mode: undefined as never })))
      .toMatchObject({ writingMode: 'screen', scanState: 'screen' })
  })
  it('다른 학년(G2)의 문장 쓰기 점수(sw..)도 쓰기 채점으로 센다 — 문장 읽기(rs..)는 아니다', () => {
    const g2 = (sentence_scores: { item_code: string; words: number }[]) =>
      evaluateSession(row({ id: 's', child_no: 1, grade: 2, ...UPLOADED, sentence_scores })).scanState
    expect(g2([{ item_code: 'rs01', words: 3 }])).toBe('uploaded')
    expect(g2([{ item_code: 'sw01', words: 1 }])).toBe('scored')
  })
})

describe('sessionLabel — 화면에 보이는 상태(스캔 대기 → 채점 중 → 채점 완료)', () => {
  const label = (over: Partial<ResultsSessionRow>) => {
    const [c] = buildChildren([], [row({ id: 's', child_no: 1, ...over })])
    return sessionLabel(c.sessions[0])
  }
  it('스캔 대기가 가장 먼저 — 읽기 채점 여부와 무관하게 선생님이 할 일이 남았다', () => {
    expect(label({ ...SCAN, ...READ_SCORED })).toBe('scanWait')
    expect(label({ ...SCAN })).toBe('scanWait')
  })
  it('올렸지만 쓰기가 다 채점되지 않았으면 채점 중(읽기가 끝났어도)', () => {
    expect(label({ ...UPLOADED, ...READ_SCORED })).toBe('scoring')
    expect(label({ ...UPLOADED, ...READ_SCORED, writing_answers: WRITE_SCORED.writing_answers.slice(0, 4) })).toBe('scoring')
  })
  it('세 과제가 다 채점되면 채점 완료', () => {
    expect(label({ ...UPLOADED, ...READ_SCORED, ...WRITE_SCORED })).toBe('scored')
  })
  it('담당자가 스캔본 없이 채점해도(종이를 따로 받은 경우) 다 채점되면 채점 완료', () => {
    expect(label({ ...SCAN, ...READ_SCORED, ...WRITE_SCORED })).toBe('scored')
  })
  it('화면 방식은 종전 그대로 — 쓰기가 비어도 읽기가 끝나면 채점 완료(A안)', () => {
    expect(label({ ...READ_SCORED })).toBe('scored')
  })
  it('미제출은 미제출', () => {
    expect(label({ ...SCAN, submitted_at: null })).toBe('unsubmitted')
  })
})

describe('awaitsScanWriting — 받을 때 「쓰기 채점 전」 경고 대상', () => {
  const one = (over: Partial<ResultsSessionRow>) => buildChildren([], [row({ id: 's', child_no: 1, ...over })])[0].sessions[0]
  it('스캔본 방식이고 쓰기가 다 채점되지 않았을 때만', () => {
    expect(awaitsScanWriting(one({ ...SCAN, ...READ_SCORED }))).toBe(true)
    expect(awaitsScanWriting(one({ ...UPLOADED, ...READ_SCORED }))).toBe(true)
    expect(awaitsScanWriting(one({ ...UPLOADED, ...READ_SCORED, ...WRITE_SCORED }))).toBe(false)
  })
  it('화면 방식의 빈 쓰기는 아니다 — 나중에 채워지지 않는 칸이다(종전대로 경고하지 않는다)', () => {
    expect(awaitsScanWriting(one({ ...READ_SCORED }))).toBe(false)
  })
})

describe('summarize — 스캔 대기·받을 수 있는 수', () => {
  it('스캔 대기는 따로 센다. 받을 수 있는 수(다운로드 버튼)는 읽기 채점이 끝난 아이 전부(A안)', () => {
    const c = buildChildren([], [
      row({ id: 'a', child_no: 1, ...READ_SCORED, ...WRITE_SCORED }),        // 화면 · 채점 완료
      row({ id: 'b', child_no: 2, ...SCAN, ...READ_SCORED }),                 // 스캔 대기(받을 수는 있다)
      row({ id: 'c', child_no: 3, ...SCAN, recordings: READ_SCORED.recordings }), // 스캔 대기(읽기도 남음)
      row({ id: 'd', child_no: 4, ...UPLOADED, ...READ_SCORED }),             // 채점 중(쓰기 남음)
      row({ id: 'e', child_no: 5, ...UPLOADED, ...READ_SCORED, ...WRITE_SCORED }), // 채점 완료
    ])
    expect(summarize(c)).toEqual({ tested: 5, scored: 2, scoring: 1, scanWait: 2, unsubmitted: 0, risk: 0, caution: 0, good: 2, untested: 0, downloadable: 4 })
  })
  it('칸의 합은 검사 인원과 같다 — 한 아이를 두 칸에 세지 않는다', () => {
    const c = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...READ_SCORED, ...WRITE_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', ...SCAN, ...READ_SCORED }),
      row({ id: 'b1', child_no: 2, ...SCAN, submitted_at: null }),
    ])
    const s = summarize(c)
    expect(s.scored + s.scoring + s.scanWait + s.unsubmitted).toBe(s.tested)
    // 1번: 최근 제출 검사가 스캔 대기 → 채점 완료된 앞 차수가 있어도 스캔 대기(선생님이 할 일이 남았다)
    expect(s).toMatchObject({ tested: 2, scanWait: 1, unsubmitted: 1, downloadable: 1 })
  })
  it('그만둔 재검사 뒤의 앞 차수 스캔 대기도 센다 — 시작 화면 배너와 같은 기준', () => {
    const c = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN, ...READ_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(summarize(c)).toMatchObject({ scanWait: 1, unsubmitted: 0, downloadable: 1 })
  })
})

describe('scanTargetSession · scanTargets — 스캔본이 붙을 검사', () => {
  it('가장 최근에 제출된 검사, 없으면 가장 최근 검사', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(scanTargetSession(c)?.id).toBe('a1')
    const [d] = buildChildren([], [row({ id: 'b1', child_no: 2, submitted_at: null })])
    expect(scanTargetSession(d)?.id).toBe('b1')
  })
  it('아이마다 하나, 번호순. 검사가 없는 아이(명단만)는 대상이 아니다', () => {
    const c = buildChildren([{ child_no: 9, child_name: '명단만', gender: '여' }], [
      row({ id: 'x', child_no: 3, ...SCAN }),
      row({ id: 'y', child_no: 1, ...READ_SCORED }),
    ])
    expect(scanTargets(c)).toEqual([
      { childNo: 1, name: '아이1', sessionId: 'y', state: 'screen', retest: false, testedAt: '2026-09-22T01:00:00.000Z' },
      { childNo: 3, name: '아이3', sessionId: 'x', state: 'wait', retest: false, testedAt: '2026-09-22T01:00:00.000Z' },
    ])
  })
  it('검사가 둘 이상인 아이는 retest — 확인 화면이 자동으로 붙이지 않는다(몇 차 기록지인지 모른다)', () => {
    const c = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-29T01:00:00.000Z', ...SCAN }),
    ])
    expect(scanTargets(c)).toEqual([
      { childNo: 1, name: '아이1', sessionId: 'a2', state: 'wait', retest: true, testedAt: '2026-09-29T01:00:00.000Z' },
    ])
  })
})

describe('sessionLabel — 재검사로 대체(스캔 대기인데 대상 검사가 아니다)', () => {
  it('더 최근에 제출된 재검사가 있으면 앞 차수의 스캔 대기는 「재검사로 대체」 — 그 검사에는 올릴 수 없다', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN, ...READ_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', ...READ_SCORED }),  // 화면 방식으로 재검사
    ])
    const target = scanTargetSession(c)!.id
    expect(target).toBe('a2')
    expect(sessionLabel(c.sessions[0], target)).toBe('replaced')
    expect(sessionLabel(c.sessions[1], target)).toBe('scored')
    // 대상을 모르면(주지 않으면) 종전대로 스캔 대기
    expect(sessionLabel(c.sessions[0])).toBe('scanWait')
  })
  it('중단된 재검사는 대체하지 않는다 — 앞 차수가 여전히 대상이라 스캔 대기', () => {
    const [c] = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN, ...READ_SCORED }),
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', submitted_at: null }),
    ])
    expect(sessionLabel(c.sessions[0], scanTargetSession(c)!.id)).toBe('scanWait')
  })
  it('요약은 대체된 앞 차수를 채점 완료로 세지 않는다 — 재검사가 채점 중이면 그 아이는 채점 중', () => {
    const c = buildChildren([], [
      row({ id: 'a1', child_no: 1, started_at: '2026-09-21T01:00:00.000Z', ...SCAN, ...READ_SCORED }),   // 받을 수 있음 · 대체됨
      row({ id: 'a2', child_no: 1, started_at: '2026-09-22T01:00:00.000Z', recordings: READ_SCORED.recordings }),  // 읽기 채점 전
    ])
    expect(summarize(c)).toMatchObject({ tested: 1, scored: 0, scoring: 1, scanWait: 0, downloadable: 1 })
  })
})


// 스캔본은 학기와 무관하게 그 아이의 가장 최근 제출 검사에 붙는다(사용자 확정 2026-11-07 — 8월 말 검사의 기록지를 9월에 올린다)
describe('scanTargetsAcross · termSessionLabel — 학기를 넘는 스캔본 대상', async () => {
  const { scanTargetsAcross, termSessionLabel } = await import('@/lib/results-view')
  type S = import('@/lib/results-view').ResultsSession
  const sess = (id: string, startedAt: string, submitted = true): S => ({
    id, attemptNo: 1, startedAt, submittedAt: submitted ? startedAt : null, status: submitted ? 'scoring' : 'unsubmitted',
    scores: null, verdict: null, complete: null, taskVerdict: null, writingMode: 'scan', scanState: submitted ? 'wait' : 'unsubmitted',
  })
  const kid = (sessions: S[]) => ({ childNo: 3, name: '가나', gender: '여', inRoster: true, sessions })
  const T1 = sess('t1', '2026-08-28T01:00:00Z')

  it('2학기 검사가 없으면 1학기 검사가 대상 — 9월에 올려도 막히지 않는다', () => {
    const terms = [{ children: [kid([])] }, { children: [kid([T1])] }]
    expect(scanTargetsAcross(terms).map(t => [t.sessionId, t.retest])).toEqual([['t1', false]])
    expect(termSessionLabel(T1, 't1', 't1')).toBe('scanWait')
  })
  it('2학기에 제출한 검사가 있으면 그것이 대상이고, 1학기 스캔 대기는 「다음 학기 검사로 대체」 · 확인 창이 한 번 더 묻는다', () => {
    const T2 = sess('t2', '2026-09-20T01:00:00Z')
    const terms = [{ children: [kid([T2])] }, { children: [kid([T1])] }]
    expect(scanTargetsAcross(terms).map(t => [t.sessionId, t.retest])).toEqual([['t2', true]])
    expect(termSessionLabel(T1, 't1', 't2')).toBe('laterTerm')
    expect(termSessionLabel(T2, 't2', 't2')).toBe('scanWait')
  })
  it('2학기 검사가 제출 전이면 기록지는 여전히 1학기 검사로', () => {
    const terms = [{ children: [kid([sess('t2', '2026-09-20T01:00:00Z', false)])] }, { children: [kid([T1])] }]
    expect(scanTargetsAcross(terms)[0].sessionId).toBe('t1')
  })
  it('[REGRESSION] 요약도 표 배지와 같은 값으로 센다 — 「다음 학기 검사로 대체」는 스캔 대기가 아니라 읽기 채점 상태(2026-11-07 통합 점검)', async () => {
    const { summarize, scanTargetIdsAcross } = await import('@/lib/results-view')
    const T2 = sess('t2', '2026-09-20T01:00:00Z')
    const T1scored: S = { ...T1, status: 'scored', verdict: 'risk' }
    const terms = [{ children: [kid([T2])] }, { children: [kid([T1scored])] }]
    const across = scanTargetIdsAcross(terms)
    // 1학기 표: 대표 검사 t1은 기록지가 t2로 간다 — 스캔 대기로 세면 배지(「다음 학기 검사로 대체」)와 숫자가 어긋난다
    expect(summarize(terms[1].children, across)).toMatchObject({ scanWait: 0, scored: 1, risk: 1, scoring: 0 })
    expect(summarize([kid([T1])], across)).toMatchObject({ scanWait: 0, scoring: 1 })
    // 2학기 표의 t2는 여전히 스캔 대기 · 대상 id를 안 주면 종전대로
    expect(summarize(terms[0].children, across)).toMatchObject({ scanWait: 1 })
    expect(summarize(terms[1].children)).toMatchObject({ scanWait: 1, scored: 0 })
  })
})
