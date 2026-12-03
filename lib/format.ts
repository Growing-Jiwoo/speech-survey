// lib/format.ts — 표시용 포맷 공용 헬퍼(순수 함수).
export const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * 초 → "m:ss". null·NaN·음수는 '—'(길이 미상)로 표기한다.
 * 오디오 플레이어의 시간 표시와 결과지의 녹음 길이 컬럼이 공유한다.
 */
export function fmtDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '—'
  return `${Math.floor(sec / 60)}:${pad2(Math.floor(sec % 60))}`
}

/** 반 선택지의 화면 상한. `classNoSchema`(lib/schema.ts)는 DB·검증용으로 0~99까지 넓게 열어
 *  두지만, 드롭다운은 실사용 범위에 맞춰 이만큼만 보여준다. */
export const MAX_CLASS_NO = 20

/** 반 드롭다운 선택지: 단일학급(반 없음) = 0, 그 외 1~MAX_CLASS_NO.
 *  관리자 발급 화면(CodeIssuer)과 교사 신청 화면(/apply)이 **같은 스키마**(classCodeFields)로
 *  들어가므로 선택지도 한 곳에서 나온다 — 한쪽만 늘리면 같은 학급을 한 화면에서는 만들 수
 *  있고 다른 화면에서는 못 만드는 일이 생긴다. */
export const CLASS_OPTIONS = [
  { value: '0', label: '단일학급 (반 없음)' },
  ...Array.from({ length: MAX_CLASS_NO }, (_, i) => ({ value: String(i + 1), label: `${i + 1}반` })),
]

/** 교사 신청(/apply)이 받는 학년 — 1~6학년. 담당자 확정(2026-11-29): 3학년 이상은 2학년 문항·기준으로 검사한다(lib/forms
 *  `formFor`). 신청서는 3학년 이상을 고르면 그 안내를 보인다(`gradeNotice`). 종전(2026-10-22)에는 1·2학년만 받았다.
 *  화면 선택지와 서버 검증(`applySchema`)이 이 배열 하나를 쓴다. */
export const APPLY_GRADES: readonly number[] = [1, 2, 3, 4, 5, 6]
/** 신청서에서 3학년 이상을 고르면 학년 칸 아래 보이는 안내 — 문구는 담당자 제안(2026-11-29)을 해요체로, 신청서에서만 보인다
 *  (결과보고서에는 싣지 않는다 — 사용자 확정 같은 날). 1·2학년이면 null. */
export function gradeNotice(grade: number): string | null {
  return grade >= 3 ? '이 검사는 초등학교 1, 2학년용이에요. 3학년 이상 학생은 2학년과 같은 기준으로 결과가 나와요.' : null
}
export const APPLY_GRADE_OPTIONS = APPLY_GRADES.map(g => ({ value: String(g), label: `${g}학년` }))

/** 학년·반 표기. 반 0은 "단일학급(반 없음)" — 학년당 한 학급인 학교를 위해 010에서 허용했다. */
export function gradeClassLabel(grade: number, classNo: number): string {
  return classNo === 0 ? `${grade}학년 단일학급` : `${grade}-${classNo}`
}

/** 안내 문장 속 학급 — 「예시초 1-2 학급」. 단일학급은 표기가 이미 「학급」으로 끝나 「2학년 단일학급 학급」으로 겹치지 않게
 *  붙이지 않는다(2026-10-22 출시 전 점검). 승인 안내(메일·평문)·결과지 링크 메일의 첫 문장이 쓴다 */
export function classPhrase(schoolName: string, grade: number, classNo: number): string {
  const where = `${schoolName} ${gradeClassLabel(grade, classNo)}`
  return classNo === 0 ? where : `${where} 학급`
}

/** 결과지 머리글용 풀어 쓴 학급 표기 — `1학년 2반`, 단일학급은 `1학년 단일학급`.
 *  목록 표의 좁은 칸은 `gradeClassLabel`(`1-2`)을 그대로 쓴다. */
export function classLabel(grade: number, classNo: number): string {
  return classNo === 0 ? `${grade}학년 단일학급` : `${grade}학년 ${classNo}반`
}

/** 담임 연락처 표기. 전화·이메일 중 있는 값만 이어붙이고, 둘 다 없으면 안내 문구를 낸다. */
export function contactLabel(
  phone: string | null | undefined,
  email: string | null | undefined,
): string {
  const parts = [phone, email].filter((v): v is string => !!v)
  if (parts.length > 0) return parts.join(' · ')
  return '연락처 없음'
}

/**
 * 관리자 결과지 화면의 검사일 표기(KST 고정). 검사는 한국 학교에서 이뤄지는데 서버(Vercel)는 UTC라,
 * 타임존을 고정하지 않으면 아침 검사(08:00 KST = 전날 23:00 UTC)가 하루 전으로 찍힌다.
 * 결과보고서 PDF는 월·일을 두 자리로 적는 `reportDateLabel`을 쓴다(같은 KST 기준).
 */
export function sheetDateLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })
}

/**
 * 검사 기록 삭제 확인 창의 회차 안내: 지우는 회차와 남는 회차. 재검사가 아니면 null이다.
 * 담당자가 「1·2회차를 지우면 3회차도 지워지나」를 물었다(2026-10-24). 창이 아이 이름만 말하고 「모두 영구 삭제」라고 해서
 * 그 아이의 기록 전부가 지워지는 것처럼 읽혔다.
 */
export function deleteRetestNote(retest: { nth: number; of: number } | null): { target: string; kept: string } | null {
  if (!retest) return null
  const kept = Array.from({ length: retest.of }, (_, i) => i + 1).filter(n => n !== retest.nth)
  return { target: `${retest.nth}/${retest.of}회차`, kept: `${kept.map(n => `${n}/${retest.of}`).join('·')}회차` }
}

/** KST 기준 [년, 월, 일]. 결과보고서의 검사일·학기 판정이 같은 시각 기준을 써야 한다. */
function kstYmd(iso: string): [number, number, number] {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(iso)).split('-').map(Number)
  return [p[0], p[1], p[2]]
}

/** 결과보고서 검사일 표기 `2026. 09. 19.` — 담당자 양식(2026-09-28)이 월·일을 두 자리로 적는다
 *  (`sheetDateLabel`의 `2026. 9. 19.`과 다르다). */
export function reportDateLabel(iso: string): string {
  const [y, m, d] = kstYmd(iso)
  return `${y}. ${pad2(m)}. ${pad2(d)}.`
}

/** DB 저장형 생년월일 `YYMMDD` → 결과보고서 표기 `2019. 03. 15.`.
 *  세기는 20으로 고정한다 — 초등학생의 생년은 2000년대뿐이다. */
export function birthLabel(yymmdd: string): string {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(yymmdd)
  if (!m) return yymmdd
  return `20${m[1]}. ${m[2]}. ${m[3]}.`
}

/**
 * 검사일의 학기. 3~8월 → 1학기, 9~2월 → 2학기.
 * 담당자 확정(2026-10-20) — 「1학기는 3~8월 2학기는 9~2월을 기준으로 세워도 될까?」에 「응응!」(처음은 사용자 확정
 * 2026-09-28). 두 곳이 쓴다: 새 세션의 양식 고르기(lib/db `createSession` → lib/forms `formFor`)와 결과보고서
 * 「학년 / 학기」 칸. 양식은 세션 행에 적히므로(migration 008) 이 경계를 바꿔도 이미 한 검사의 문항은 그대로다.
 */
export function semesterOf(iso: string): 1 | 2 {
  const month = kstYmd(iso)[1]
  return month >= 3 && month <= 8 ? 1 : 2
}

/** 학기 — 학년도(3월~다음 해 2월)와 학기. 1·2월은 **앞 해** 학년도의 2학기다(2027년 2월 = 2026학년도 2학기). */
export interface Term { year: number; semester: 1 | 2 }

/**
 * 검사(시작 시각, KST)가 속한 학기. 사용자 확정(2026-11-05) — 담당자 회신 아님: 담당자가 「1학기에 참여한 교사가 2학기에도
 * 같은 학급 코드로 해도 되나, 관리자가 알 방법은?」을 물었고 사용자가 「관리자 페이지 포함해서 학기 구분되게 고쳐둘게」로
 * 답했다. 학기 경계는 양식을 고르는 `semesterOf`(3~8월 1학기 · 9~2월 2학기 — 담당자 확정 2026-10-20) 그대로라, 같은 검사의
 * 양식과 학기가 갈리지 않는다. 학년도는 한국 학교 학년도(3월 시작)다.
 * 학급 코드는 만료가 없어 같은 반이 1학기 코드로 2학기에도 검사한다 — 그래서 재검사 차수·대표 검사·시작 화면의 「검사함」·
 * 스캔본이 붙을 검사는 **같은 학기 안에서만** 센다(lib/results termGroups · lib/db rosterWithTested · lib/adminStats retestOrdinals).
 */
export function termOf(iso: string): Term {
  const [y, m] = kstYmd(iso)
  return { year: m <= 2 ? y - 1 : y, semester: semesterOf(iso) }
}

/**
 * 학급이 지난 학년도 것인가 — 그 학급으로는 새 검사를 시작하지 않는다(결과 보기·스캔본·결과지는 둔다). 사용자 확정(2026-11-29) —
 * 담당자 회신 아님. 학급 코드에는 만료가 없어, 막지 않으면 3월에 진급한 아이가 지난 학년 양식으로 검사된다(migration 012).
 */
/** 신청한 선생님의 역할 표기 — 결과지 화면·메일·관리자 화면의 「담임 김서연」 자리(체크리스트 3.23). 기초학습 담당이 신청한 반에
 *  「담임」이라고 쓰면 틀린 말이다(담당자 요청 2026-11-29 — 기초학습 담당이 여러 반을 신청한다) */
export const roleLabel = (role: 'homeroom' | 'basic' | undefined) => (role === 'basic' ? '기초학습 담당' : '담임')

/** 선생님 페이지에서 결과지 토큰이 끝났을 때(로그인 3시간) — 라우트 문구 「링크가 만료됐거나…」는 메일 링크 기준이라 바꿔 보인다 */
export const TEACHER_EXPIRED = '로그인 시간이 지났어요. 다시 로그인해 주세요.'

export const PAST_YEAR_MSG = '지난 학년도 학급 코드예요. 새 학년도 검사는 다시 신청해 주세요.'
export const pastSchoolYear = (schoolYear: number, nowIso = new Date().toISOString()) => schoolYear < termOf(nowIso).year

/** 학기 열쇠 `2026-2` — URL·API에 싣는 값. 연도가 네 자리라 글자 순서가 곧 시간 순서다. */
export const termKey = (t: Term) => `${t.year}-${t.semester}`
export const termKeyOf = (iso: string) => termKey(termOf(iso))

/** `2026-2` → 학기. 형식이 아니면 null(URL에서 온 값을 그대로 믿지 않는다) */
export function parseTermKey(key: string): Term | null {
  const m = /^(\d{4})-([12])$/.exec(key)
  return m ? { year: Number(m[1]), semester: Number(m[2]) as 1 | 2 } : null
}

/** 학기 표기 — `2026학년도 2학기`(교사 결과지·결과지 받기 창), 좁은 칸과 파일 이름은 `short`로 `2026-2학기` */
export function termLabel(t: Term | string, { short = false } = {}): string {
  const v = typeof t === 'string' ? parseTermKey(t) : t
  if (!v) return String(t)
  return short ? `${v.year}-${v.semester}학기` : `${v.year}학년도 ${v.semester}학기`
}

/**
 * 승인 안내의 「결과지 받는 방법」 — 3채널(approvedMail HTML · approvalNoticeText 평문 · 관리자
 * [안내 문구 복사])이 **이 배열 하나**를 쓴다. 한쪽에만 문구가 살아나면 채널에 따라 안내가 갈리므로
 * `tests/mail.test.ts`가 두 채널 모두 담는지 대조한다. 사용자 확정 2026-09-22.
 * 결과지와 명단 관리는 선생님 페이지에서 한다(체크리스트 3.20 — 종전에는 시작 화면 [결과지 받기]가 메일로 링크를 보냈다).
 */
export const RESULTS_GUIDE_LINES = [
  '채점이 끝나면 선생님 페이지의 [결과지 받기]로 결과지를 받으실 수 있습니다.',
  // 사용자 확정(2026-11-05) — 담당자 회신 아님. 전학 간 학생 빼기와 학생 추가(담당자 요청 2026-11-29)는 선생님 페이지의 학생 표에 있다
  '전학 간 학생은 선생님 페이지의 「명단에서 빼기」로 뺄 수 있고(검사 기록은 남습니다), 새로 온 학생은 [학생 추가]로 넣을 수 있습니다.',
] as const

/** 승인 안내의 「선생님 페이지」 절(체크리스트 3.20·3.21) — 두 채널이 같은 말을 쓴다. 아이디는 신청한 이메일이고, 비밀번호는
 *  메일의 [비밀번호 정하기] 링크나 로그인 화면에서 정한다. **평문·복사 문구에는 비밀번호 링크를 넣지 않는다** — 카톡·문자로 퍼진다. */
export function teacherPageLines(teacherUrl: string, { withButton = false } = {}): string[] {
  return [
    `선생님 페이지(${teacherUrl})에서 기록지 인쇄, 검사 실시, 스캔본 올리기, 결과지 받기를 하실 수 있습니다. 학급 코드도 그 페이지에 있습니다.`,
    // 메일에 [비밀번호 정하기] 버튼이 붙을 때는 그 버튼을 가리킨다 — 두 길을 한꺼번에 안내하면 어느 쪽을 해야 할지 헷갈린다
    withButton
      ? '아이디는 신청하신 이메일입니다. 아래 [비밀번호 정하기] 버튼으로 비밀번호를 정해 주시기 바랍니다.'
      : '아이디는 신청하신 이메일입니다. 처음이시면 로그인 화면의 「처음 오셨거나 비밀번호를 잊으셨나요?」를 눌러 비밀번호를 정해 주시기 바랍니다.',
  ]
}

/** 승인 안내의 「시작하는 방법」 — 두 채널이 같은 말을 쓴다 */
export const START_GUIDE_LINES = [
  '선생님 페이지에서 [검사 실시]를 누르거나, 검사 주소로 들어가 학급 코드를 입력합니다.',
  '등록하신 학생 명단이 나옵니다. 검사할 학생을 골라 주시기 바랍니다.',
  '이름·생년월일을 확인하고 검사를 시작합니다.',
] as const

/** 승인 안내의 쓰기 기록지 절 제목 — 두 채널(메일·평문)이 같은 말을 쓴다. 쓰기는 늘 스캔본이라(2026-11 말 스캔본 통일)
 *  「~로 하실 때」 조건을 뗐다(종전 「쓰기를 기록지(스캔본)로 하실 때」) */
export const SCAN_GUIDE_TITLE = '쓰기 기록지와 스캔본'

/**
 * 승인 안내의 쓰기 스캔본 진행 순서 — 메일(`approvedMail`)과 평문(`approvalNoticeText`)이 함께 쓰는 단일 소스.
 * 진행 순서 뒤에 **받아쓰기 문항**(`WritingNotice` — 승인한 날의 학기 양식, 기록지 칸 번호 순서)을 싣는다. 담당자 요청
 * (2026-10-20 「스캔본 업로드로 할 경우 문항을 미리 알고 계셔야 할 것 같음. 코드 전달 드릴 때 검사 문항을 알려 드리는 건 어떨지 —
 * 예: 쓰기 스캔본 업로드로 진행하실 경우 받아쓰기는 아래 문항으로 진행 부탁드립니다. 쓰기 기록지는 ~(안내)」) 그대로다.
 * 처음(2026-10-21 오전)에는 메일이 퍼질 것을 걱정해 문항을 빼고 순서만 넣었는데, 요청과 달라 같은 날 문항을 넣었다(사용자 지시).
 * 문항은 화면 코드에 두지 않는다 — 승인 라우트가 서버에서 양식(`lib/forms` `writingPrompts`)을 풀어 메일에 넣고, 같은 값을 응답으로
 * 내려 관리자 [안내 문구 복사]가 쓴다. 안내 문구 자체는 담당자에게 확인받지 않은 사용자 확정(2026-10-21)이고, 말투만
 * 「-다」체로 맞췄다(lib/mail.ts 「문구」 절 — 담당자 확정).
 * 「낱말」·「문장」은 학년이 아니라 **양식의 쓰기 과제**(`WritingNotice.kind`)로 고른다 — 학년과 과제가 늘 같지 않다(3~6학년은
 * 2학년 양식의 문장 쓰기, 종전에는 1학년 양식의 낱말 쓰기). 학년으로 고르던 때는 3학년 학급에 「불러 줄 문장」과 낱말 10개가 함께 실렸다.
 * 버튼 이름은 선생님 페이지 「검사 진행」의 글자 그대로다([기록지 인쇄]·[스캔본 올리기], 체크리스트 3.20). 종전(2026-10-22~11-29)에는
 * 시작 화면의 [쓰기 기록지 인쇄]·[쓰기 스캔본 올리기]였고 스캔본은 담임 메일 링크에서 올렸다.
 */
export function scanGuideLines(kinds: WritingNotice['kind'][]): string[] {
  // 반이 여럿이면(기초학습 담당) 낱말 쓰기(1학년)와 문장 쓰기(2학년 이상)가 함께 있을 수 있다
  const what = new Set(kinds).size > 1 ? '낱말이나 문장' : kinds[0] === 'word' ? '낱말' : '문장'
  return [
    '선생님 페이지의 [기록지 인쇄]로 학생별 쓰기 기록지를 뽑아 주시기 바랍니다.',
    `검사의 쓰기 단계에서 불러 줄 ${what}이 기록지 칸 번호와 함께 화면에 나옵니다. 화면을 보고 불러 주시기 바랍니다.`,
    '반 전체 검사가 끝나면 선생님 페이지의 [스캔본 올리기]로 기록지를 스캔한 파일을 올려 주시기 바랍니다. 담당자가 스캔본을 보고 채점합니다.',
  ]
}

/** 승인 안내에 싣는 받아쓰기 문항 — 승인 라우트가 서버에서 만든다(위 주석). `kind`는 그 양식의 쓰기 과제(낱말 쓰기·문장 쓰기) */
export interface WritingNotice { semester: 1 | 2; kind: 'word' | 'sentence'; items: string[] }

/** 받아쓰기 문항 목록 앞의 한 줄 — 두 채널이 같은 말을 쓴다. 학기를 적는 이유: 문항은 학기마다 다르다(승인한 날의 학기 양식).
 *  조사는 받침에 맞춘다 — 「낱말로」·「문장으로」(「문장로」로 나가던 것, 2026-10-22 출시 전 점검) */
export function writingNoticeLead(w: Pick<WritingNotice, 'semester' | 'kind'>, { withGrade = false } = {}): string {
  // 반이 여럿(기초학습 담당)이고 쓰기 과제가 둘이면 어느 반의 문항인지 앞에 적는다 — 낱말 쓰기는 1학년, 문장 쓰기는 2학년 이상(3학년 이상은 2학년 양식)
  const who = withGrade ? (w.kind === 'word' ? '1학년 반의 ' : '2학년 이상 반의 ') : ''
  return `${who}받아쓰기는 아래 ${w.kind === 'word' ? '낱말로' : '문장으로'} 진행해 주시기 바랍니다(${w.semester}학기 검사지 · 기록지 칸 번호 순서).`
}

/** 승인 안내 한 통에 담는 것(메일·평문 공용) — 담임은 반 하나, 기초학습 담당은 한 신청서의 반 여럿(체크리스트 3.20) */
export interface ApprovalNotice {
  teacherName: string; schoolName: string
  /** 승인한 반 — 학년·반 순 */
  classes: { grade: number; classNo: number; code: string }[]
  /** 검사 주소(앱 주소). 선생님 페이지는 `${surveyUrl}/teacher` */
  surveyUrl: string
  /** 받아쓰기 문항 — 반들의 쓰기 과제(낱말·문장)마다 하나, 낱말 먼저 */
  writings: WritingNotice[]
}

/** 안내 문장 속 학급 — 반 하나는 `classPhrase`(「예시초 1-2 학급」), 여럿은 「예시초 1-2, 1-3, 2-1 학급」 */
export function classesPhrase(schoolName: string, classes: { grade: number; classNo: number }[]): string {
  if (classes.length === 1) return classPhrase(schoolName, classes[0].grade, classes[0].classNo)
  return `${schoolName} ${classes.map(c => gradeClassLabel(c.grade, c.classNo)).join(', ')} 학급`
}

/**
 * 승인 안내 문구(평문) — 관리자가 [안내 문구 복사]로 교사에게 직접 전달하는 예비 경로.
 * 메일이 실패했거나 발송 여부를 알 수 없을 때(`already:true`) 교사가 코드를 받는 **유일한** 길이다.
 *
 * ⚠️ `lib/mail.ts`의 `approvedMail`과 **같은 내용을 유지할 것** — 교사가 메일로 받든 관리자가
 * 붙여넣어 전하든 같은 안내를 읽어야 한다. 한쪽 문구만 고치면 채널에 따라 안내가 갈린다.
 * (mail 쪽은 HTML, 이쪽은 카톡·문자에 그대로 붙일 평문이라 함수를 공유하지는 않는다.)
 *
 * 쓰기 기록지 절(`SCAN_GUIDE_TITLE`)은 두 채널이 `scanGuideLines`를 함께 쓴다(2026-10-21).
 * 소요 시간·준비물·보호자 동의 조건은 담지 않는다 — 메일 쪽에서 뺐으므로 여기서도 뺀다
 * (두 채널이 갈리면 안 된다). 그 내용은 신청 화면에서 교사가 이미 읽고 체크한 것이다.
 * 사용자 확정 2026-08-22. 연구윤리 검토본이 오면 mail.ts와 함께 교체.
 */
export function approvalNoticeText(v: ApprovalNotice): string {
  const many = v.writings.length > 1
  return [
    `${v.teacherName} 선생님, 안녕하십니까.`,
    `${classesPhrase(v.schoolName, v.classes)}의 읽기 선별검사 신청을 확인했습니다.`,
    '',
    ...(v.classes.length === 1
      ? [`학급 코드: ${v.classes[0].code}`]
      : ['학급 코드', ...v.classes.map(c => `- ${gradeClassLabel(c.grade, c.classNo)}: ${c.code}`)]),
    `검사 주소: ${v.surveyUrl}`,
    '',
    '선생님 페이지',
    ...teacherPageLines(`${v.surveyUrl}/teacher`).map(l => `- ${l}`),
    '',
    '시작하는 방법',
    ...START_GUIDE_LINES.map(l => `- ${l}`),
    '',
    SCAN_GUIDE_TITLE,
    // 쓰기 과제가 둘이면(1학년 반과 2학년 이상 반) 진행 순서는 한 번, 문항은 과제마다
    ...scanGuideLines(v.writings.map(w => w.kind)).map(l => `- ${l}`),
    ...v.writings.flatMap(w => ['', writingNoticeLead(w, { withGrade: many }), ...w.items.map((t, i) => `${i + 1}. ${t}`)]),
    '',
    '결과지 받는 방법',
    ...RESULTS_GUIDE_LINES.map(l => `- ${l}`),
    '',
    '이 안내를 보관해 주시기 바랍니다. 학급 코드는 선생님 페이지에서도 확인하실 수 있습니다.',
  ].join('\n')
}
