// lib/dictation.ts — 선생님 페이지 「받아쓰기 문항」(서버 전용 — 실제 문항이 나온다).
// 선생님이 학년과 학기를 골라 받아쓰기 문항을 보고 PDF로 받는다. 볼 수 있는 문항은 역할로 나눈다 — 담당자 확정(2026-12-08,
// 카톡 「오케이!!」 사용자 전달):
//  · 담임: 맡은 학년의 1학기·2학기 문항
//  · 기초학습 담당: 모든 학년·모든 학기 문항
// 3학년 이상 담임은 2학년 문항을 본다 — 3~6학년은 2학년 양식으로 검사하므로(담당자 확정 2026-11-29, lib/forms `formFor`).
// 이 대응은 그 규칙에서 따라 나온 해석이다 — 12-08 회신 원문에는 3학년 이상이 따로 적혀 있지 않다.
// 화면 코드는 이 모듈을 값으로 import하지 않는다(문항이 공개 번들에 실린다) — 타입만 `import type`.
import { FORMS, writingPrompts, type SurveyForm } from './forms'
import { G1S2 } from './forms/g1s2'
import { G2S2 } from './forms/g2s2'

/**
 * 선생님 페이지에 내놓는 양식. **1학기 양식(`g1`·`g2`)은 넣지 않는다** — 1학기 문항은 새로 바뀔 예정이고(담당자 2026-10-20),
 * 담당자에게 「1학기 새 문항이 오기 전까지는 2학기 문항만 볼 수 있다」고 알렸다(사용자 확정 2026-12-08 — 담당자 회신 아님).
 * 새 1학기 양식을 추가하면 여기에도 넣는다. 승인 메일은 이 목록과 상관없이 승인한 날의 학기 양식을 싣는다.
 */
export const DICTATION_FORM_IDS: readonly string[] = [G1S2.id, G2S2.id]

/** 문항 양식의 학년 — 양식은 1학년용과 2학년용뿐이다(3학년 이상은 2학년용) */
export type DictationGrade = 1 | 2
export const dictationGradeOf = (grade: number): DictationGrade => (grade <= 1 ? 1 : 2)

/** 역할 판단에 쓰는 반 한 줄 — 선생님 반 목록(`TeacherClass`)의 일부 */
export interface DictationClass { grade: number; role: 'homeroom' | 'basic'; past: boolean }

/**
 * 볼 수 있는 문항 학년. **이번 학년도 반만** 센다 — 지난 학년도에 맡았던 학년의 문항까지 열어 둘 까닭이 없다(사용자 확정 2026-12-08 —
 * 담당자 회신 아님). 이번 학년도 반 가운데 기초학습 담당이 하나라도 있으면 모든 학년, 아니면 맡은 반들의 학년.
 */
export function dictationGrades(classes: readonly DictationClass[]): DictationGrade[] {
  const now = classes.filter(c => !c.past)
  if (now.some(c => c.role === 'basic')) return [1, 2]
  return [...new Set(now.map(c => dictationGradeOf(c.grade)))].sort()
}

/** 화면에 내려 주는 문항 한 벌 — 화면은 `import type`으로만 쓴다 */
export interface DictationSet {
  formId: string
  grade: DictationGrade
  semester: 1 | 2
  kind: 'word' | 'sentence'
  /** 불러 주는 순서 = 기록지 칸 번호 순서(lib/forms `writingPrompts`) */
  items: string[]
}

const setOf = (f: SurveyForm): DictationSet => ({
  formId: f.id, grade: dictationGradeOf(f.grades[0]), semester: f.semester, kind: f.writing.kind, items: writingPrompts(f),
})

/** 이 선생님이 볼 수 있는 문항 — 학년, 학기 순 */
export function dictationSets(classes: readonly DictationClass[], forms: readonly SurveyForm[] = FORMS): DictationSet[] {
  const grades = new Set(dictationGrades(classes))
  return forms.filter(f => DICTATION_FORM_IDS.includes(f.id)).map(setOf)
    .filter(s => grades.has(s.grade))
    .sort((a, b) => a.grade - b.grade || a.semester - b.semester)
}
