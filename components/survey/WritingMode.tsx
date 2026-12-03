// components/survey/WritingMode.tsx — 쓰기 단계의 스캔본 안내 카드. 쓰기는 늘 스캔본이다 — 담당자 요청(2026-11 말
// 「쓰기 기록지는 스캔본으로 통일」, 사용자 전달). 아이가 기록지에 쓰고, 반 전체 검사가 끝난 뒤 선생님이 스캔본을 올리면
// 담당자가 스캔본을 보고 채점한다(과정은 담당자 확정 2026-09-30). 종전(2026-09-30~11 말)에는 이 카드 위에 화면 표시 /
// 스캔본 고르기(토글)가 있었다 — 고르는 단계를 없앴다(lib/survey-state resolveWritingMode).
'use client'
import type { SurveyItem } from '@/lib/items'
import { sheetBoxNo } from '@/lib/writing-sheet'

/**
 * 쓰기 카드 — 예/아니오·어절별 O/X 대신 안내와 불러 줄 목록을 보인다.
 * 선생님은 이 화면의 목록을 보고 불러 준다. 아이가 화면을 보면 베낄 수 있지만 **시스템으로 막지 않는다** —
 * 아이가 화면을 보지 않게 하는 것은 사용자가 선생님께 따로 안내한다(사용자 확정 2026-10-01 — 담당자 회신 아님.
 * 가림 화면·녹음 음성·종이 목록을 검토했으나 두지 않기로 했다). 목록은 화면 입력 방식과 같게 보인다.
 * 첫 안내는 **종이의 이름을 확인하라**고 한다 — 기록지 QR은 종이에 찍힌 아이를 가리키므로, 다른 아이 종이에 쓰면
 * 그 아이 기록으로 올라가고 시스템은 가려낼 수 없다.
 */
export function ScanWritingPanel({ items, kind, childNo, childName, screenMarks = 0 }: {
  items: SurveyItem[]
  kind: 'word' | 'sentence'
  childNo: number
  childName: string
  /** 고르던 때 화면에 표시하다가 스캔본으로 바꿔 둔 칸 수 — 제출하면 저장되지 않는다고 알린다 */
  screenMarks?: number
}) {
  // 번호는 기록지 칸 번호다(검사지 전체 순번 orderNo가 아니다 — lib/writing-sheet sheetBoxNo)
  const no = sheetBoxNo(items)
  return (
    <div className="card mx-auto w-full max-w-2xl p-5 tab:p-7">
      <div className="rounded-xl border-[1.5px] border-blue/25 bg-blue/[0.05] px-4 py-3.5">
        <p className="text-sm font-bold text-blue tab:text-base">이 학생은 기록지 스캔본으로 채점해요</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-ink-soft tab:text-sm">
          <li>종이의 이름이 <b className="text-ink">{childNo}번 {childName}</b>인지 확인하고 건네 주세요. 다른 아이 종이에 쓰면 그 아이 기록으로 올라가요.</li>
          <li>반 전체 검사가 끝나면 <b className="text-ink">결과지 화면</b>에서 스캔본을 올려 주세요.</li>
          <li>스캔본을 보고 <b className="text-ink">담당자가 채점</b>해요.</li>
        </ul>
      </div>
      {screenMarks > 0 && (
        <p className="mt-3 text-[12.5px] leading-relaxed text-amber">
          화면에서 표시한 {screenMarks}개는 저장되지 않아요. 쓰기는 기록지 스캔본으로 채점해요.
        </p>
      )}
      <p className="mt-4 text-[12px] font-bold text-ink-mute">불러 줄 {kind === 'word' ? '낱말' : '문장'}</p>
      {/* 낱말은 두 열(왼쪽 의미·오른쪽 무의미 순서가 위→아래로 이어지게 열 방향으로 채운다), 문장은 한 열 */}
      <ol className="mt-1.5 grid gap-1.5" style={kind === 'word'
        ? { gridAutoFlow: 'column', gridTemplateRows: `repeat(${Math.ceil(items.length / 2)}, auto)`, gridTemplateColumns: '1fr 1fr' }
        : undefined}>
        {items.map(i => (
          <li key={i.code} className="flex items-center gap-2.5 rounded-lg border border-line bg-white px-3 py-1.5">
            <span className="w-5 flex-none text-xs font-bold text-ink-mute">{no.get(i.code)}</span>
            <span className="font-read min-w-0 flex-1 text-[18px] font-bold tab:text-[20px]">{i.text}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
