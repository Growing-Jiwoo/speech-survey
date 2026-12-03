// lib/roster.ts — 업로드된 명단(그리드)을 고정 4칸 표로 바꾼다. 순수 함수만 둔다.
// **줄을 버리지 않는다**: 못 읽은 칸도 원문째 실어 돌려주고(RosterCells), 그 줄이 쓸 만한지는
// badCells/toChild가 따로 답한다. 화면(RosterEditor)이 교사의 수정본에도 같은 함수를 쓴다.
// 열 역할을 짐작하지 않는다 — 알려진 머리글 이름만 찾고, 못 찾으면 거부한다.
// (값 모양으로 추론하는 방식은 "반 번호 2"를 성별로 오인했다 — 프로토타입에서 확인.
//  자유도를 열면 실패 케이스마다 배포가 필요해진다. 스펙 "고정 4칸" 절.)
import { normBirth, toYymmdd } from './birth'
import { validName } from './validate'

export interface RosterChild {
  childNo: number
  name: string
  gender: '남' | '여'
  birthYmd: string          // YYMMDD — sessions.birth_ymd와 같은 형식
}

/**
 * 한 줄의 네 칸 — **읽든 못 읽든 파일에 있던 값이 그대로 담긴다.**
 * 읽힌 칸은 정규화된 모습(번호 `4` · 성별 `남` · 생년월일 `YYYY-MM-DD`)이고,
 * 못 읽은 칸은 파일 원문("2-1", "43633", "미상")이 남는다. 빈 문자열은 파일에 값이
 * 없었다는 뜻이다 — 화면은 이 둘을 구분해 보여줄 수 있어야 한다.
 *
 * 한 칸이 틀렸다고 그 줄의 **나머지 칸까지 버리지 않는 것**이 이 모양의 이유다. 이전에는
 * 문제 행이 번호·이름만 들고 나와, 이름 하나가 빠진 줄의 성별까지 교사가 다시 채워야 했다.
 * 생년월일은 파일을 다시 열어 보면 되지만 **성별은 기억으로 채우게 된다** — 그렇게 들어간
 * 오기는 임상 기록에 그대로 남는다.
 */
export interface RosterCells {
  childNo: string
  name: string
  gender: string
  birth: string             // YYYY-MM-DD(읽혔을 때) — 화면의 date 입력이 그대로 쓴다
  /** 학년·반 — 파일에 그 열이 있을 때만(`1`·`2`처럼 숫자로 읽히면 숫자, 아니면 원문). 기초학습 담당이 여러 반을 한 파일로 올릴 때
   *  반별로 나누는 데 쓴다(components/apply/BatchRoster). 담임 신청은 읽어도 쓰지 않는다 */
  grade?: string
  classNo?: string
}

export interface ParsedRoster {
  /** **파일에 적힌 순서 그대로.** 통과한 줄과 문제 있는 줄을 나누지 않는다 — 교사가 엑셀을
   *  옆에 띄워 놓고 대조하므로 순서가 어긋나면 어느 줄을 고치는 중인지 잃는다. */
  rows: RosterCells[]
  /** 파일 어딘가에 주민등록번호가 있었다 — 저장은 안 했지만 안내는 띄운다 */
  rrnSeen: boolean
  /** 파일에 아예 없던 열 — "직접 채워 주세요" 안내용 */
  missingCols: string[]
}

/** 화면·오류 문구·**배포 양식**이 함께 쓰는 열 이름. 양식 생성 스크립트가 이 값을 가져가므로
 *  여기를 고치면 `npm run build:roster-template`을 다시 돌려야 한다(테스트가 어긋남을 잡는다). */
export const COL_LABEL = { childNo: '번호', name: '이름', gender: '성별', birthYmd: '생년월일' } as const

/** 알려진 머리글 이름. 나이스 명렬표(반·번호·성명·성별·생년월일·비고)와 배포 양식이 이 이름을 쓴다. */
const HEADERS: Record<keyof typeof COL_LABEL, string[]> = {
  childNo: ['번호', '출석번호', 'no', 'no.'],
  name: ['성명', '이름', '학생명'],
  gender: ['성별'],
  birthYmd: ['생년월일', '생일'],
}
/** 학년·반 열 — 기초학습 담당 신청(여러 반 한 파일, 체크리스트 3.18)이 반별로 나누는 데 쓴다. 나이스 명렬표의 「반」도 여기 걸린다 */
const CLASS_HEADERS = { grade: ['학년'], classNo: ['반', '학급', '학년반'] } as const
const BANNED = ['주민등록번호', '주민번호', '외국인등록번호']
// 대시가 있으면 애매하지 않다 — 그대로 주민번호로 본다.
const RRN_DASHED = /\d{6}\s*[-–]\s*\d{7}/
/**
 * 값 하나에 주민등록번호가 들어 있는지. 대시 없는 13자리 숫자는 그 자체로는 학번
 * (`2026010112345`처럼) 같은 일반 숫자와 모양이 같아 구분이 안 된다 — 앞 6자리가 실제
 * 날짜(YYMMDD)일 때만 주민번호로 본다. 날짜 판정은 새로 만들지 않고 `normBirth`를 그대로
 * 쓴다(YYMMDD 6자리를 이미 검증한다).
 */
function isRrn(v: string): boolean {
  if (RRN_DASHED.test(v)) return true
  const m = v.match(/\d{13}/)
  return m !== null && normBirth(m[0].slice(0, 6)) !== null
}
const HEAD_SCAN_ROWS = 8    // 제목·안내 문구가 이 안에 있다(나이스 1줄·배포 양식 5줄)

/** 머리글 비교용 정규화. "생일(양력)"·"생일."처럼 괄호 부연·마침표가 붙어도 별칭과 매치되게 한다. */
const key = (s: string) => s.trim().toLowerCase().replace(/\s|\(.*?\)|\./g, '')

/** 나이스 내려받기가 성별을 숫자(1=남·2=여)로 주는 경우가 있어 그대로 받는다 — 학교 표기 관례.
 *  「남성」「여성」은 담당자 테스트(2026-10-22)에서 교사가 준 명단 표기라 받는다 — 전에는 성별 칸이 비어 문제 행이 됐다. */
const toGender = (v: string): '남' | '여' | null => {
  if (/^(남|남자|남성|m|male|1)$/i.test(v.trim())) return '남'
  if (/^(여|여자|여성|f|female|2)$/i.test(v.trim())) return '여'
  return null
}
/** 번호 칸에 "2-1"(2반 1번)이나 "1.0"(CSV 숫자 서식)이 흔히 온다. 숫자만 뽑아 붙이면
 *  "2-1"이 21이 되어 **다른 아이의 번호**가 조용히 기록된다 — 임상 기록이므로 애매한
 *  표기는 받지 않고 교사가 고치게 한다(lib/birth.ts의 5/9/2019 거부와 같은 원칙).
 *  받는 것: 1 · 01 · 1번 · 1 번(접미사 앞 공백) · 1명 · 1.0(숫자 서식의 소수점 꼬리) ·
 *  １(한글 IME가 잘 만드는 전각 숫자). 이 정도는 애매함이 없어 문제 행으로 돌려보내면
 *  교사가 안 고쳐도 되는 수정을 억지로 시키는 셈이라 여기서 받는다. */
const toNo = (v: string): number | null => {
  const s = v.trim()
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 0x30))  // 전각 숫자
    .replace(/\s*(번|명)$/, '')
    .replace(/\.0+$/, '')
  if (!/^\d{1,2}$/.test(s)) return null
  const n = Number(s)
  return n >= 1 && n <= 99 ? n : null
}

type Field = keyof typeof COL_LABEL | keyof typeof CLASS_HEADERS
type Cols = Partial<Record<Field, number>>
const ALL_HEADERS: Record<Field, readonly string[]> = { ...HEADERS, ...CLASS_HEADERS }

/** 학년 칸 — `1`·`1학년` → `1`(1~6). 아니면 null(원문을 남긴다) */
const toGrade = (v: string): string | null => {
  const m = /^([1-6])\s*(학년)?$/.exec(v.trim().replace(/\.0+$/, ''))
  return m ? m[1] : null
}
/** 한 칸에 학년과 반이 함께 적힌 표기 — `1-2`·`1학년 2반`·`1학년2반` → [학년, 반]. 「학급」·「학년반」 머리글 열에 흔하다 */
const toGradeClass = (v: string): [string, string] | null => {
  const m = /^([1-6])\s*(?:[-–]|학년)\s*(\d{1,2})\s*반?$/.exec(v.trim())
  return m ? [m[1], String(Number(m[2]))] : null
}
/** 반 칸 — `2`·`02`·`2반` → `2`(0~99, 0은 단일학급). 아니면 null */
const toClassNo = (v: string): string | null => {
  const m = /^(\d{1,2})\s*(반)?$/.exec(v.trim().replace(/\.0+$/, ''))
  return m ? String(Number(m[1])) : null
}

/**
 * 머리글 줄 하나를 **묶음**(아이 한 명을 이루는 번호·이름·성별·생년월일 열)으로 나눈다. 2단·3단 명렬표는 한 줄에
 * 묶음이 여러 번 나란히 있다(1~15번 | 16~30번) — 종전에는 왼쪽 묶음만 찾아 **오른쪽 묶음 아이들이 안내 없이 빠졌다**
 * (2026-10-20, 「N명 준비됨」만 보고 그대로 신청된다).
 * 왼쪽부터 훑으며 역할을 채우다가, 번호·이름이 다 찬 묶음에서 이미 있는 역할이 또 나오면 거기서 새 묶음을 연다.
 * 다 차기 전에 같은 역할이 또 나오면(「출석번호」와 「번호」가 둘 다 있는 표) 왼쪽 열을 쓰고 뒤 열은 무시한다 — 종전 동작.
 * 번호와 이름이 다 있는 묶음만 돌려준다 — 「성명(보호자)」처럼 이름 머리글만 다시 나온 열은 아이를 만들지 않는다.
 */
function headerGroups(cells: string[]): Cols[] {
  const groups: Cols[] = []
  let cur: Cols = {}
  /** 묶음 안에서 각 역할을 차지한 머리글 글자 */
  let curText: Partial<Record<Field, string>> = {}
  cells.forEach((c, i) => {
    const field = (Object.keys(ALL_HEADERS) as Field[]).find(f => ALL_HEADERS[f].includes(c))
    if (!field) return
    if (cur[field] !== undefined) {
      if (cur.childNo === undefined || cur.name === undefined) return
      // 학년·반은 별칭이 여럿(「반」·「학급」)이다 — 한 표에 「반」과 「학급」이 함께 있으면 같은 역할이 두 번 나온다. 같은 머리글이
      // 다시 나올 때만(2단 명렬표의 「반」 | 「반」) 새 묶음으로 보고, 다른 별칭이면 뒤 열을 무시한다 — 묶음이 둘로 갈리면 뒤쪽 성별·생년월일을 잃는다
      if ((field === 'grade' || field === 'classNo') && curText[field] !== c) return
      groups.push(cur)
      cur = {}
      curText = {}
    }
    cur[field] = i
    curText[field] = c
  })
  groups.push(cur)
  return groups.filter(g => g.childNo !== undefined && g.name !== undefined)
}

/** 학년·반 칸 — 열이 있을 때만 싣는다. 반 칸이 「1-2」처럼 학년까지 담고 있으면 학년 칸이 비었거나 못 읽을 때 거기서 학년을 채운다 */
function classCells(rawGrade: string | undefined, rawCls: string | undefined): Pick<RosterCells, 'grade' | 'classNo'> {
  const out: Pick<RosterCells, 'grade' | 'classNo'> = {}
  if (rawGrade !== undefined) out.grade = toGrade(rawGrade) ?? rawGrade
  if (rawCls !== undefined) {
    const pair = toGradeClass(rawCls)
    out.classNo = pair ? pair[1] : toClassNo(rawCls) ?? rawCls
    if (pair && (out.grade === undefined || toGrade(out.grade) === null)) out.grade = pair[0]
  }
  return out
}

export function parseRosterGrid(grid: string[][]): ParsedRoster | { error: string } {
  // 머리글 행 찾기 — 번호·이름이 다 있는 묶음이 하나라도 있는 첫 줄
  let headRow = -1
  let groups: Cols[] = []
  for (let i = 0; i < Math.min(grid.length, HEAD_SCAN_ROWS); i++) {
    groups = headerGroups(grid[i].map(key))
    if (groups.length > 0) { headRow = i; break }
  }
  if (headRow < 0)
    return { error: '번호·이름 머리글을 찾지 못했어요. 나이스 명렬표나 배포된 양식 파일인지 확인해 주세요.' }

  // 금지 열(주민번호) 표시 — 지금은 값을 실제로 막는 효과가 없다: 열 역할은 별칭과 완전
  // 일치로만 정해지므로(HEADERS), 금지 이름을 가진 열이 childNo/name/gender/birthYmd로
  // 동시에 읽히는 일 자체가 없다. 그래도 남겨 두는 이유는 나중에 별칭 매칭이 느슨해질 때를
  // 대비한 방어선이기 때문 — 지금 이 열이 실제로 막는 것은 rrnSeen 안내뿐이다.
  const bannedCols = new Set(
    grid[headRow].map((c, i) => (BANNED.some(b => key(c).includes(key(b))) ? i : -1)).filter(i => i >= 0))

  // 한 묶음에라도 없는 열이면 알린다 — 그 묶음 아이들의 칸은 붉게 남아 어느 줄인지 보인다
  const missingCols = (['gender', 'birthYmd'] as const)
    .filter(f => groups.some(g => g[f] === undefined)).map(f => COL_LABEL[f])

  const rows: RosterCells[] = []
  const lines = grid.slice(headRow + 1)
  const rrnSeen = bannedCols.size > 0 || lines.some(line => line.some(c => isRrn(c)))

  // 묶음마다 위에서 아래로 — 왼쪽 묶음(1~15번)을 다 읽고 오른쪽 묶음(16~30번)으로 간다. 명렬표의 번호 순서이자
  // 교사가 종이를 읽는 순서라 「줄 순서는 올리신 파일 그대로」가 여전히 맞다.
  for (const col of groups) for (const line of lines) {
    // 값 칸의 주민번호는 그 칸만 버린다 — 실제로 새는 것을 막는 유일한 층(위 bannedCols는
    // 열 이름 매칭이라 값 자체는 안 막는다). 이름·생년월일 칸에 주민번호가 섞여 들어와도
    // 이 칸만 빈 값으로 취급한다.
    // **RosterCells의 네 칸은 전부 이 함수를 지나서만 만들어진다** — 원문을 화면에 되돌려
    // 주게 된 뒤에도 주민번호가 셀에 실릴 경로가 생기지 않는 것은 그래서다.
    const pick = (f: Field): string => {
      const i = col[f]
      if (i === undefined || bannedCols.has(i)) return ''
      const v = (line[i] ?? '').trim()
      return isRrn(v) ? '' : v
    }
    const rawNo = pick('childNo'), rawName = pick('name')
    // 성별·생년월일 값이 있는데 번호·이름이 둘 다 빈 줄은 건너뛰지 않는다 — 병합 셀이나
    // 밀린 붙여넣기로 번호·이름만 빠진 실제 아동 행을 조용히 통째로 잃는 사고를 막는다
    // (각주 행처럼 네 칸이 전부 빈 진짜 빈 줄만 건너뛴다).
    // 이 때문에 나이스 "계 5명" 같은 합계 행도 문제 행으로 걸러진다 — 의도한 트레이드오프다.
    // 실물 나이스 파일이 없어 그 행 모양을 짐작해 특별 취급하면 스펙 "고정 4칸" 절이 금지한
    // 값-모양 추론이 된다. 교사가 지우면 되는 눈에 보이는 군더더기 행이, 조용히 사라지는
    // 아이보다 훨씬 싸다 — 실물을 구하기 전까지 이대로 둔다.
    const rawGender = pick('gender'), rawBirth = pick('birthYmd')
    if (!rawNo && !rawName && !rawGender && !rawBirth) continue

    // 읽히면 정규화된 값을, 못 읽으면 파일 원문을 그대로 넣는다. 원문을 남기는 쪽이
    // 중요하다 — 빈칸으로 지워 버리면 교사는 "파일에 없던 값"과 "우리가 못 읽은 값"을
    // 구분할 수 없고, 화면 안내는 어느 쪽이든 "직접 채워 주세요"라고 말한다.
    rows.push({
      childNo: toNo(rawNo)?.toString() ?? rawNo,
      name: rawName.replace(/\s+/g, ' '),
      gender: toGender(rawGender) ?? rawGender,
      birth: normBirth(rawBirth) ?? rawBirth,
      ...classCells(col.grade !== undefined ? pick('grade') : undefined, col.classNo !== undefined ? pick('classNo') : undefined),
    })
  }
  return { rows, rrnSeen, missingCols }
}

/** 표기 흔들림을 걷어낸 이름 — 앞뒤 공백과 연속 공백만 정리한다(서버 `cleaned`와 같은 규칙). */
const trimName = (s: string) => s.trim().replace(/\s+/g, ' ')

/**
 * 아직 쓸 수 없는 칸의 이름들. 빈 배열이면 그 줄은 완성된 것이다.
 * 파일에서 온 줄과 교사가 손으로 고친 줄이 **같은 함수**를 지나야 합격선이 갈리지 않는다 —
 * 화면(RosterEditor)이 매 입력마다 이 함수를 부른다.
 */
export function badCells(c: RosterCells): string[] {
  const bad: string[] = []
  if (toNo(c.childNo) === null) bad.push(COL_LABEL.childNo)
  if (!validName(trimName(c.name))) bad.push(COL_LABEL.name)
  if (c.gender !== '남' && c.gender !== '여') bad.push(COL_LABEL.gender)
  if (normBirth(c.birth) === null) bad.push(COL_LABEL.birthYmd)
  return bad
}

/** 네 칸이 모두 성한 줄만 아동 한 명으로. **서버에 나가는 값은 이 함수가 만든 것뿐이다.** */
export function toChild(c: RosterCells): RosterChild | null {
  if (badCells(c).length > 0) return null
  return {
    childNo: toNo(c.childNo)!,
    name: trimName(c.name),
    gender: c.gender as '남' | '여',
    birthYmd: toYymmdd(normBirth(c.birth)!),
  }
}

/**
 * 학급 안에서 두 번 이상 나오는 번호. 파서는 중복을 막지 않지만(`applySchema`가 서버에서
 * 400으로 거른다) 그 400은 **어느 줄이 겹쳤는지 말해 주지 않는다** — 화면이 미리 짚어 준다.
 * `1`과 `01`은 같은 번호다: 정규화된 값으로 센다.
 */
export function dupChildNos(rows: RosterCells[]): Set<number> {
  const seen = new Set<number>(), dup = new Set<number>()
  for (const r of rows) {
    const n = toNo(r.childNo)
    if (n === null) continue
    if (seen.has(n)) dup.add(n)
    else seen.add(n)
  }
  return dup
}

/**
 * CSV 파일 바이트 → 텍스트. 한국어 엑셀이 「CSV(쉼표로 분리)」로 저장하면 **CP949(EUC-KR)**다 —
 * `file.text()`(UTF-8 고정)로 읽으면 한글 머리글이 �로 깨져 "엑셀 파일로 저장해서 올려 주세요"가
 * 뜬다(CSV를 올린 선생님에게 엉뚱한 안내). UTF-8로 엄격하게 먼저 읽고, 깨진 바이트가 있으면
 * EUC-KR로 다시 읽는다(브라우저의 euc-kr은 CP949 확장 한글까지 읽는다). UTF-8 BOM은 디코더가 뗀다.
 */
export function decodeCsv(bytes: ArrayBuffer | Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('euc-kr').decode(bytes) }
}

/** CSV·붙여넣기 텍스트 → 그리드. 엑셀 복사는 탭, CSV는 콤마 — 탭이 있으면 탭이 우선. */
export function cutText(text: string): string[][] {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim() !== '')
  if (lines.some(l => l.includes('\t'))) return lines.map(l => l.split('\t').map(c => c.trim()))
  return lines.map(l => l.split(',').map(c => c.trim()))
}
