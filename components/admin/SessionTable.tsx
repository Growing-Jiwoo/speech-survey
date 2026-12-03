// components/admin/SessionTable.tsx — 관리자 세션 목록 표(가상화 렌더).
'use client'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  createColumnHelper, tableFeatures, useTable,
  type CellData, type RowData, type TableFeatures,
} from '@tanstack/react-table'
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import type { SessionListRow } from '@/lib/db'
import {
  awaitsScanScoring, checklistSummary, filtersToQuery, retestOrdinals, type Filters, type Sort, type SortKey, type Totals,
} from '@/lib/adminStats'
import { gradeClassLabel, termLabel, termOf } from '@/lib/format'
import { SECTION_LABEL, SOLO_AREAS, areaLabel } from '@/lib/items'
import { Badge } from '@/components/Badge'
import { Tip } from '@/components/Tip'
import { VerdictBadge } from '@/components/VerdictBadge'
import { STATUS_LEGEND, StatusBadge } from './StatusBadge'
import { BadgeLegend } from '@/components/admin/BadgeLegend'
import { FilterToolbar } from '@/components/admin/FilterToolbar'

// 컬럼별 정렬 키·셀 클래스를 meta로 실어 헤더/셀 렌더에서 사용한다.
declare module '@tanstack/react-table' {
  // 선언 병합은 원본과 타입 파라미터(이름·제약·기본값)까지 동일해야 한다(TS2428) — 이 확장에서는 미사용.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<in out TFeatures extends TableFeatures, in out TData extends RowData, TValue extends CellData = CellData> {
    sortKey?: SortKey
    thClassName?: string
    tdClassName?: string
  }
}

const ROW_HEIGHT = 56  // 진행률 트랙 2개 기준 예상 행 높이(measureElement로 실측 보정)

// 배지 설명 — 행의 말풍선(Tip)과 아래 범례가 같은 문장을 읽는다. 한쪽만 고쳐 두 곳 말이 갈리지 않게 여기 한 벌만 둔다.
// 상태 배지 셋은 결과지 머리와 같이 쓰므로 StatusBadge에 있다. 판정 규칙 문장은 lib/scoring finalVerdict(담당자 확정 2026-10-19)와 같은 뜻이다
const HELP = {
  unscored: '제출됐지만 세 과제 채점이 아직 다 끝나지 않았어요.',
  verdict: '세 과제를 다 채점한 최종결과예요. 결과보고서 PDF와 같아요.',
  verdictRule: '위험이 하나라도 있거나 주의가 둘 이상이면 위험, 주의가 하나면 주의예요.',
  provisional: '「임시」가 붙으면 확정 전 기준으로 낸 판정이에요.',
  scanWait: '쓰기를 종이 기록지에 한 검사예요. 선생님이 아직 스캔본을 올리지 않았어요.',
  scanUploaded: '스캔본이 올라왔거나 스캔본 없이 채점을 시작한 검사예요. 결과지에서 쓰기를 채점할 차례예요.',
  checklist: '검사자가 체크리스트에서 고른 발달 영역 수예요. 마우스를 올리면(태블릿은 누르면) 어떤 영역인지 보여요.',
}

// v9: 사용할 기능을 명시해 그 코드만 번들에 담는다(코어 행 모델은 자동 포함).
// 이 표는 정렬·필터를 URL 동기화 로직(lib/adminStats)이 담당하므로 테이블 기능을 켜지 않는다.
// 참조가 흔들리면 타입·메모가 같이 흔들리므로 반드시 모듈 상수로 둔다.
const features = tableFeatures({})

/** 관리자 세션 목록 — 필터/정렬 상태는 부모(AdminDashboard)가 보유, 여기는 표시와 콜백만.
 * react-table은 컬럼/가상 렌더 골격으로만 쓰고, 정렬·필터는 기존 URL 동기화 로직을 그대로 사용한다
 * (내장 sorting/filtering 모델은 사용하지 않음 — 이중 정렬/충돌 상태를 피하기 위함). */
export function SessionTable({ rows, all, total, filters, sort, schools, grades, terms, onFilters, onSort, onReset }: {
  rows: SessionListRow[]           // 필터·정렬 적용 완료본
  /** 필터 이전의 전체 목록 — 재검사 회차를 세는 데 쓴다. 필터된 rows로 세면 걸러진
   *  앞선 검사가 없는 것처럼 보여 회차가 거짓이 된다(retestOrdinals 호출부 주석 참고). */
  all: SessionListRow[]
  total: number                    // 전체 세션 수 (빈 상태 문구 분기용)
  filters: Filters
  sort: Sort
  schools: string[]
  grades: number[]
  terms: string[]
  onFilters: (patch: Partial<Filters>) => void
  onSort: (key: SortKey) => void
  onReset: () => void
}) {
  const router = useRouter()

  // 결과지로 이동했다가 "← 목록"으로 돌아올 때 현재 필터·정렬을 유지하기 위해 back 파라미터로 전달.
  // columns 메모의 의존성이 되므로 useCallback으로 정체성을 backQuery에 고정한다.
  const backQuery = filtersToQuery(filters, sort)
  const detailHref = useCallback(
    (id: string) => backQuery ? `/admin/${id}?back=${encodeURIComponent(backQuery)}` : `/admin/${id}`,
    [backQuery],
  )

  // 회차는 **필터를 통과한 rows가 아니라 전체 목록**에서 센다 — "진행 중"만 걸러 본 화면에서
  // 2회차 세션만 남았다고 "1/1회차"로 보이면, 앞선 검사가 없는 것처럼 읽혀 거짓이 된다.
  const retest = useMemo(() => retestOrdinals(all), [all])
  // 필터 이전 전체로 센다 — 다른 필터가 걸려 있어도 탭의 수는 「채점할 스캔본이 몇 건인가」를 말해야 한다
  const scanReadyCount = useMemo(() => all.filter(awaitsScanScoring).length, [all])

  // ---- react-table 컬럼 정의 (셀 마크업·클래스는 기존 디자인 그대로 보존) ----
  const columns = useMemo(() => {
    const col = createColumnHelper<typeof features, SessionListRow>()
    // v9에서는 배열을 col.columns()로 감싼다 — 그냥 배열로 넘기면 accessor 열마다 다른 셀 값
    // 타입(이름=string, 번호=number)이 useTable의 columns 옵션에서 하나로 안 맞아 TS2322가 난다.
    return col.columns([
      col.accessor('child_name', {
        id: 'name', header: '이름',
        meta: { sortKey: 'name', thClassName: 'whitespace-nowrap px-5 py-3', tdClassName: 'whitespace-nowrap px-5 py-2.5' },
        // 재검사한 아동만 "2/2회차" 꼬리표가 붙는다. 이름·학교·번호가 전부 같은 행이
        // 나란히 뜰 때 어느 것이 나중 검사인지 가리는 유일한 단서다(lib/adminStats 참고).
        cell: ({ row }) => {
          const nth = retest.get(row.original.id)
          return (
            <span className="inline-flex items-center gap-1.5">
              <Link href={detailHref(row.original.id)} onClick={e => e.stopPropagation()} className="font-bold text-blue">
                {row.original.child_name}
              </Link>
              {nth && (
                <Tip tabbable={false} tip={`같은 번호로 ${nth.of}번 검사한 아동의 ${nth.nth}번째 검사예요.`}>
                  <span className="rounded-full bg-well px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-ink-mute">
                    {nth.nth}/{nth.of}회차
                  </span>
                </Tip>
              )}
            </span>
          )
        },
      }),
      col.accessor('school_name', {
        id: 'school', header: '학교',
        meta: { sortKey: 'school', thClassName: 'whitespace-nowrap px-3', tdClassName: 'whitespace-nowrap px-3' },
        cell: ({ row }) => row.original.school_name,
      }),
      col.display({
        id: 'gradeClass', header: '학년/반',
        meta: { sortKey: 'grade', thClassName: 'whitespace-nowrap px-3', tdClassName: 'whitespace-nowrap px-3' },
        cell: ({ row }) => gradeClassLabel(row.original.grade, row.original.class_no),
      }),
      // 학기 — 학급 코드는 만료가 없어 같은 반이 1학기 코드로 2학기에도 검사한다. 이름·학교·번호가 같은 두 행이 어느 학기
      // 검사인지 보이게 한다(사용자 확정 2026-11-05, 담당자 회신 아님. 회차 꼬리표도 학기 안에서 센다 — retestOrdinals)
      col.display({
        id: 'term', header: '학기',
        meta: { thClassName: 'whitespace-nowrap px-3', tdClassName: 'whitespace-nowrap px-3 tabular-nums text-ink-soft' },
        cell: ({ row }) => termLabel(termOf(row.original.started_at), { short: true }),
      }),
      col.accessor('child_no', {
        id: 'childNo', header: '번호',
        meta: { thClassName: 'whitespace-nowrap px-3', tdClassName: 'whitespace-nowrap px-3 tabular-nums text-ink-soft' },
        cell: ({ row }) => row.original.child_no,
      }),
      col.accessor('birth_ymd', {
        id: 'birth', header: '생년월일',
        // 생년월일·제출일·체크리스트는 1280px 미만에서 숨긴다 — 1024px 노트북·태블릿에서 표가 화면보다 넓어 맨 끝
        // 「상태」 열이 가로 스크롤 뒤에 있었다(2026-10-08 야간 점검, 사용자 확정 같은 날). 셋 다 결과지 화면에 있다.
        meta: { thClassName: 'hidden whitespace-nowrap px-3 xl:table-cell', tdClassName: 'hidden whitespace-nowrap px-3 text-ink-soft xl:table-cell' },
        cell: ({ row }) => row.original.birth_ymd,
      }),
      col.display({
        id: 'started', header: '참여일',
        meta: { sortKey: 'started', thClassName: 'whitespace-nowrap px-3', tdClassName: 'whitespace-nowrap px-3 text-ink-soft' },
        cell: ({ row }) => new Date(row.original.started_at).toLocaleDateString('ko-KR'),
      }),
      col.display({
        id: 'submitted', header: '제출일',
        meta: { sortKey: 'submitted', thClassName: 'hidden whitespace-nowrap px-3 xl:table-cell', tdClassName: 'hidden whitespace-nowrap px-3 text-ink-soft xl:table-cell' },
        cell: ({ row }) => row.original.submitted_at ? new Date(row.original.submitted_at).toLocaleDateString('ko-KR') : '—',
      }),
      col.display({
        id: 'progress', header: '진행률',
        meta: { sortKey: 'progress', thClassName: 'whitespace-nowrap px-3', tdClassName: 'px-4' },
        cell: ({ row }) => {
          // 분모는 행마다 다르다 — 그 아동의 학년 검사지 문항 수다.
          const p = row.original.progress
          return <ProgressCell recorded={p.recorded} written={p.written} totals={p.expected} scan={p.scan}
            submitted={!!row.original.submitted_at} />
        },
      }),
      col.display({
        id: 'checklist', header: '체크리스트',
        meta: { thClassName: 'hidden whitespace-nowrap px-3 xl:table-cell', tdClassName: 'hidden whitespace-nowrap px-3 xl:table-cell' },
        cell: ({ row }) => {
          // 「특이사항 없음」·「관찰하지 못함」은 영역이 아니다 — 세면 그것만 고른 아이가 「1개 영역」으로 보였다(2026-10-12 점검 L11)
          const c = checklistSummary(row.original.checklist)
          // 체크리스트 선택은 경고가 아니다 — amber는 '제출 · 미완료 있음'에만 남긴다.
          // 「N개 영역」 수만으로는 어느 영역인지 몰라 결과지를 열어야 했다 — 마우스를 올리면(태블릿은 누르면) 고른 영역을
          // 말풍선으로 보인다(사용자 확정 2026-10-27). 차례는 저장된 차례(검사자가 누른 차례)다 — 결과지 체크리스트 칸과 같다
          const areas = row.original.checklist.filter(a => !SOLO_AREAS.includes(a))
          return c.areas > 0 ? (
            <Tip tabbable={false} tip={<>
              <span className="block font-bold text-ink">{SECTION_LABEL.checklist}</span>
              {areas.map(a => <span key={a} className="block">· {areaLabel(a)}</span>)}
            </>}>
              <Badge tone="mute" size="sm">{c.areas}개 영역</Badge>
            </Tip>
          ) : c.solo ? <span className="text-xs text-ink-mute">{areaLabel(c.solo)}</span>
            : <span className="text-xs text-ink-mute">—</span>
        },
      }),
      col.display({
        id: 'status', header: '상태',
        meta: { thClassName: 'whitespace-nowrap px-4', tdClassName: 'whitespace-nowrap px-4' },
        cell: ({ row }) => {
          const p = row.original.progress
          return <StatusBadge submitted={!!row.original.submitted_at} incomplete={p.incomplete} tabbable={false} />
        },
      }),
      // 결과지에 들어가지 않고 판정을 보게 상태 옆에 둔다(담당자 요청 2026-10-24). 값은 서버가 교사 결과지·결과보고서 PDF와
      // 같은 판정으로 계산해 싣는다(lib/results finalResultOf). 화면에서 다시 채점하지 않는다
      col.display({
        id: 'final', header: '최종결과',
        meta: { thClassName: 'whitespace-nowrap px-4 pr-5', tdClassName: 'whitespace-nowrap px-4 pr-5' },
        cell: ({ row }) => <FinalCell final={row.original.final} provisional={row.original.provisional} />,
      }),
    ])
    // retest를 빼면 새 재검사가 들어와도 배지가 옛 회차에 머문다 — 목록을 새로고침한
    // 채점자가 "2회차"를 보고 실제로는 3회차인 세션을 열게 된다. retestOrdinals는
    // 전체 목록이 바뀔 때만 새 Map을 내므로 이 의존성이 렌더를 흔들지 않는다.
  }, [detailHref, retest])

  // 억제(react-hooks/incompatible-library)를 뗀 이유는 "v9가 Compiler 안전해져서"가
  // 아니다 — eslint-plugin-react-hooks@7.1.1 실측: knownIncompatible 목록에 v8의
  // `useReactTable`만 등록돼 있고 `useTable`은 0회 등장한다. 훅 이름이 목록에 없어
  // 이 컴포넌트에 대한 분석 자체가 조용해진 것뿐이다. `useTable`도 여전히 렌더 본문에서
  // 옵션 스토어를 갱신한다(react-table/dist/useTable.js의 table_setOptions 호출) —
  // 상태만 TanStack Store로 옮겨졌고, 테이블 API는 지금도 인스턴스 메모다
  // (assignTableAPIs → tableMemo).
  const table = useTable({ features, columns, data: rows })

  // ---- 행 가상화 ----
  // 스크롤 주체는 **페이지(window)**다. 표에 자체 스크롤 상자를 두면 페이지 스크롤과 겹쳐
  // 스크롤바가 둘이 되고, 휠을 굴리다 표에 닿는 순간 스크롤이 표 안에 갇힌다(실측 2026-08-15:
  // 1280×560·세션 8건에서 페이지 428px + 표 70px 이중 스크롤). 목록은 페이지의 본문이지
  // 페이지 안의 독립된 창이 아니므로, 스크롤도 페이지 하나만 갖는다.
  //
  // scrollMargin: window 가상화는 문서 최상단을 원점으로 계산하므로, 표가 문서에서
  // 시작하는 y를 알려 줘야 한다. 틀리거나 낡으면 **어느 인덱스 구간을 그릴지**가 필터·통계
  // 카드 높이만큼 밀려 뷰포트에 빈 띠가 생긴다(행 자체의 위치는 아래 start - scrollMargin
  // 상쇄가 잡아 주므로 어긋나지 않는다 — 증상은 "행이 밀림"이 아니라 "행이 없음"이다).
  const listRef = useRef<HTMLDivElement>(null)
  const modelRows = table.getRowModel().rows

  // 이 y는 **렌더 중 ref를 읽지 않고**(옛 `listRef.current?.offsetTop ?? 0`) 실측 상태로 든다.
  // 렌더 중 레이아웃 읽기(react-hooks/refs)는 값의 갱신 시점을 "누가 리렌더를 일으키나"에
  // 맡기는 것이어서, 실제로 이 표의 가상화는 우연에 얹혀 있었다 — 첫 렌더에는 0이고, 아래
  // toolbarH useLayoutEffect가 일으키는 리렌더에서야 실제 y가 들어왔다. 그 effect를
  // "정리"하면 scrollMargin이 0으로 남는 구조였다. (v8에서 이 지적이 안 뜬 것은 플러그인이
  // v8 `useReactTable`을 "메모이제이션 불가"로 등록해 컴포넌트 분석 자체를 중단했기 때문이고,
  // v9 `useTable`은 그 목록에 없어 분석이 살아나며 드러났다 — 마이그레이션이 만든 결함이 아니다.)
  //
  // 관찰 대상이 표 자신이 아니라 **document.body**인 이유: 표를 위아래로 미는 변화는 셋 다
  // 문서의 크기를 바꾼다 — ① 툴바 flex-wrap 재접힘(좁은 폭) ② 위쪽 카드(KPI·학교별) 높이
  // 변화 ③ 창 리사이즈(body 폭이 곧 뷰포트 폭). 표 자신에 RO를 붙여서는 못 잡는다 —
  // RO는 **크기** 변화만 보고, 요소가 위쪽 변화로 밀려 내려간 것(위치 변화)은 알려 주지 않는다.
  //
  // 첫 값은 옵저버를 기다리지 않고 직접 1회 실측한다(아래 toolbarH와 같은 이유): 0으로 시작하면
  // 그 프레임에서 그릴 인덱스 구간이 밀려 빈 띠가 보인다. layout effect의 setState는 paint 전에
  // 동기 리렌더를 일으키므로 이 실측이 화면에서 점프로 보이지는 않는다.
  //
  // 주의: offsetTop은 **offsetParent 기준**이다. 지금은 표의 조상(main·카드 div·body) 중
  // positioned 요소가 없어 offsetParent가 body = 문서 y와 같지만, 조상에 `relative`가 붙으면
  // 조용히 그 조상 기준으로 바뀐다.
  const [listTop, setListTop] = useState(0)
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const measure = () => setListTop(el.offsetTop)
    measure()
    // 같은 값을 setState하면 React가 리렌더를 생략하므로(bail out) 옵저버 루프가 되지 않는다.
    const ro = new ResizeObserver(measure)
    ro.observe(document.body)
    return () => ro.disconnect()
  }, [])

  const rowVirtualizer = useWindowVirtualizer({
    count: modelRows.length,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    // options는 렌더에서 그대로 반영된다 — 실측값이 바뀌면 리렌더가 일어나고 여기에 들어온다.
    scrollMargin: listTop,
  })
  // 필터 툴바와 표 헤더를 **둘 다** 화면 상단에 붙인다. 목록이 길어지면 아래로 내려간 상태에서
  // 검색·필터를 쓰려고 매번 맨 위로 올라가야 했고, 열 이름만 붙어 있으면 지금 어떤 필터가
  // 걸려 있는지도 보이지 않는다.
  //
  // 헤더의 top 오프셋을 상수로 박지 않고 재는 이유: 툴바가 flex-wrap이라 폭이 좁아지면
  // 두 줄·세 줄로 늘어난다. 박아 두면 그 순간 헤더가 툴바를 파고들거나 사이가 벌어진다.
  //
  // 첫 값은 ResizeObserver를 기다리지 않고 **직접 재서** 넣는다. 옵저버 콜백에만 맡기면
  // 그것이 늦거나(혹은 아예 발화하지 않는 환경에서) top이 0으로 남아 헤더가 툴바 뒤에
  // 겹친 채 보인다 — 화면이 깨진 상태로 첫 프레임이 나가는 셈이다. 옵저버는 그 뒤의
  // "폭이 바뀌어 툴바가 두 줄이 됐다" 같은 변화를 따라가는 역할만 맡는다.
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [toolbarH, setToolbarH] = useState(0)
  useLayoutEffect(() => {
    const el = toolbarRef.current
    if (!el) return
    setToolbarH(el.getBoundingClientRect().height)
    const ro = new ResizeObserver(([e]) => setToolbarH(e.contentRect.height))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const virtualRows = rowVirtualizer.getVirtualItems()
  const totalSize = rowVirtualizer.getTotalSize()
  const scrollMargin = rowVirtualizer.options.scrollMargin
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start - scrollMargin : 0
  const paddingBottom = virtualRows.length > 0
    ? totalSize - (virtualRows[virtualRows.length - 1].end - scrollMargin)
    : 0
  const colCount = table.getAllLeafColumns().length

  return (
    <>
      {/* 툴바가 헤더보다 위에 오도록 z를 한 단계 높인다(헤더 z-10).
          lg 미만에서는 아래 래퍼가 가로 스크롤 컨테이너가 되어 sticky 기준이 뷰포트가
          아니게 되므로, 그 폭에서는 둘 다 붙이지 않는다(래퍼 주석 참고). */}
      <div ref={toolbarRef} className="bg-white lg:sticky lg:top-0 lg:z-20">
        <FilterToolbar filters={filters} schools={schools} grades={grades} terms={terms}
          shownCount={rows.length} scanReadyCount={scanReadyCount} onFilters={onFilters} onReset={onReset} />
      </div>
      {/* 세로 스크롤은 페이지가 맡는다(위 주석) — 여기서는 좁은 화면의 가로 넘침만 처리한다.
          `overflow-x: auto`는 CSS 규칙상 세로도 auto로 계산시켜 **이 div를 스크롤 컨테이너로
          만든다.** 그러면 안쪽 `sticky`의 기준이 뷰포트가 아니라 이 div가 되어, 헤더가 화면에
          붙는 대신 div와 함께 위로 밀려 나간다(실측 2026-08-15: scrollY 498에서 헤더 y=-68).
          그래서 가로 스크롤은 **실제로 넘치는 폭(lg 미만)에서만** 건다 — lg 이상에서는
          overflow가 visible이라 조상에 스크롤 컨테이너가 없고, 헤더·툴바가 뷰포트에 붙는다.
          (1280px에서 가로 넘침 0, 420px에서 387px — 실측) */}
      <div ref={listRef} className="overflow-x-auto lg:overflow-x-visible">
        <table className="min-w-full text-sm">
          {/* 페이지가 스크롤 주체가 되면서 헤더가 뷰포트 상단에 붙는다 — 표 상자 안이 아니라
              화면 끝까지 따라와, 아래쪽 행을 볼 때도 열 이름이 남는다.
              top은 위 툴바 높이만큼 밀어 둘이 겹치지 않게 한다(실측값, 위 주석 참고). */}
          <thead className="bg-white lg:sticky lg:z-10" style={{ top: toolbarH }}>
            {table.getHeaderGroups().map(hg => (
              <tr key={hg.id} className="text-left text-xs text-ink-mute">
                {hg.headers.map(h => {
                  const meta = h.column.columnDef.meta
                  const label = <table.FlexRender header={h} />
                  const sortKey = meta?.sortKey
                  const on = sortKey !== undefined && sort.key === sortKey
                  return (
                    <th key={h.id} scope="col"
                      aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={`font-medium ${meta?.thClassName ?? 'px-4'}`}>
                      {/* 누르는 범위는 머리글 줄 높이만큼 넓힌다(-my-3 py-3 — 줄 높이·모양은 그대로). 글자만 눌려 높이 16px라
                          태블릿에서 정렬을 바꾸기 어려웠다(2026-10-21 태블릿 점검) */}
                      {sortKey !== undefined ? (
                        <button type="button" onClick={() => onSort(sortKey)}
                          className={`-my-3 inline-flex items-center gap-0.5 py-3 transition-colors hover:text-ink ${on ? 'font-bold text-ink' : ''}`}>
                          {label}
                          {/* 정렬 방향 화살표(활성). 비활성 헤더에는 흐린 ↕로 정렬 가능함을 상시 표시. */}
                          {on
                            ? <span aria-hidden>{sort.dir === 'asc' ? '▲' : '▼'}</span>
                            : <span aria-hidden className="text-ink-mute/40">↕</span>}
                        </button>
                      ) : label}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {paddingTop > 0 && <tr><td colSpan={colCount} style={{ height: paddingTop }} /></tr>}
            {virtualRows.map(vr => {
              const row = modelRows[vr.index]
              return (
                // 행 전체 클릭은 마우스 편의용(키보드는 이름 셀의 실제 Link가 담당 — 그 클릭은 여기로 오지 않는다).
                // 수정자 키(Cmd/Ctrl/Shift) 클릭은 이름 링크처럼 새 탭으로 연다 — 전에는 그냥 돌아가 이름 밖 칸을 Cmd 클릭하면
                // 아무 일도 없었다(2026-10-12 점검 L6). 주소는 이름 링크와 같다(목록 필터를 back으로 싣는다).
                <tr key={row.id} data-index={vr.index} ref={rowVirtualizer.measureElement}
                  onClick={e => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) { window.open(detailHref(row.original.id), '_blank', 'noopener'); return }
                    router.push(detailHref(row.original.id))
                  }}
                  className="cursor-pointer border-t border-line/60 hover:bg-well">
                  {row.getAllCells().map(cell => (
                    <td key={cell.id} className={cell.column.columnDef.meta?.tdClassName ?? 'px-4'}>
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              )
            })}
            {paddingBottom > 0 && <tr><td colSpan={colCount} style={{ height: paddingBottom }} /></tr>}
          </tbody>
        </table>
      </div>
      <BadgeLegend
        items={[
          // 「채점 전」은 범례 윗줄(상시)이 말한다 — 펼친 목록에 또 두면 같은 말이 두 번 보인다. 자세한 설명은 배지 말풍선(HELP.unscored)
          ...STATUS_LEGEND,
          {
            badge: <span className="inline-flex gap-1"><VerdictBadge v="good" /><VerdictBadge v="caution" /><VerdictBadge v="risk" /></span>,
            desc: `${HELP.verdict} ${HELP.provisional}`,
          },
          // 스캔본 방식의 쓰기 칸 — 막대 대신 이 두 배지가 보인다(ProgressCell)
          { badge: <Badge tone="amber" size="sm">스캔 대기</Badge>, desc: HELP.scanWait },
          { badge: <Badge tone="blue" size="sm">스캔본 채점</Badge>, desc: HELP.scanUploaded },
          { badge: <Badge tone="mute" size="sm">3개 영역</Badge>, desc: HELP.checklist },
        ]}
        note="진행률의 쓰기 칸은 학년마다 문항 수가 달라요(1학년 10문항 · 2학년 5문항)."
      />
      {rows.length === 0 && (
        <p className="p-8 text-center text-sm text-ink-mute">
          {total === 0 ? '아직 참여한 검사가 없어요.' : '조건에 맞는 검사가 없어요.'}
        </p>
      )}
    </>
  )
}

/** 최종결과 칸: 진행 중 「—」 · 채점이 남았으면 「채점 전」(0점·위험으로 읽히지 않게) · 다 채점됐으면 양호·주의·위험.
 *  임시 기준 판정에는 「임시」를 붙인다. 결과지 머리의 「임시 기준 · 확정 전」과 같은 뜻이다 */
function FinalCell({ final, provisional }: { final: SessionListRow['final']; provisional: boolean }) {
  // 대시를 배지 글자 시작점(md 배지의 px-3)에 맞춘다 — 결과지 표와 같은 정렬 기준(사용자 지적 2026-11-27)
  if (final === null) return <span className="pl-3 text-xs text-ink-mute">—</span>
  if (final === 'unscored') return <Tip tabbable={false} tip={HELP.unscored}><Badge tone="mute">채점 전</Badge></Tip>
  return (
    <Tip tabbable={false} tip={<>
      <span className="block">{HELP.verdict}</span>
      <span className="mt-1 block">{HELP.verdictRule}</span>
      {provisional && <span className="mt-1 block font-bold text-amber">{HELP.provisional}</span>}
    </>}>
      <span className="inline-flex items-center gap-1">
        <VerdictBadge v={final} />
        {provisional && <span className="text-[11px] font-bold text-amber">임시</span>}
      </span>
    </Tip>
  )
}

function ProgressCell({ recorded, written, totals, scan, submitted }: {
  recorded: number; written: number; totals: Totals; scan: 'wait' | 'uploaded' | null; submitted: boolean
}) {
  return (
    <div className="flex min-w-[140px] flex-col gap-1 py-1.5">
      <Track label="녹음" value={recorded} max={totals.rec} alert={submitted} />
      {/* 스캔본 방식은 쓰기가 비어 있는 것이 정상이다 — 빨갛게 그리지 않고, 담당자가 채점할 차례(스캔본 올라옴)인지
          선생님이 올리기를 기다리는지를 가른다. 다 채점되면 다른 검사처럼 막대로 보인다 */}
      {scan && written < totals.write
        ? <div className="flex items-center gap-1.5"><span className="w-7 text-[12px] text-ink-mute">쓰기</span>
            {scan === 'uploaded'
              ? <Tip tabbable={false} tip={HELP.scanUploaded}><Badge tone="blue" size="sm">스캔본 채점</Badge></Tip>
              : <Tip tabbable={false} tip={HELP.scanWait}><Badge tone="amber" size="sm">스캔 대기</Badge></Tip>}</div>
        : <Track label="쓰기" value={written} max={totals.write} alert={submitted} />}
    </div>
  )
}

/** 진행률 막대 하나. 빨강은 **제출했는데 빈 것**에만 쓴다 — 다 받은 막대와 아직 진행 중인 막대는 회색이다(사용자 확정
 *  2026-10-27, A안). 다 받은 초록 막대가 줄마다 둘씩 서서 판정 색을 묻었고, 진행 중인 아이의 덜 찬 막대는 정상인데도 빨갰다 */
function Track({ label, value, max, alert }: { label: string; value: number; max: number; alert: boolean }) {
  const missing = alert && value < max
  // 분자가 분모를 넘는 일은 없어야 하지만, 넘더라도 막대가 100%를 넘지 않도록 clamp한다(옛 데이터에 대한 방어).
  const pct = max === 0 ? 0 : Math.min(100, Math.round((value / max) * 100))
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-7 text-[12px] text-ink-mute">{label}</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink/10">
        <span className={`block h-full rounded-full ${missing ? 'bg-rec' : 'bg-ink/30'}`} style={{ width: `${pct}%` }} />
      </span>
      <span className={`font-read text-[12.5px] tabular-nums ${missing ? 'font-bold text-rec-deep' : 'text-ink-mute'}`}>{value}/{max}</span>
    </div>
  )
}
