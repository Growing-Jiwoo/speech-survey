# scripts/guide-video/ — 이용 안내 영상 만들기

공개 페이지 `/guide`(`app/guide/page.tsx`)가 보여 주는 **소리 없는 자막 영상 두 편**을 만든다.
선생님들이 글로 된 안내를 잘 읽지 않으셔서 영상으로 보여 주자는 것은 담당자 제안(2026-12-13 사용자 전달),
형식(소리 없이 자막)·자리(`/guide`, 링크 네 곳)는 사용자 확정(2026-12-13 — 담당자 회신 아님)이다.

| 영상 | 파일 | 내용 |
|---|---|---|
| 선별검사 신청 방법 (`/guide#apply`) | `public/videos/apply.mp4` · `apply.jpg`(포스터) | 신청서(담임·학교·학년·반·성함·이메일) → 명단 파일 올리기 → 동의 → [신청하기] → 승인 메일 → [비밀번호 정하기] → 선생님 페이지 |
| 선생님 페이지 사용법 (`/guide#teacher`) | `public/videos/teacher.mp4` · `teacher.jpg` | 로그인 → 「검사 진행」 네 단계 → 학생별 결과·판정 걸러 보기 → 명단에서 빼기·학생 추가 → 받아쓰기 문항 → [사용법 영상]·[나가기] → [검사 실시]로 학생 화면 → 학생 PC에서 바로 시작하기(lidislab.com에서 학급 코드 — 선생님 페이지를 거치지 않는 길) |

**로컬 시험 스택의 실제 화면을 녹화한다** — 헤드리스 크롬(Chrome for Testing, CDP 스크린캐스트)으로 앱을 조작하며 프레임을 받고,
macOS AVFoundation(Swift)으로 H.264 MP4(1920×1080, 30fps)를 굽는다. 새 프로그램은 설치하지 않는다(ffmpeg 없음). 운영에는 닿지 않는다.

## 언제 다시 만드나

신청 화면(`/apply`), 선생님 페이지(`/teacher`), 승인 메일(`lib/mail.ts` `approvedMail`), 비밀번호 정하기·로그인 화면,
시작 화면(`/`)이 **눈에 띄게 바뀌었을 때** — 버튼 이름·자리·단계가 바뀌면 영상과 화면이 어긋난다. 자막의 버튼 이름은 화면 글자 그대로
`[ ]`에 적어 두었으므로 버튼 이름을 바꾸면 `scenes.mjs`의 자막과 선택자도 함께 고친다.
학기·양식이 바뀔 때도 다시 만든다 — 영상에 「2026학년도 2학기」와 2학기 양식(`KODYS-G1-S2`) 화면이 찍혀 있어, 새 1학기 양식이 들어오면 다시 찍는다.

## 어떻게

```bash
scripts/local-stack/up.sh && scripts/local-stack/app.sh start   # 앱을 고쳤으면 app.sh start를 다시(사본을 새로 빌드)
scripts/guide-video/make.sh            # 두 편 다(약 5분). 한 편만: make.sh apply / make.sh teacher
scripts/local-stack/down.sh
```

- **사전 점검** — `record.mjs`는 크롬을 띄우기 전에, `make.sh`는 시작할 때 한 번 `scenes.mjs`의 `preflight()`를 돈다. 로컬 게이트웨이(`127.0.0.1:54320/__local/health`)가 답하고,
  `scripts/local-stack/.env.local-stack`의 `FORMS_KEY`가 비어 있고(그 한 줄만 읽는다 — 값은 찍지 않는다), `localhost:3100`의 앱이 이 스크립트가 쓰는 로컬 DB를 읽을 때만 통과한다
  (임시 활성 학급 코드를 로컬 DB에 넣고 `/api/sessions/verify-code`에 물어 같은 학교 이름이 오는지 본다 — 임시 행은 곧 지운다).
  운영 env로 띄운 서버에는 신청 행·메일이 생기고, 진짜 문항이 있으면 승인 메일 프레임에 흐림 없이 찍혀 공개 저장소에 남기 때문에 통과하지 못하면 멈춘다. 점검만 하려면 `node scripts/guide-video/record.mjs check`(통과하면 `OK` 한 줄).
- `scenes.mjs`는 로컬 DB를 Homebrew Postgres 17의 `psql`(`/opt/homebrew/opt/postgresql@17/bin/psql`)로 만진다 — 로컬 스택 README와 같은 전제.
- `teacher`는 `apply`가 만든 가짜 선생님 계정(비밀번호까지 정한 것)을 쓴다 — 처음이거나 로컬 DB를 지웠으면 `apply`부터.
- `apply`는 시작할 때 가짜 선생님(`teacher@example.com`)의 로컬 행(세션·학급 코드·명단·계정·비밀번호 링크)을 지우고 새로 신청한다 — 몇 번이고 다시 돌려도 된다.
- 다시 찍다 `429`(공개 API의 메모리 레이트리밋)에 걸리면 `scripts/local-stack/app.sh stop && scripts/local-stack/app.sh start`.
- 녹화 프레임은 작업 폴더(`GUIDE_VIDEO_WORK`, 기본 `$TMPDIR/guide-video`)에 남는다. 다 되면 지워도 된다.
- 다 만든 뒤 `swift scripts/guide-video/thumb.swift public/videos/<이름>.mp4 <초> <out.jpg>`로 몇 장면을 뽑아 눈으로 본다 —
  자막이 화면과 맞는지, `localhost`·실제 학교 이름이 없는지.

## 무엇이 가짜인가

| 보이는 것 | 어디서 |
|---|---|
| 학교 「예시초등학교」 | 녹화 브라우저 안에서만 학교 목록 응답(`/schools/<지역>.json`)을 이 학교 하나로 바꿔 끼운다(`scenes.mjs` `fakeSchool`) — **실제 학교 이름이 한 글자도 찍히지 않게**. 지역 목록(교육청 이름·학교 수)은 그대로 |
| 선생님 김선생 · `teacher@example.com` | `scenes.mjs`의 `T` |
| 학생 다섯 명 | `roster.csv`(가상 인물) |
| 결과 목록의 점수·판정 | `teacher` 녹화 전에 로컬 DB에 넣는 가짜 채점 결과(`scenes.mjs` `fakeResults` — 양호·주의·위험 한 명씩, 스캔본 기다림 한 명, 검사 전 한 명). 1학년 2학기 양식(`KODYS-G1-S2`)의 문항 코드로 넣는다 — 양식 코드가 바뀌면 함께 고친다 |
| 받아쓰기 문항 | 로컬 스택은 `FORMS_KEY`가 비어 **가짜 문항**이고, 녹화에서는 문항 목록을 흐리게 한다 |
| 승인 메일 | 로컬 관리자 API로 승인(화면 밖)해 가짜 메일함(`/__local/mails`)에 쌓인 메일을 받은편지함 모양 틀에 넣어 보인다 |

**화면 표시 바꾸기** — 화면 글자의 `http://localhost:3100`·`localhost:3100`은 녹화 표시에서만 `lidislab.com`으로 바꾼다(`record.mjs` `REPLACE`,
메일은 그리기 전에 바꾼다). 앱은 그대로다.

**누르지 않는 버튼** — 인쇄·내려받기·올리기·새 탭·데이터를 바꾸는 버튼([기록지 인쇄]·[스캔본 올리기]·[결과지 받기]·[PDF 받기]·
[명단에서 빼기]·[학생 추가] 등)은 빨간 테두리로 가리키기만 한다(`mark`). 누르는 것은 화면 안 창을 여닫는 것과 [검사 실시] →
[이 기기에서 시작](이 브라우저의 로그아웃과 시작 화면 이동뿐)이다.

## 크기

한 편 **20MB 이하**(저장소에 커밋하고 Vercel이 정적 파일로 내려보낸다). 지금은 평균 1Mbps로 한 편 10~15MB다.
넘으면 `make.sh`가 멈춘다 — `BITRATE=700000 scripts/guide-video/make.sh teacher`처럼 낮춰 다시 만든다.

## 파일

| 파일 | 내용 |
|---|---|
| `make.sh` | 사전 점검(`record.mjs check`) → 녹화 → 굽기 → 크기 확인 → `public/videos/`로 복사 → 포스터(1.2초 장면 = 제목 카드) |
| `record.mjs` | 사전 점검 뒤 헤드리스 크롬을 띄워(창 960×540 CSS 화소 × 2배 = 1920×1080) 장면을 돌리며 스크린캐스트 프레임과 시각표(`frames.json`)를 남긴다. 자막 막대·누른 자리 고리·가리키는 테두리·제목 카드·글자 바꾸기는 녹화 브라우저에만 얹는다. 자막 글자는 24px(영상에서 48px — `/guide`의 작은 플레이어로 봐도 읽히게), 한 장이 떠 있는 시간은 글자 수로 정한 최소값(`readMs` — 1초에 7.5자 안쪽, 짧아도 2.6초)보다 짧게 두지 않는다. 가리키는 대상이 화면 아래쪽이면 자막을 위로 올려 버튼을 가리지 않는다 |
| `scenes.mjs` | 두 영상의 흐름과 자막(해요체, 두 줄 이하, 버튼 이름은 화면 글자 그대로), 가짜 학교·가짜 결과·로컬 승인·사전 점검(`preflight`) |
| `encode.swift` | 프레임 + 시각표 → 30fps H.264 MP4(`BITRATE`, 기본 1000000 — `teacher`는 3분 39초라 기본값이면 20MB를 넘어 `BITRATE=850000`으로 굽는다). 스크린캐스트는 화면이 바뀔 때만 프레임을 보내므로 멈춘 구간은 앞 프레임을 되풀이한다 |
| `thumb.swift` | MP4의 한 장면 → JPEG(포스터·눈으로 확인) |
| `roster.csv` | 신청 영상에서 올리는 가상 학급 명단 |

로컬 DB를 만지는 SQL은 로컬 시험 스택의 Postgres(127.0.0.1:54329)에만 붙는다 — 운영 주소는 이 폴더 어디에도 없다.
