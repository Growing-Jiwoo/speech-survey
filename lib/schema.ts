import { z } from 'zod'
import { REGION_NAMES } from './schools'
import { APPLY_GRADES } from './format'

/** 이름: 완성형 한글·영문만, 단어 사이 단일 공백, 1~30자. (호출 전 trim·연속공백 정규화 전제) */
export const NAME_RE = /^[가-힣a-zA-Z]+( [가-힣a-zA-Z]+)*$/
const PHONE_RE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const MONTH_MAX_DAY = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] // YY만으로 윤년 판단 불가 → 2월 29 허용

export const nameSchema = z.string().min(1).max(30).regex(NAME_RE)

export const birthYmdSchema = z.string().regex(/^\d{6}$/).refine(v => {
  const mm = Number(v.slice(2, 4)), dd = Number(v.slice(4, 6))
  if (mm < 1 || mm > 12) return false
  return dd >= 1 && dd <= MONTH_MAX_DAY[mm - 1]
})

export const gradeSchema = z.number().int().min(1).max(6)
/** 반 번호. 0은 "단일학급(반 없음)" — 학년당 한 학급인 학교를 위해 010에서 허용.
 *  화면 드롭다운은 20까지만 제공하지만(lib/format.ts의 MAX_CLASS_NO — 발급·신청 화면이 공유), DB·스키마는 넓게 두어
 *  나중에 범위를 늘릴 때 마이그레이션이 필요 없게 한다. */
export const classNoSchema = z.number().int().min(0).max(99)
export const genderSchema = z.enum(['남', '여'])

/** 학급 코드 알파벳 — 혼동 문자(0·O·1·I·L) 제외 31자. 발급(lib/class-code)과 입력 검증이 공유. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LEN = 6
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LEN}}$`)

/** 학급 코드 — 입력은 소문자·양끝 공백을 허용하고 대문자로 정규화해 검증한다. */
export const classCodeSchema = z.string().max(20)
  .transform(s => s.trim().toUpperCase())
  .pipe(z.string().regex(CODE_RE))

/** 아동 번호(학급 내 출석 번호). 중복 생성은 막지 않는다 — 스펙 "중복 검사 경고". */
export const childNoSchema = z.number().int().min(1).max(99)

/** 폼에서 칸별로 검사할 때 쓰는 단일 필드 스키마(빈 값 허용 안 함).
 *  전화번호는 하이픈 유무 모두 입력받되 저장값은 하이픈을 뗀다(사용자 확정 2026-08-13). */
export const phoneSchema = z.string()
  .transform(s => s.trim())
  .pipe(z.string().regex(PHONE_RE))
  .transform(s => s.replace(/-/g, ''))
export const emailSchema = z.string().regex(EMAIL_RE)

/** 발급 폼·세션 생성 폼의 선택 연락처 칸. 빈 문자열 = 미입력. 전화는 검증 후 하이픈을 뗀다. */
const optionalPhone = z.string().max(60).default('')
  .transform(s => s.trim())
  .refine(s => s === '' || PHONE_RE.test(s), '전화번호 형식이 올바르지 않아요.')
  .transform(s => s.replace(/-/g, ''))
const optionalEmail = z.string().max(60).default('')
  .transform(s => s.trim().toLowerCase())
  .refine(s => s === '' || EMAIL_RE.test(s), '이메일 형식이 올바르지 않아요.')

/** 필수 이메일 + trim. 엑셀·메일 클라이언트에서 그대로 붙여넣으면 앞뒤 공백이 따라오기 쉬운데
 *  EMAIL_RE는 완전 앵커라 trim 없이는 그 공백만으로 거부된다 — applySchema에서 이메일은
 *  승인 코드를 받는 유일한 경로라 이 오탐이 특히 치명적이라 별도로 둔다.
 *  소문자로 맞춘다 — 이 이메일이 선생님 페이지 로그인 아이디다(migration 013, 대소문자만 다른 같은 메일이 계정 둘로 갈리지 않게). */
const requiredEmail = z.string().max(60)
  .transform(s => s.trim().toLowerCase())
  .pipe(z.string().regex(EMAIL_RE, '이메일 형식이 올바르지 않아요.'))

/** 문자열 정규화: trim + 연속 공백 1칸 (기존 라우트 cleanStr와 동일 규칙). */
const cleaned = z.string().transform(s => s.trim().replace(/\s+/g, ' '))

/** POST /api/sessions 바디 — 직접 입력 모드. 학급 정보는 받지 않는다(서버가 코드에서 복사 — 스펙).
 *  `fromRoster: z.undefined().optional()` — `fromRoster: true`가 이 스키마를 통과하는 일을
 *  원천 차단한다(`.optional()`이 없으면 이 필드를 아예 안 보내는 보통의 직접 입력 요청조차
 *  키가 없다는 이유로 거부된다 — z.undefined()는 "값이 undefined"가 아니라 "키가 존재하고
 *  그 값이 undefined"를 요구한다). 이게 없으면 z.union의 멤버 순서가 "명단 모드는 이름·
 *  생년월일을 신뢰하지 않는다"는 불변식을 지키는 유일한 근거가 되어 버린다(뒤바뀌면
 *  fromRoster:true + 위조 이름이 이 스키마를 통과해 fromRoster 키만 벗겨지고 위조값이 그대로
 *  createSession에 실린다 — 리뷰에서 실증됨). 이 필드를 두면 순서와 무관하게 스키마 자체가 막는다. */
/** 세션 생성 멱등 키 — 확인 모달을 열 때 화면이 만드는 UUID. 연타·재전송이 같은 키로
 *  오면 서버가 첫 세션을 그대로 돌려준다(migration 004). 없어도 통과시킨다 —
 *  구버전 화면이나 테스트가 키 없이 부를 수 있고, 그때는 멱등 보장만 없다. */
export const idemKeySchema = z.string().uuid().optional()

/** 검사할 때는 법정대리인 동의 체크를 받지 않는다 — 담당자 요청(2026-10-22) 「개인정보 수집, 이용 안내: 이건 교사가 신청할 때
 *  한 번만 받고, 검사 실시할 때는 빼는게 어떨까?」. 종전에는 두 모드 모두 `guardianConsent: z.literal(true)`가 게이트였다.
 *  배포 중 열려 있던 옛 화면이 그 값을 실어 와도 아래 객체가 모르는 키라 벗겨질 뿐 거부하지 않는다. 동의 확인 시각은
 *  라우트가 정한다(app/api/sessions — 명단 아동은 학급 신청 시각). */
export const sessionCreateDirectSchema = z.object({
  fromRoster: z.undefined().optional(),
  code: classCodeSchema,
  childNo: childNoSchema,
  idemKey: idemKeySchema,
  name: cleaned.pipe(nameSchema),
  gender: genderSchema,
  birthYmd: birthYmdSchema,
  /** 「이 학생을 명단에 추가해요(법정대리인 동의를 받은 학생이에요)」를 켜고 시작했다 — 서버가 명단에 넣고 그 시각을 동의
   *  확인으로 적는다(사용자 확정 2026-11-05). 동의 확인이라 `true`만 받는다(기본 꺼짐 — 화면이 미리 켜 두지 않는다). */
  addToRoster: z.literal(true).optional(),
})

/** 명단 모드 — 신청 때 등록한 명단에서 서버가 값을 복사한다. 클라이언트가 보낸
 *  이름·생년월일을 믿지 않는 것이 핵심이라, 이 모드에는 그 필드 자체가 없다. */
export const sessionCreateFromRosterSchema = z.object({
  fromRoster: z.literal(true),
  code: classCodeSchema,
  childNo: childNoSchema,
  idemKey: idemKeySchema,
})

/** 두 모드의 유니온. z.union은 순서대로 시도해 처음 통과하는 스키마를 쓴다 — 명단 모드를
 *  먼저 둔 것 자체는 우연이 아니지만(정상 요청이 어느 쪽이든 한 번에 맞는 스키마로 붙게),
 *  **불변식(신원 위조 방지)이 이 순서에 기대면 안 된다** — 그래서 `sessionCreateDirectSchema`에
 *  `fromRoster: z.undefined()`를 박아 뒀다: `fromRoster: true`인 바디는 순서를 뒤집어도
 *  direct 스키마를 절대 통과할 수 없다.
 *  두 z.object 모두 기본이 "모르는 키는 벗긴다"라, fromRoster:true와 함께
 *  name/gender/birthYmd를 얹어 보내는 요청(클라이언트가 신원을 같이 보냈다고 착각하는 상황)은
 *  명단 스키마가 통과해 그 필드들을 조용히 벗겨낸다. 이는 트랩이 아니라 의도다: 명단 모드가
 *  서버 신뢰 값만 쓴다는 계약을 정확히 반영한다(라우트가 어차피 그 필드를 읽지 않으므로
 *  .strict()로 400 처리해도 실질은 같지만, 400은 "형식 오류"를 뜻하고 여기 실제 상황은
 *  "무시됐을 뿐 요청은 유효하다"이므로 200 + 조용한 무시 쪽이 상태 코드의 의미에 더 맞는다). */
export const sessionCreateSchema = z.union([sessionCreateFromRosterSchema, sessionCreateDirectSchema])
export type SessionCreateInput = z.infer<typeof sessionCreateDirectSchema>

/** 명단에서 빼기·되살리기 바디 — 교사 결과지(`POST /api/results/<토큰>/roster`)와 관리자(`PATCH /api/admin/codes/<id>/roster`)가
 *  같다. 사용자 확정(2026-11-05) — 담당자 회신 아님. */
export const rosterRemovedSchema = z.object({
  childNo: childNoSchema,
  removed: z.boolean(),
})

/** PATCH /api/admin/sessions/[id] 바디 — 검사자가 잘못 입력한 **아동 식별값**만 고친다.
 *
 *  학급 정보(학년·반·학교·담임)가 여기 없는 것은 빠뜨린 게 아니라 **의도**다:
 *  - 양식은 세션의 `form_id`(migration 008)가 정하고, `form_id`가 없는 옛 세션은 `grade`로 고른다(`formOfSession`).
 *    저장된 점수는 그 양식의 문항 코드(`ww01`…)로 쌓여 있어, 학년을 바꾸면 옛 세션은 존재하지 않는 문항을 가리키게
 *    되고 결과지·결과보고서 PDF가 다른 양식으로 다시 그려진다. 판정 기준의 「임시」 여부도 학년으로 가린다.
 *  - 학교·반·담임은 검사 당시 값을 보존하려고 일부러 비정규화 복사한 것이라, 여기서 고치면
 *    그 취지가 무너진다.
 *  학급 코드를 통째로 잘못 골랐다면 아이가 다른 검사지로 검사받은 것이므로 기록이 무효다 —
 *  수정이 아니라 삭제 후 재검사가 맞다. 서버는 이 스키마로 **화이트리스트**를 강제한다.
 *  (사용자 확정 2026-08-15) */
export const sessionEditSchema = z.object({
  childNo: childNoSchema,
  name: cleaned.pipe(nameSchema),
  gender: genderSchema,
  birthYmd: birthYmdSchema,
})
export type SessionEditInput = z.infer<typeof sessionEditSchema>

/** 학급 코드 발급 폼의 공통 필드. refine이 걸리면 extend가 안 되므로 객체를 분리해 둔다 —
 *  관리자 직접 발급(classCodeCreateSchema)과 교사 신청(applySchema)이 공유한다. */
const classCodeFields = z.object({
  region: z.string().refine(r => REGION_NAMES.includes(r)),
  // 학교 ID는 학교 목록(public/schools)의 10자리 코드다. 상한이 없으면 공개 신청 라우트로 임의 길이 문자열이
  // DB에 실린다 — 목록 코드보다 넉넉하게 20자.
  schoolId: cleaned.pipe(z.string().min(1).max(20)),
  schoolName: cleaned.pipe(z.string().min(1).max(100)),
  grade: gradeSchema,
  classNo: classNoSchema,
  teacherName: cleaned.pipe(nameSchema),
  teacherPhone: optionalPhone,
  teacherEmail: optionalEmail,
})

/** POST /api/admin/codes 바디 — 학급 코드 발급 폼.
 *  이메일 **필수**(사용자 확정 2026-09-22): 교사 결과지 링크가 `teacher_email`로만 가므로 이메일
 *  없는 학급은 결과를 받을 방법이 없다. 종전 「전화·이메일 둘 중 하나」는 코드를 전화로 불러 주던
 *  시절의 규칙이다. 전화는 여전히 선택. DB 제약(phone or email)은 그대로 둔다 — 앱이 더 엄격하면 된다. */
export const classCodeCreateSchema = classCodeFields.extend({ teacherEmail: requiredEmail })
export type ClassCodeCreateInput = z.infer<typeof classCodeCreateSchema>

/** PATCH /api/admin/codes/[id] 바디 — 담임 이메일 수정. **이 한 필드만** 받는다: 학급 정보를 여기서
 *  바꾸면 세션에 복사된 임상 기록과 어긋난다(sessionEditSchema가 화이트리스트인 것과 같은 이유). */
export const classCodeEmailSchema = z.object({ teacherEmail: requiredEmail })
export type ClassCodeEmailInput = z.infer<typeof classCodeEmailSchema>

/** 신청 명단 한 줄 — sessions의 같은 컬럼과 동일 규칙(제약이 어긋나면 복사가 실패한다). */
export const rosterChildSchema = z.object({
  childNo: childNoSchema,
  name: cleaned.pipe(nameSchema),
  gender: genderSchema,
  birthYmd: birthYmdSchema,
})
export type RosterChildInput = z.infer<typeof rosterChildSchema>

/** 신청서의 반 하나 — 학년·반·명단. 신청 학년은 lib/format `APPLY_GRADES` 하나로 정한다(지금 1~6학년 — 담당자 확정 2026-11-29).
 *  화면 선택지만 줄이면 공개 라우트로 들어온다. */
const applyClassSchema = z.object({
  grade: gradeSchema.refine(g => APPLY_GRADES.includes(g), '신청할 수 없는 학년이에요.'),
  classNo: classNoSchema,
  // .max(99)는 child_no 범위(1~99)+중복 검사로 보면 도달 불가능해 보이지만, zod는 array().max()를
  // refine보다 먼저 평가한다 — 수천 행짜리 잘못된 파일이 Set 중복 검사를 돌기 전에 여기서 바로 끊긴다.
  roster: z.array(rosterChildSchema).min(1, '학생을 한 명 이상 등록해 주세요.').max(99)
    .refine(r => new Set(r.map(c => c.childNo)).size === r.length,
      '같은 번호가 두 번 있어요.'),
})

/** 한 신청서의 반 수 상한 — 기초학습 담당이 한 학교의 여러 학년 반을 맡아도 넉넉하게. 공개 라우트라 상한을 둔다 */
export const APPLY_MAX_CLASSES = 30

/** POST /api/apply 바디 — 교사 신청. 직접 발급과 달리 **이메일이 필수**다:
 *  승인 메일이 유일한 코드 전달 경로라서다(신청 완료 화면은 코드를 보여주지 않는다 — 스펙).
 *  신청하는 선생님의 역할(`role`)과 반 목록(`classes`)을 받는다(체크리스트 3.17 — 담당자 요청 2026-11-29 「기초학습 담당 선생님은
 *  여러 반을 한 번에」). 담임은 한 반, 기초학습 담당은 여러 반. 배포 전에 열어 둔 옛 신청서(한 반짜리 `grade`·`classNo`·`roster`)도
 *  담임 한 반으로 받는다. */
export const applySchema = z.preprocess(
  b => (b && typeof b === 'object' && !('classes' in b) && 'roster' in b)
    ? { ...b, classes: [{ grade: (b as { grade?: unknown }).grade, classNo: (b as { classNo?: unknown }).classNo, roster: (b as { roster?: unknown }).roster }] }
    : b,
  classCodeFields.omit({ grade: true, classNo: true }).extend({
    teacherEmail: requiredEmail,
    role: z.enum(['homeroom', 'basic']).default('homeroom'),
    classes: z.array(applyClassSchema).min(1, '반을 하나 이상 등록해 주세요.').max(APPLY_MAX_CLASSES)
      .refine(cs => new Set(cs.map(c => `${c.grade}-${c.classNo}`)).size === cs.length, '같은 반이 두 번 있어요.'),
  }).refine(d => d.role === 'basic' || d.classes.length === 1, '담임 신청은 한 반만 할 수 있어요.'),
)
export type ApplyInput = z.infer<typeof applySchema>

/** POST /api/sessions/verify-code 바디. childNo가 없으면 시작 화면이 드롭다운용 명단을
 *  요청하는 것이고, 있으면 "명단에 없는 학생" 폴백이 그 번호 하나의 중복 검사 상태를 묻는 것이다. */
export const verifyCodeSchema = z.object({ code: classCodeSchema, childNo: childNoSchema.optional() })


// ---------- 선생님 페이지 (체크리스트 3단계) ----------

/** 비밀번호 규칙 — 8자 이상(사용자 확정 2026-11-27, 담당자에게 보낸 자료 2쪽). 상한은 해시 비용을 묶는 선이다 */
export const TEACHER_PW_MIN = 8
const newTeacherPassword = z.string()
  .min(TEACHER_PW_MIN, `비밀번호는 ${TEACHER_PW_MIN}자 이상으로 정해 주세요.`).max(128, '비밀번호가 너무 길어요.')
/** 로그인 아이디 = 신청할 때 적은 이메일(소문자) */
const teacherEmailSchema = requiredEmail

export const teacherLoginSchema = z.object({ email: teacherEmailSchema, password: z.string().min(1).max(128) })
export const teacherLinkRequestSchema = z.object({ email: teacherEmailSchema })
/** 링크 토큰은 32바이트 base64url(43자) — lib/teacher `newLinkToken` */
export const TEACHER_LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
export const teacherSetPasswordSchema = z.object({ token: z.string().regex(TEACHER_LINK_TOKEN_RE), password: newTeacherPassword })
export const teacherChangePasswordSchema = z.object({ current: z.string().min(1).max(128), password: newTeacherPassword })

/** 선생님 페이지 [학생 추가] 바디(`POST /api/results/<토큰>/roster`, 체크리스트 3.14 — 담당자 요청 2026-11-29). 법정대리인 동의 확인은
 *  필수다 — 신청 때 함께 올라온 아이와 같은 근거를 이 아이도 갖게(검사 중 「명단에 추가」와 같은 규칙, migration 009 consented_at). */
export const rosterAddSchema = z.object({ add: rosterChildSchema, consent: z.literal(true) })
