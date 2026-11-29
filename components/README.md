# components/ — UI 컴포넌트

루트에는 화면을 가리지 않는 **공용 컴포넌트**, 하위 폴더에 도메인별 컴포넌트를 둔다
(`survey/` 참여자 검사 화면, `admin/` 관리자 화면, `apply/` 교사 신청 화면, `results/` 교사 결과지
화면, `teacher/` 선생님 페이지, `start/` 쓰기 기록지 인쇄). 로직은 넣지 않는다 — 계산·검증은 `lib/`,
데이터 로딩은 `hooks/`.

## 공용

| 파일 | 역할 |
|---|---|
| `Badge.tsx` | 상태 pill(tone: blue/mint/amber/rec/mute) — 완료/누락/주의 표시의 단일 스타일 소스 |
| `Tip.tsx` | 배지 설명 말풍선 — 마우스를 올리거나 키보드로 오면 뜨고, 손가락으로 누르면 열고 닫는다(태블릿에는 hover가 없다). `title` 속성은 늦게 뜨고 터치·키보드에서 안 떠서 쓰지 않는다. body 포탈(Select와 같은 이유) · 배지 위에 띄우고 자리가 없으면 아래 · Esc·스크롤·바깥 누름으로 닫힘. 마우스 클릭은 막지 않는다(목록 행을 누르면 결과지가 열리는 동작을 지킨다). 화면 읽기 프로그램은 늘 있는 sr-only 사본을 `aria-describedby`로 읽는다. 표 행 안처럼 Tab 정지가 너무 많아지는 곳은 `tabbable={false}` |
| `ConfirmDialog.tsx` | 확인 모달 — 포커스 트랩·Esc/오버레이 닫기·busy 잠금·배경 스크롤 잠금 내장. 파괴적 동작은 `danger`. 취소와 확인 사이의 둘째 선택지는 `secondary`(결과지 받기의 [완성된 N장만] — 있으면 창이 조금 넓어진다). 할 일이 없을 때 확인 버튼만 끄는 `confirmDisabled`(정보 수정 창의 「바뀐 값 없음」). 스크롤 잠금이 화면 폭을 바꾸지 않게 `app/globals.css`가 `html { scrollbar-gutter: stable }`로 스크롤바 자리를 항상 비워 둔다 — 없으면 모달을 여닫을 때마다 화면이 가로로 튄다 |
| `Select.tsx` | 커스텀 드롭다운 — body 포탈(overflow 클리핑 회피) + ARIA listbox 키보드 내비(`aria-activedescendant`). 크기 3종: `lg`(기본 — 목록이 화면 높이의 45%까지(224~440px) 늘고 한 줄 44px. 28명 반이 224px에 5명 남짓만 보였다, 2026-10-21 태블릿 점검) · `sm`(관리자 툴바) · `grid`(표 한 칸 — 옆 input과 높이·모서리를 맞춘다). `triggerPrefix`는 트리거에만 붙는 앞말(배속 선택의 「배속」 — 옵션마다 되풀이하지 않는다). `ariaInvalid`를 주면 테두리를 붉게 하는 것도 여기서 판단한다 — 호출부가 className으로 못 준다(Tailwind 클래스는 특이도가 같아 순서로 못 이긴다) 옵션마다 `badge`(오른쪽 작은 배지 — 스캔본 올리기 창의 「스캔 대기/이미 올림」) |
| `EojeolMarks.tsx` | 문장 쓰기(G2) 한 문장의 **어절별 O/X** 입력 — 검사 화면과 관리자 스캔본 채점이 함께 쓴다(담당자 확정 2026-11-09). 처음엔 아무것도 눌려 있지 않고(「안 봄」과 「다 맞음」을 가르려고), 덜 누른 값은 부품 안에만 두다가 문장이 완성되면 `'XO'` 같은 글자로 올리고 옆에 「= 1점」처럼 문장 점수를 보인다. 값이 숫자(어절별 기록이 없는 옛 문장)면 아무것도 눌리지 않은 것으로 보인다 |
| `Blip.tsx` | 마스코트/로고 SVG. 감정 연출(축하·응원) 변형은 만들지 않는다(스펙: 평가 비노출) |
| `RecordButton.tsx` | 대형 녹음 버튼 + 남은 시간 진행 링(strokeDashoffset 카운트다운). 상태가 바뀌어 버튼이 바뀔 때(시작 ↔ 끝내기) 초점이 안에 있었으면 새 버튼으로 옮긴다 — 키보드로 녹음한 검사자가 멈추려면 Tab을 여러 번 눌러야 했다(2026-10-12) |
| `LevelMeter.tsx` | 목소리 크기 막대 5개 — "기계가 듣고 있다"는 기능 피드백(칭찬 신호 아님) |
| `AudioPlayer.tsx` | 채점용 wavesurfer 플레이어 — 파형 시크·배속(목록은 숫자만, 트리거에 「배속」)·키보드(Space/±5초 — 빠르게 연달아 눌러도 누른 만큼 이동한다: 이동 중에는 직전 목표에서 이어 세고 media에 바로 건다, 2026-10-12)·IntersectionObserver 지연 생성 |
| `AudioBus.tsx` | 동시 재생 1개 보장 컨텍스트(새 재생 시작 시 직전 플레이어 정지) |
| `LoadingOverlay.tsx` | 전역 로딩 dim — 지연 노출(150ms)·최소 노출(250ms)로 깜빡임 방지 |
| `Spinner.tsx` | 인라인 스피너(currentColor 상속) |
| `ProgressBar.tsx` | 검사 진행률. 세는 단위는 **페이지**이고 문구는 "문항"이다 — 여기서 문항은 채점 문항이 아니라 **시행 단위**(페이지 = 녹음 1개 = 제한시간 1개)를 뜻한다(사용자 확정 2026-08-22). G1은 8페이지 / 채점 문항 28개로 숫자가 다르다 — 파일 주석 참고 |
| `SchoolPicker.tsx` | 지역(교육청) 선택 → 학교 검색·선택 (데이터: `public/schools/*.json`). 지역 목록 받기에 실패한 뒤 같은 지역을 다시 고르면 다시 받는다 — 같은 지역 재선택을 무시하던 때는 「지역을 다시 선택해 주세요」가 막다른 길이었다(2026-10-12 점검) |

## 하위 폴더

| 폴더 | 화면 |
|---|---|
| `survey/` | 참여자(아동) 검사 화면 — [survey/README.md](survey/README.md) |
| `admin/` | 관리자(채점자) 화면 — [admin/README.md](admin/README.md) |
| `apply/` | 교사 신청 화면(`/apply`) — [apply/README.md](apply/README.md). `RosterEditor.tsx`(명단 업로드·고정 4칸 표)와 기초학습 담당의 여러 반 명단 `BatchRoster.tsx` |
| `results/` | 교사 결과지 화면(`/results/[token]`, 선생님 페이지에서는 선생님 모드) — [results/README.md](results/README.md). `ResultsView.tsx`, 쓰기 스캔본 올리기(`ScanUpload.tsx`), 「검사 진행」 네 단계(`TeacherSteps.tsx`), [학생 추가](`AddStudentDialog.tsx`) |
| `teacher/` | 선생님 페이지(`/teacher`, 로그인, 비밀번호) — [teacher/README.md](teacher/README.md) |
| `start/` | 쓰기 기록지 인쇄 창과 기록지 — 선생님 페이지 [기록지 인쇄]가 쓴다(이름은 예전 시작 화면 교사용 블록에서 왔다) — [start/README.md](start/README.md) |

## 스타일 관례

- 색·간격은 `app/globals.css`의 `@theme` 토큰 사용. 임의 hex 금지.
- 버튼: 화면 주 행동은 `.cta`, 나란한 내비/모달 버튼은 `.btn-ghost`/`.btn-primary`/`.btn-danger`,
  주 행동 옆의 둘째 선택지는 `.btn-outline`(크기 h-* / flex-* 는 호출부에서).
- 상태 pill은 `Badge`를 쓰고 rounded-full 마크업을 새로 만들지 않는다.
- 배지 뜻은 `Tip` 말풍선으로 배지 자리에서 보인다. 범례에도 적으면 문장을 한 벌만 두고 둘이 같이 읽는다.
