# components/teacher/ — 선생님 페이지 화면 (2026-11-29)

`/teacher`, `/teacher/login`, `/teacher/password`(라우트 껍데기는 [app/teacher/](../../app/teacher/README.md))의 클라이언트 컴포넌트.
배치는 설계 문서 `docs/superpowers/specs/2026-11-27-teacher-page-design.md`(사용자 확정 2026-11-27, 담당자 확인 2026-11-29).

| 파일 | 역할 |
|---|---|
| `TeacherHome.tsx` | 선생님 페이지 본문. 머리(로고 + [비밀번호 바꾸기] · [나가기]) → 반 고르기(반이 둘 이상일 때만 반 단추 — 학교나 학년도가 섞이면 단추에 함께 적는다) → 고른 반의 결과지 화면(`components/results/ResultsView`를 선생님 모드로 — 「검사 진행」 네 단계, 판정 필터, [학생 추가]). 데이터는 `GET /api/teacher/classes`(react-query, 401이면 `/teacher/login`으로). 반을 바꾸면 `key`로 결과지 화면을 새로 만들어 고른 장, 필터, 펼친 줄을 비운다. [기록지 인쇄]는 시작 화면과 같은 코드 조회(`POST /api/sessions/verify-code`)로 재료를 받아 `components/start/WritingSheetDialog`를 연다. [검사 실시]와 [나가기]는 로그아웃(실패해도 떠난다) 뒤 `location.replace`, bfcache로 되살아나면 새로고침. 승인된 반이 없으면 「아직 승인된 반이 없어요」 |
| `TeacherLogin.tsx` | 로그인 — 이메일과 비밀번호(`POST /api/teacher/login`, 성공하면 `/teacher`). 「처음 오셨거나 비밀번호를 잊으셨나요?」는 같은 화면에서 이메일만 받아 링크를 보낸다(`POST /api/teacher/link`). 보냈다는 안내는 등록 여부와 상관없이 같다(서버도 같은 응답) |
| `TeacherPassword.tsx` | 비밀번호 정하기와 바꾸기. 주소에 `?t=`가 있으면 메일 링크로 온 것 — 링크가 쓸 수 있는지 먼저 묻고(`GET /api/teacher/password`, 소진하지 않는다) 새 비밀번호를 받는다. 저장하면 바로 `/teacher`로 들어간다. `?t=`가 없으면 로그인한 선생님의 [비밀번호 바꾸기] — 지금 비밀번호를 한 번 더 받는다(`POST /api/teacher/password/change`). 쓸 수 없는 링크면 「로그인 화면으로 가기」 |
| `ui.tsx` | 로그인, 비밀번호 화면이 함께 쓰는 틀 `TeacherShell`(로고 머리, 제목, 안내)과 칸 모양 `inputCls`·`labelCls`, 「비밀번호 보기」(`ShowPassword`), 한글 입력 안내(`HangulHint` — 이메일·비밀번호 칸에 한글이 들어가면 「한/영 키를 눌러…」, 학교 컴퓨터에서 한글 자판이 켜진 채 치는 실수가 잦다) |

## 쓰기 편하게 한 것 (2026-11-29 점검)

- 로그인 화면을 이미 로그인한 채 열면(즐겨찾기) 바로 `/teacher`로 간다 — 반 목록을 한 번 물어 본다.
- 반이 여럿이면 마지막으로 본 반을 이 기기에 기억한다(localStorage `kodys.teacher.class`, 막힌 브라우저면 첫 반) — [검사 실시]로 나갔다
  다시 들어와도 그 반이 열린다.
- [기록지 인쇄]는 학급 조회가 1~2초 걸려 그동안 화면을 덮는다(다시 누르지 않게).
- 「처음 오셨거나…」를 보낸 뒤 안내에 「신청이 승인되기 전에는 메일이 가지 않아요.」 — 신청만 한 선생님이 메일을 기다리지 않게.
- 비밀번호 바꾸기를 로그인 없이(또는 3시간이 지나) 열고 저장하면 로그인 화면으로 보낸다.
- **로그인 3시간이 끝나는 시각에 스스로 로그인 화면으로 간다**(반 목록 응답의 `expiresAt`, 잠자기에서 깨면 탭으로 돌아올 때 확인) —
  [나가기]를 잊고 자리를 비운 교실 PC에 아동 결과가 열린 채 남지 않게. 반의 결과지 토큰도 그 시각에 끝난다.
- **한 탭에서 나가면 같은 기기의 다른 선생님 페이지 탭도 닫힌다**(localStorage `kodys.teacher.logout`의 storage 이벤트).
- [검사 실시]는 확인 창으로 먼저 알린다 — 이 기기가 학생 화면으로 바뀌고 선생님 페이지는 닫힌다, 다른 기기는 학급 코드로. 이 기기에
  멈춰 둔 검사가 있으면 시작 화면이 기억하는 학급 코드를 덮어쓰지 않는다(덮으면 「이어서 하기」 안내가 다른 반의 같은 번호를 가리킨다).
- 비밀번호 링크 확인이 연결·서버 오류로 실패하면 「다시 시도」 — 만료(410)일 때만 「링크를 쓸 수 없어요」.

## 지키는 것

- **아동 실명과 결과가 있는 화면을 학생 앞에 남기지 않는다** — 떠날 때는 로그아웃 뒤 `location.replace`, 뒤로 가기 캐시로 되살아나면
  새로고침. 출입증은 3시간이다(`lib/auth` `TEACHER_TTL_MS`).
- 화면은 서버 모듈을 값으로 import하지 않는다 — 반 목록 한 줄 타입 `TeacherClass`(`lib/teacher`)는 `import type`으로만 쓴다.
- 결과 표, 스캔본, 결과지 받기, 명단 관리는 여기서 다시 만들지 않고 `components/results/`를 선생님 모드로 쓴다
  ([results/README.md](../results/README.md) 「선생님 모드」).
