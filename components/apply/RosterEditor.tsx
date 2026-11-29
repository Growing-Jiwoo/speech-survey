// components/apply/RosterEditor.tsx — 명단 업로드 → 고정 4칸 표 → 수정.
// 파일은 여기(브라우저)서 파싱한다 — 서버로 보내지 않는다(명렬표에 주민등록번호가
// 들어 있어도 서버에 도달하지 않게).
// 열 역할 지정 UI가 없다: lib/roster가 알려진 머리글 이름으로만 찾고, 못 찾으면 양식을 안내한다.
// (값 모양으로 추론하면 "반 번호 2"를 성별로 오인한다 — 프로토타입에서 확인.)
'use client'
import { useEffect, useRef, useState } from 'react'
import { normBirth } from '@/lib/birth'
import {
  badCells, cutText, decodeCsv, dupChildNos, parseRosterGrid, toChild,
  type RosterCells, type RosterChild,
} from '@/lib/roster'
import { readXlsx } from '@/lib/xlsx'
import { Select, type SelectOption } from '@/components/Select'

/** 읽을 수 없는 파일 전부에 같은 문구를 쓴다 — 확장자가 틀린 경우와 내용이 깨진 경우를
 *  나눠 안내해도 교사가 할 일은 하나뿐이다(엑셀로 다시 저장). Numbers·한셀 같은 앱별
 *  판별은 넣지 않는다(사용자 확정 2026-08-18: 교사 현장은 윈도우). */
const FILE_ERR = '엑셀 파일(.xlsx)로 저장해서 올려 주세요.'

/** 빈 값을 고를 수 있어야 한다 — 파일에서 성별이 안 읽힌 줄을 교사가 일단 비워 두고
 *  나머지를 채우는 흐름을 막지 않기 위함(빈 줄은 「확인 필요」로 이미 붉게 표시된다). */
const GENDER_OPTIONS: SelectOption[] = [
  { value: '', label: '—' },
  { value: '남', label: '남' },
  { value: '여', label: '여' },
]

// 칸마다 min-w-*를 함께 준다 — w-full(셀 폭 100%)은 표 셀의 최소 폭 계산에 0으로 잡혀, 좁은 화면(375px)에서
// 번호·이름 칸이 26px로 눌려 값이 안 보였다. 최소 폭이 있으면 표가 넓어지고 바깥 overflow-x-auto가 가로로 넘긴다.
const cellCls = 'h-10 w-full rounded-lg border-[1.5px] bg-well px-2.5 text-[14px] outline-none transition focus:bg-white'
const okCls = 'border-line focus:border-blue'
const badCls = 'border-rec bg-rec/5 focus:border-rec'

/** 표 한 줄 = 파일에서 읽은 네 칸(`RosterCells`) + React 키. **문자열로 들고 있는다** —
 *  편집 중간값("2019-05-0", "1"만 친 상태)도 그대로 보여야 하고, 숫자·날짜로 미리 바꾸면
 *  교사가 무엇을 쳤는지 화면에서 사라진다. 칸 검증은 파일에서 온 줄과 똑같이
 *  `badCells`(lib/roster)가 한다 — 화면에만 있는 합격선을 만들지 않는다. */
type Row = RosterCells & { id: number }

let seq = 0
const newRow = (c?: RosterCells): Row =>
  ({ id: seq++, childNo: '', name: '', gender: '', birth: '', ...c })

/** 전부 깨끗할 때만 확정 명단. 한 줄이라도 문제가 있거나, 번호가 겹치거나, 표가 비면 null —
 *  부모의 제출 버튼이 이 값 하나로 잠긴다(명단의 유효성은 이 컴포넌트가 전부 소유한다).
 *  기초학습 담당의 반 묶음(BatchRoster)도 처음 나눈 명단을 이것으로 확정한다 — 화면에만 있는 합격선을 만들지 않게. */
export function confirmOf(rows: RosterCells[]): RosterChild[] | null {
  if (rows.length === 0 || dupChildNos(rows).size > 0) return null
  const out: RosterChild[] = []
  for (const r of rows) {
    const child = toChild(r)
    if (child === null) return null
    out.push(child)
  }
  return out
}

export function RosterEditor({ onChange, initial, bare = false }: {
  /** 오류 없는 확정 명단(제출 가능 상태)일 때만 배열, 아니면 null */
  onChange: (roster: RosterChild[] | null) => void
  /** 처음 보일 줄 — 기초학습 담당의 반 묶음이 파일을 반별로 나눠 넘긴다(BatchRoster). 처음 확정 여부는 부모가 `confirmOf`로 안다 */
  initial?: RosterCells[]
  /** 파일 올리기 상자를 숨긴다 — 반 묶음에서는 파일을 위(BatchRoster)에서 한꺼번에 올린다 */
  bare?: boolean
}) {
  const [rows, setRows] = useState<Row[]>(() => (initial ?? []).map(c => newRow(c)))
  /** 표가 파일에서 왔는지(손으로 줄을 추가해 만든 표가 아닌지) — 실패 문구가 남은 표를 무엇이라 부를지 가른다 */
  const [fromFile, setFromFile] = useState(!!initial?.length)
  const [notice, setNotice] = useState<{ rrnSeen: boolean; missingCols: string[] }>(
    { rrnSeen: false, missingCols: [] })
  const [err, setErr] = useState('')
  const [drag, setDrag] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  /**
   * 표에 줄이 있는 동안 탭 닫기·새로고침을 브라우저 기본 경고에 맡긴다.
   *
   * 이 저장소에서 가장 긴 입력 세션인데 유일하게 보호가 없었다 — 검사 진행 화면(녹음 중·
   * 업로드 중)과 관리자 결과지(미저장 채점)는 이미 같은 장치를 갖고 있다. 명단 30줄을
   * 올리고 붉은 칸을 손보는 작업이 탭 닫기 한 번에 통째로 사라졌다(리뷰 G-05).
   *
   * 학교·담임·이메일 4칸은 일부러 조건에 넣지 않는다 — 다시 채우는 데 몇 초라 경고할 값이
   * 아니고, 사소한 상태에도 뜨는 경고는 사용자가 무조건 무시하게 만들어 정작 중요할 때
   * 안 읽힌다. 지켜야 할 것은 표다.
   *
   * 접수가 끝나면(`done`) 부모가 이 폼을 통째로 다른 화면으로 갈아치우므로 이 컴포넌트가
   * 언마운트되며 리스너도 함께 사라진다 — 완료 화면에서 경고가 뜨는 일은 없다.
   */
  useEffect(() => {
    if (rows.length === 0) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [rows.length])

  /**
   * 표를 바꾸는 **모든** 경로가 이 함수를 지난다 — 그래서 부모 통보를 여기서 한 번 하면 된다.
   * useEffect로 보고하지 않는 이유: onChange는 부모가 매 렌더 새로 만드는 함수일 수 있어
   * 의존성에 넣으면 setState→렌더→effect→setState 루프가 되고, 빼면 lint가 막거나 stale
   * 클로저가 남는다. 직렬화 키로 우회할 수도 있지만 그건 "언제 다시 알릴지"를 손으로
   * 관리하는 일이다. 변경 지점이 한 곳뿐인 상태에서는 그 장치가 전부 불필요하다.
   */
  function commit(next: Row[]) {
    setRows(next)
    if (next.length === 0) setFromFile(false)
    onChange(confirmOf(next))
  }

  const patch = (id: number, part: Partial<Row>) =>
    commit(rows.map(r => (r.id === id ? { ...r, ...part } : r)))

  async function load(file: File) {
    // 안내 배너는 **시도할 때마다** 지운다 — 앞 파일의 "주민등록번호는 저장하지 않았어요."가
    // 실패한 다음 업로드 위에 그대로 남으면 올리지도 못한 파일을 두고 한 말이 된다.
    setErr(''); setNotice({ rrnSeen: false, missingCols: [] })
    // 실패하면 표는 그대로 둔다. 다만 남은 표를 방금 고른 파일의 것으로 읽지 않게 그 사실을 함께 말한다(2026-10-12 점검).
    const fail = (msg: string) => setErr(rows.length === 0 ? msg
      : `${msg}\n${fromFile ? '아래 표는 앞에 올린 파일 그대로예요.' : '아래 표는 그대로 두었어요.'}`)
    const name = file.name.toLowerCase()
    try {
      const grid = name.endsWith('.xlsx') ? await readXlsx(await file.arrayBuffer())
        : name.endsWith('.csv') ? cutText(decodeCsv(await file.arrayBuffer()))
          : null
      if (!grid) { fail(FILE_ERR); return }
      const parsed = parseRosterGrid(grid)
      if ('error' in parsed) { fail(parsed.error); return }
      // 머리글만 있는 파일(배포 양식을 채우지 않고 올린 경우 등) — 종전에는 아무 말 없이 빈 표로 갈아 끼워 앞에
      // 올린 명단까지 사라졌다(2026-10-12 점검). 알리고 표는 그대로 둔다.
      if (parsed.rows.length === 0) { fail(`「${file.name}」에 학생이 없어요. 양식에 번호·이름을 채운 뒤 다시 올려 주세요.`); return }
      setNotice({ rrnSeen: parsed.rrnSeen, missingCols: parsed.missingCols })
      // 파일에 적힌 순서 그대로, 못 읽은 칸도 원문째 싣는다(lib/roster의 RosterCells 주석).
      // 교사는 엑셀을 옆에 띄워 놓고 대조하므로 줄 순서를 바꾸지 않는다.
      setFromFile(true)
      commit(parsed.rows.map(c => newRow(c)))
    } catch {
      fail(FILE_ERR)
    }
  }

  // 줄별 문제 목록을 한 번만 계산해 표·집계가 같은 값을 본다.
  // 번호 중복은 칸 자체는 멀쩡해 badCells가 잡지 못한다 — 여기서 '번호'로 얹는다.
  const dup = dupChildNos(rows)
  const rowBad = rows.map(r => {
    const bad = badCells(r)
    const n = Number(r.childNo)
    if (dup.has(n) && !bad.includes('번호')) bad.push('번호')
    return bad
  })
  const ready = rowBad.filter(b => b.length === 0).length
  const broken = rows.length - ready

  return (
    <div>
      {/* 업로드 상자 — 클릭·드래그 둘 다 받는다(교사 PC는 파일 탐색기에서 끌어오는 쪽이 빠르다) */}
      {!bare && <div
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => {
          e.preventDefault(); setDrag(false)
          const f = e.dataTransfer.files[0]
          if (f) void load(f)
        }}
        className={`rounded-xl border-[1.5px] border-dashed p-5 text-center transition ${
          drag ? 'border-blue bg-blue/5' : 'border-line bg-well'}`}>
        <p className="text-[13px] font-bold text-ink-soft">명단 파일을 올려 주세요</p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-mute">
          나이스 명렬표를 그대로 올리셔도 되고, 아래 양식을 받아 채우셔도 돼요.<br />
          파일은 이 화면에서만 읽고 서버로 보내지 않아요.
        </p>
        {/* 아이패드 Numbers로 양식을 채우면 .numbers로 저장되고, 파일 고르기 창이 그 파일을 흐리게 막아 오류 문구도 뜨지 않는다 —
            안내는 고르기 전에 둔다. 위 FILE_ERR의 「앱별 판별은 넣지 않는다」(2026-08-18, 교사 현장은 윈도우)는 그대로이고,
            안내 영상이 QR로 휴대폰·태블릿 신청을 권하게 되어 이 한 줄만 더했다(사용자 확정 2026-10-21 — 태블릿 점검, 담당자 회신 아님) */}
        <p className="mt-1 text-[12px] leading-relaxed text-ink-mute">
          아이패드 Numbers로 채웠다면 <b className="font-bold text-ink-soft">내보내기 → Excel</b>로 저장해 올려 주세요.
        </p>
        {/* 양식을 화면에서 받을 수 있게 둔다 — 종전에는 "배포된 양식(.xlsx)"을 안내하면서
            그 파일을 받을 길이 없었다(저장소에도 실물이 없었다). 따로 전달한 파일을 교사가
            잃으면 신청 자체가 막힌다(사용자 지적 2026-08-21).
            파일은 `scripts/build-roster-template.ts`가 만든 생성물이고 머리글을 파서와
            공유한다 — 어긋남은 tests/roster.test.ts가 이 파일을 실제 파서에 물려 잡는다.
            download 속성으로 내려받는 이름만 한글로 준다(정적 파일명은 ASCII로 둔다). */}
        <a href="/roster-template.xlsx" download="읽기검사-학급명단-양식.xlsx"
          className="mt-2 inline-block text-[12px] font-bold text-blue underline underline-offset-2">
          명단 양식 내려받기 (.xlsx)
        </a>
        <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
        <button type="button" onClick={() => fileRef.current?.click()}
          className="btn-ghost mx-auto mt-3 h-9 px-4 text-[13px]">
          파일 선택
        </button>
      </div>}

      {err && <p role="alert" className="mt-3 whitespace-pre-line text-sm text-rec-deep">{err}</p>}

      {notice.rrnSeen && (
        <p className="mt-3 rounded-lg border border-mint/40 bg-mint/5 px-3 py-2 text-[12.5px] text-mint">
          주민등록번호는 저장하지 않았어요.
        </p>
      )}
      {notice.missingCols.length > 0 && (
        <p className="mt-2 rounded-lg border border-amber/40 bg-amber/5 px-3 py-2 text-[12.5px] text-amber">
          {notice.missingCols.join('·')}이 파일에 없어 직접 채워 주세요.
        </p>
      )}

      {rows.length > 0 && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {/* 칸을 고칠 때마다 숫자가 바뀐다 — 화면을 못 보는 사용자도 진척을 들을 수 있어야 한다 */}
            <p aria-live="polite" className="text-[13px] font-bold text-ink-soft">
              {ready}명 준비됨
              {broken > 0 && <span className="text-rec-deep"> · {broken}줄 확인 필요</span>}
            </p>
            <button type="button" onClick={() => { setNotice({ rrnSeen: false, missingCols: [] }); setErr(''); commit([]) }}
              className="btn-ghost ml-auto h-8 px-3 text-xs">
              전부 비우기
            </button>
          </div>

          {/* relative — 머리글의 sr-only(position:absolute)가 이 상자를 기준으로 잡히게 한다. 없으면 기준이 문서가
              되어 표 오른쪽 끝의 그 칸이 이 상자의 가로 스크롤 밖으로 새고, 375px에서 **페이지 전체**가 98px 옆으로
              밀렸다(2026-10-12 점검). */}
          <div className="relative mt-2 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-mute">
                  {['번호', '이름', '성별', '생년월일'].map(h => (
                    <th key={h} scope="col" className="whitespace-nowrap px-1 py-1.5 font-medium">{h}</th>
                  ))}
                  {/* 삭제 버튼 열 — 화면에는 빈 칸이지만 스크린리더에는 이름이 있어야 한다 */}
                  <th scope="col" className="px-1 py-1.5 font-medium"><span className="sr-only">작업</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const has = (f: string) => rowBad[i].includes(f)
                  // 생년월일 칸은 값이 정규화될 때만 type="date"다. type="date"는 형식이 어긋난
                  // 값을 아예 표시하지 못하므로(브라우저가 빈칸으로 만든다), 파일에서 온 잘못된
                  // 값을 date로 넣으면 조용히 사라져 교사가 무엇이 틀렸는지 볼 수 없다.
                  // 그래서 못 읽는 동안은 text로 보여주고, 읽히는 순간 date로 되돌린다.
                  const iso = normBirth(r.birth)
                  return (
                    <tr key={r.id} className="border-t border-line/60">
                      <td className="px-1 py-1">
                        <input value={r.childNo} maxLength={2} inputMode="numeric" aria-label={`${i + 1}번째 줄 번호`}
                          aria-invalid={has('번호')}
                          onChange={e => patch(r.id, { childNo: e.target.value.replace(/\D/g, '') })}
                          className={`${cellCls} w-14 min-w-14 ${has('번호') ? badCls : okCls}`} />
                      </td>
                      <td className="px-1 py-1">
                        <input value={r.name} maxLength={30} aria-label={`${i + 1}번째 줄 이름`}
                          aria-invalid={has('이름')}
                          onChange={e => patch(r.id, { name: e.target.value })}
                          className={`${cellCls} w-28 min-w-28 ${has('이름') ? badCls : okCls}`} />
                      </td>
                      <td className="px-1 py-1">
                        {/* 성별은 드롭다운 — 잘못된 값을 타이핑할 길 자체를 없앤다. 네이티브
                            select가 아니라 앱의 Select를 쓰는 이유는 이 화면의 학교·학년·반이
                            이미 그것이고, 한 폼에서 같은 역할의 칸이 OS 기본 모양과 앱 모양으로
                            갈리면 그 칸만 남의 것처럼 보이기 때문이다(사용자 지적 2026-08-22). */}
                        <Select size="grid" className="w-20" placeholder="—"
                          ariaLabel={`${i + 1}번째 줄 성별`} ariaInvalid={has('성별')}
                          value={r.gender} options={GENDER_OPTIONS}
                          onChange={v => patch(r.id, { gender: v })} />
                      </td>
                      <td className="px-1 py-1">
                        <input type={iso ? 'date' : 'text'} value={iso ?? r.birth}
                          aria-label={`${i + 1}번째 줄 생년월일`} aria-invalid={has('생년월일')}
                          placeholder="2019-05-09"
                          onChange={e => {
                            // 읽히는 즉시 YYYY-MM-DD로 바꿔 담는다 — date로 전환된 칸이
                            // "19-5-9" 같은 원문을 들고 있으면 빈칸으로 보인다.
                            const v = e.target.value
                            patch(r.id, { birth: normBirth(v) ?? v })
                          }}
                          // appearance-none — 아이패드 Safari는 기본 모양의 날짜 칸을 지정한 폭보다 넓게 그려 옆 [삭제] 버튼 밑으로
                          // 파고들었다(iPad 시뮬레이터, 2026-10-21 태블릿 점검). 기본 모양을 끄면 폭을 따르고, 누르면 날짜 고르기는 그대로 뜬다
                          className={`${cellCls} w-36 min-w-36 appearance-none text-left ${has('생년월일') ? badCls : okCls}`} />
                      </td>
                      <td className="px-1 py-1 text-right">
                        <button type="button" aria-label={`${i + 1}번째 줄 삭제`}
                          onClick={() => commit(rows.filter(x => x.id !== r.id))}
                          className="rounded-lg border-[1.5px] border-line bg-white px-2.5 py-1 text-xs font-bold text-ink-mute transition hover:border-rec hover:text-rec-deep">
                          삭제
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {broken > 0 && (
            <p className="mt-2 text-[12.5px] leading-relaxed text-rec-deep">
              붉게 표시된 칸을 채워 주세요.<br />줄 순서는 올리신 파일 그대로예요.
            </p>
          )}
          {dup.size > 0 && (
            <p className="mt-1 text-[12.5px] leading-relaxed text-rec-deep">
              {[...dup].sort((a, b) => a - b).join('·')}번이 두 번 있어요.<br />한 학급에 같은 번호를 둘 수는 없어요.
            </p>
          )}
        </>
      )}

      <button type="button" onClick={() => commit([...rows, newRow()])}
        className="btn-ghost mt-3 h-9 px-4 text-[13px]">
        줄 추가
      </button>
    </div>
  )
}
