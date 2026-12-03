# app/api/admin/codes/ — 학급 코드 발급 · 목록 · 삭제 · 승인 · 담임 이메일 수정

관리자가 학급 하나에 대해 6자리 코드를 만들고, 그 코드로 검사 현장이 세션을 연다.
학교·학년·반·담임·연락처가 **처음이자 마지막으로 입력되는 지점**이라, 여기서 만든 행이
이후 모든 세션의 학급 정보 원본이 된다(`POST /api/sessions`가 코드를 다시 조회해 복사).

인증 코드는 없다 — `proxy.ts`가 `/api/admin/*` 전체에 관리자 쿠키 검증을 건다.

| 파일 | 역할 |
|---|---|
| `route.ts` | `POST` 발급(zod `classCodeCreateSchema` 검증 → `generateClassCode()` → insert), `GET` 목록 |
| `[id]/route.ts` | `DELETE` 삭제. UUID 형식 검증 후 `deleteClassCode` · `PATCH` 담임 이메일 수정(`classCodeEmailSchema` → `updateClassCodeEmail`, 없는 행 404) — 이 주소가 선생님 페이지 아이디이고 [비밀번호 정하기] 링크도 이 주소로만 가므로 잘못 등록된 주소를 바로잡는 유일한 길 |
| `[id]/roster/route.ts` | `GET` 명단 조회(뺀 아이 포함 `removed`, `listRosterAll`) — 승인 검토와 승인 뒤 명단 빼기 화면이 쓴다. `PATCH` `{ childNo, removed }` 명단 빼기·되살리기(`setRosterRemoved`, migration 009 — 빼기·기록 유지는 담당자 확정 2026-11-06, 되살리기는 사용자 확정 2026-11-05). UUID 형식 검증이 먼저(아래 PII 절) |
| `[id]/approve/route.ts` | `POST` 신청 승인. UUID 형식 검증 후 `approveApplication`(한 신청서로 들어온 반 묶음은 한 번에, migration 013) → (조건부) 교사에게 안내 메일 한 통(반별 코드, 비밀번호를 아직 정하지 않았으면 [비밀번호 정하기] 링크) |
| `[id]/sheets.pdf/route.ts` | `GET` 학급별 결과보고서 받기(담당자 요청 2026-10-24). UUID 형식 검증 후 `lib/pdf/class-sheets`에 넘긴다. 교사 결과지의 [전체 PDF 다운로드]와 같은 파일이고 이름 앞에 학교 이름만 붙는다. 화면의 「학교 전체」는 이 주소를 반마다 불러 합친다 |

## 설계 의도 · 제약

- **코드 문자열을 여기서 만들지 않는다.** 생성은 `lib/class-code.ts`(`node:crypto`의 `randomInt`),
  알파벳·길이는 `lib/schema.ts`가 단일 소스다 — 발급과 입력 검증이 어긋나면 발급된 코드를
  시작 화면이 거부한다.
- **unique 충돌은 재시도로 흡수한다.** `POST`는 코드를 새로 뽑아 최대 5회 다시 넣어 보고,
  그래도 실패하면 502를 낸다. 31^6 공간에서 5연속 충돌은 확률이 아니라 장애 신호라 조용히
  더 돌리지 않고 로그를 남기며 끊는다.
- **응답 모양을 DB 모양과 분리한다.** `GET`은 조인해 온 `sessions`·`class_roster` 배열을
  `session_count`·`roster_count` 두 수로 펴서 내려준다 — 목록 화면이 필요한 것은 "이 코드로
  검사한 건수"와 "신청 인원 수"뿐이고, 세션 원본 키를 관리자 화면 밖으로 흘릴 이유가 없다.
  **명단 내용(아동 실명)은 목록에 실리지 않는다** — 수만 센다. 실명은 승인 검토 화면이
  `[id]/roster`로 따로 가져간다: 관리자 화면을 열기만 해도 모든 학급의 아동 실명이 흘러나오지
  않고, 실명은 관리자가 그 학급을 열겠다고 누른 순간에만 오간다. 학급 행의 나머지 컬럼은 그대로 싣는다 —
  신청 순번 `apply_seq`(migration 010, 화면의 `#017` · 아동 코드 앞자리)도 여기로 온다. 순번은 DB 시퀀스가
  매기므로 발급(`POST`)은 넣지 않는다.
- **삭제 거부는 두 겹이다.** 화면은 `session_count === 0`인 코드에만 삭제 버튼을 보이고,
  라우트는 `deleteClassCode`가 `'in_use'`를 돌려주면 409를 낸다. 최종 방어는 DB의
  `sessions.class_code_id … on delete restrict`다 — 이 셋 중 하나만 고쳐서 삭제를 허용하지 말 것.
  코드가 지워지면 그 코드로 만든 세션의 학급 출처가 사라진다.
- `dynamic = 'force-dynamic'` — 발급 직후 목록이 최신이어야 하므로 라우트 응답을 캐시하지 않는다.
- **승인(`approve`)의 `already`와 `mailed`는 서로 다른 것을 증명한다.** `approveClassCode`의
  `already:true`는 "행이 이미 active"만 보장하고 "메일이 나갔다"는 보장하지 않는다 — 관리자
  직접 발급 코드는 애초에 active로 태어나고(승인해도 메일 이력이 없다), 메일 발송이 실패한
  뒤 재시도해도 이후 매번 already:true다. 그래서 라우트는 `already`와 `mailed`를 분리해
  응답에 싣고, `already:true`에는 재발송을 시도하지 않는다(무료 한도를 다시 태우고 이미 코드를
  받은 교사에게 중복 발송할 수 있어서). 묶음이면 `already`는 이 호출이 아무 반도 승인하지 않았을 때만 true다. 응답은 `{ ok, already, mailed, code, classes, surveyUrl, writings }`이고
  `code`·`surveyUrl`은 **항상** 실린다 — 이 라우트의 청자는 인증된 관리자이므로(공개
  `/api/apply`가 코드를 감추는 것과 반대), 메일이 안 나갔을 때 [안내 문구 복사]로 직접 전달할
  수 있어야 한다. `surveyUrl`은 이 라우트가 메일에 찍은 것과 **같은** origin(`APP_URL` 우선,
  없으면 요청 origin)이다 — 화면이 `window.location.origin`으로 다시 만들면 서버의 fallback만
  흉내내는 셈이어서, 프리뷰·대체 호스트에서 **메일이 실패한 바로 그 경우에만** 교사가 받는
  주소가 틀리게 된다. 그래서 origin의 단일 소스를 응답으로 못박았다. `mail_sent_at` 같은 컬럼 대신 이 수동 경로를
  택했다 — 마이그레이션 없이 항상 쓸 수 있는 예비 경로가 더 단순하다.

## PII

발급 요청 본문과 목록 응답에 **담임 성명·전화·이메일**이, `[id]/roster` 응답에는 **아동 실명·성별·
생년월일**이 들어 있다(신청 학급을 삭제하면 `on delete cascade`로 명단도 함께 파기된다). 전화번호는 zod 스키마가
하이픈을 제거한 형태로 정규화해 저장한다(DB 주석의 저장 규약). 이 데이터는 세션과 달리
`class_codes`에 영구 보관되므로 파기 절차의 대상이다 — 루트 README "운영 · 개인정보" 절 참고.

테스트: `tests/admin-codes-route.test.ts`.
