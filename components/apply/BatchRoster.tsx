// components/apply/BatchRoster.tsx — 기초학습 담당 선생님의 여러 반 명단(체크리스트 3.17·3.18 — 담당자 요청 2026-11-29).
// 학급 코드 1개 = 학교·학년·반 1개를 유지한다(담당자 확인 2026-11-29 「첫 번째 방법」). 그래서 명단을 **반별로 나눠** 반마다 코드를 만든다:
//  · 학년·반 열이 있는 명단은 그 열로 반별로 나눈다 — 학년과 반이 섞인 한 파일이어도 된다
//  · 그 열이 없는 파일은 파일 하나를 반 하나로 보고 학년·반을 고르게 한다 — 반별 파일 여러 개를 한꺼번에 올려도 된다
//  · 파일 없이 [반 추가]로 직접 칠 수도 있다
// 반마다 학생 수를 미리 보이고, 반마다 명단 표(RosterEditor, 업로드 상자 없이)로 고친다. 파일은 이 화면에서만 읽는다(서버로 보내지 않는다).
// 아이가 실제로 다니는 반과 출석번호로 받는다 — 일부 아이만 검사하면 그 아이들만 올리면 된다(번호는 실제 출석번호).
'use client'
import { useRef, useState } from 'react'
import { Select } from '@/components/Select'
import { APPLY_GRADE_OPTIONS, CLASS_OPTIONS, gradeClassLabel } from '@/lib/format'
import { cutText, decodeCsv, parseRosterGrid, type RosterCells, type RosterChild } from '@/lib/roster'
import { readXlsx } from '@/lib/xlsx'
import { confirmOf, RosterEditor } from './RosterEditor'

/** 신청서로 보낼 반 하나 */
export interface ClassRoster { grade: number; classNo: number; roster: RosterChild[] }

interface Group {
  id: number
  /** 빈 문자열 = 아직 고르지 않음 */
  grade: string; classNo: string
  /** 어디서 왔는지 — 파일 이름(직접 추가한 반은 빈 문자열) */
  source: string
  /** 처음 줄(편집기에 한 번 넘긴다) */
  initial: RosterCells[]
  /** 편집기가 알린 확정 명단(문제가 있으면 null) */
  roster: RosterChild[] | null
}

const FILE_ERR = '엑셀 파일(.xlsx)로 저장해서 올려 주세요.'
let seq = 0

/** 반 묶음이 다 맞을 때만 반 목록 — 반을 다 고르고, 같은 반이 두 번 없고, 반마다 명단이 확정됐을 때 */
function confirmGroups(groups: Group[]): ClassRoster[] | null {
  if (groups.length === 0) return null
  const keys = new Set<string>()
  const out: ClassRoster[] = []
  for (const g of groups) {
    if (g.grade === '' || g.classNo === '' || !g.roster) return null
    const key = `${g.grade}-${g.classNo}`
    if (keys.has(key)) return null
    keys.add(key)
    out.push({ grade: Number(g.grade), classNo: Number(g.classNo), roster: g.roster })
  }
  return out
}

/** 파일에서 읽은 학년·반이 선택지에 있을 때만 미리 고른다(3학년 이상도 신청 학년이면 받는다) */
const inOptions = (v: string | undefined, opts: { value: string }[]) => (v !== undefined && opts.some(o => o.value === v) ? v : '')

export function BatchRoster({ onChange }: { onChange: (classes: ClassRoster[] | null) => void }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [errs, setErrs] = useState<string[]>([])
  const [rrnSeen, setRrnSeen] = useState(false)
  const [drag, setDrag] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  /** 반 묶음을 바꾸는 모든 길이 지난다 — 부모 알림을 한 곳에서(RosterEditor `commit`과 같은 이유) */
  function commit(next: Group[]) {
    setGroups(next)
    onChange(confirmGroups(next))
  }

  async function load(files: File[]) {
    const nextErrs: string[] = []
    const added: Group[] = []
    let rrn = false
    for (const file of files) {
      const name = file.name.toLowerCase()
      try {
        const grid = name.endsWith('.xlsx') ? await readXlsx(await file.arrayBuffer())
          : name.endsWith('.csv') ? cutText(decodeCsv(await file.arrayBuffer())) : null
        if (!grid) { nextErrs.push(`「${file.name}」: ${FILE_ERR}`); continue }
        const parsed = parseRosterGrid(grid)
        if ('error' in parsed) { nextErrs.push(`「${file.name}」: ${parsed.error}`); continue }
        if (parsed.rows.length === 0) { nextErrs.push(`「${file.name}」에 학생이 없어요.`); continue }
        rrn ||= parsed.rrnSeen
        // 학년·반이 둘 다 읽힌 줄은 반별로, 아닌 줄은 이 파일 몫 한 묶음으로(학년·반을 고르게 한다)
        const byClass = new Map<string, RosterCells[]>()
        const rest: RosterCells[] = []
        for (const r of parsed.rows) {
          const g = inOptions(r.grade, APPLY_GRADE_OPTIONS), c = inOptions(r.classNo, CLASS_OPTIONS)
          if (g && c) byClass.set(`${g}-${c}`, [...(byClass.get(`${g}-${c}`) ?? []), r])
          else rest.push(r)
        }
        for (const [key, rows] of byClass) {
          const [g, c] = key.split('-')
          added.push({ id: seq++, grade: g, classNo: c, source: file.name, initial: rows, roster: confirmOf(rows) })
        }
        if (rest.length > 0)
          added.push({ id: seq++, grade: '', classNo: '', source: file.name, initial: rest, roster: confirmOf(rest) })
      } catch {
        nextErrs.push(`「${file.name}」: ${FILE_ERR}`)
      }
    }
    setErrs(nextErrs)
    if (rrn) setRrnSeen(true)
    if (added.length > 0) commit([...groups, ...added])
  }

  const patch = (id: number, part: Partial<Group>) => commit(groups.map(g => (g.id === id ? { ...g, ...part } : g)))
  const dupKeys = (() => {
    const seen = new Map<string, number>()
    for (const g of groups) if (g.grade && g.classNo) seen.set(`${g.grade}-${g.classNo}`, (seen.get(`${g.grade}-${g.classNo}`) ?? 0) + 1)
    return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k))
  })()

  return (
    <div>
      <div
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); void load([...e.dataTransfer.files]) }}
        className={`rounded-xl border-[1.5px] border-dashed p-5 text-center transition ${drag ? 'border-blue bg-blue/5' : 'border-line bg-well'}`}>
        <p className="text-[13px] font-bold text-ink-soft">명단 파일을 올려 주세요</p>
        <p className="mt-1 text-[12px] leading-relaxed text-ink-mute">
          학년·반 열이 있으면 반별로 나눠 드려요. 반마다 파일을 따로 올리셔도 돼요.<br />
          파일은 이 화면에서만 읽고 서버로 보내지 않아요.
        </p>
        <a href="/roster-template.xlsx" download="읽기검사-학급명단-양식.xlsx"
          className="mt-2 inline-block text-[12px] font-bold text-blue underline underline-offset-2">
          명단 양식 내려받기 (.xlsx)
        </a>
        <input ref={fileRef} type="file" accept=".xlsx,.csv" multiple className="hidden"
          onChange={e => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void load(l) }} />
        <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost mx-auto mt-3 h-9 px-4 text-[13px]">
          파일 선택
        </button>
      </div>

      {errs.length > 0 && <p role="alert" className="mt-3 whitespace-pre-line text-sm text-rec-deep">{errs.join('\n')}</p>}
      {rrnSeen && (
        <p className="mt-3 rounded-lg border border-mint/40 bg-mint/5 px-3 py-2 text-[12.5px] text-mint">주민등록번호는 저장하지 않았어요.</p>
      )}

      {groups.length > 0 && (
        <p aria-live="polite" className="mt-4 text-[13px] font-bold text-ink-soft">
          {groups.length}개 반 · {groups.reduce((n, g) => n + (g.roster ?? g.initial).length, 0)}명
        </p>
      )}
      <ul className="mt-2 flex flex-col gap-3">
        {groups.map(g => {
          const dup = g.grade && g.classNo && dupKeys.has(`${g.grade}-${g.classNo}`)
          return (
            <li key={g.id} className="rounded-xl border-[1.5px] border-line p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-28">
                  <Select ariaLabel="학년" placeholder="학년" value={g.grade} options={APPLY_GRADE_OPTIONS}
                    ariaInvalid={g.grade === ''} onChange={v => patch(g.id, { grade: v })} />
                </div>
                <div className="w-28">
                  <Select ariaLabel="반" placeholder="반" value={g.classNo} options={CLASS_OPTIONS}
                    ariaInvalid={g.classNo === ''} onChange={v => patch(g.id, { classNo: v })} />
                </div>
                <span className="text-[12.5px] text-ink-mute">{g.source || '직접 입력'}</span>
                <button type="button" onClick={() => commit(groups.filter(x => x.id !== g.id))}
                  className="ml-auto rounded-lg border-[1.5px] border-line bg-white px-2.5 py-1 text-xs font-bold text-ink-mute transition hover:border-rec hover:text-rec-deep">
                  이 반 빼기
                </button>
              </div>
              {(g.grade === '' || g.classNo === '') && (
                <p className="mt-2 text-[12.5px] text-rec-deep">이 명단의 학년과 반을 골라 주세요.</p>
              )}
              {dup && (
                <p className="mt-2 text-[12.5px] text-rec-deep">{gradeClassLabel(Number(g.grade), Number(g.classNo))}이 두 번 있어요. 한 반으로 합쳐 주세요.</p>
              )}
              <div className="mt-3">
                <RosterEditor bare initial={g.initial} onChange={r => patch(g.id, { roster: r })} />
              </div>
            </li>
          )
        })}
      </ul>
      <button type="button" onClick={() => commit([...groups, { id: seq++, grade: '', classNo: '', source: '', initial: [], roster: null }])}
        className="btn-ghost mt-3 h-9 px-4 text-[13px]">
        반 추가
      </button>
    </div>
  )
}
