# 담당자 12/13 연락 세 건 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 받아쓰기 학년 표기를 「2학년」으로, 시작 화면 선생님 페이지 안내를 블록으로 바꾸고, 신청·선생님 페이지 안내 영상 두 편과 안내 페이지 `/guide`를 만든다.

**Architecture:** 표기는 `lib/format.ts` 두 함수만 바꾸면 화면·PDF·파일 이름·승인 안내가 함께 바뀐다. 블록은 `app/page.tsx` 폼 아래 줄 글을 `card` 섹션으로 바꾼다. 영상은 로컬 시험 스택을 헤드리스 크롬(CDP)으로 조작·녹화(`scripts/guide-video/record.mjs`)하고 Swift(AVFoundation)로 MP4를 구워(`encode.swift`) `public/videos/`에 두며, 공개 페이지 `/guide`와 링크 네 곳이 그리로 건다.

**Tech Stack:** Next.js 16(App Router) · TypeScript · Tailwind · vitest(node) · Node 22(내장 WebSocket·fetch) · Chrome for Testing(Playwright 캐시) · Swift 스크립트(AVFoundation·CoreImage)

**Spec:** [specs/2026-12-13-coordinator-1213-followups-design.md](../specs/2026-12-13-coordinator-1213-followups-design.md)

## Global Constraints

- 주석·문서는 한국어. 규칙의 출처를 적는다(CLAUDE.md 1절) — 이번 근거는 `담당자 요청(2026-12-13 사용자 전달)`(표기), `담당자 제안(2026-12-13 사용자 전달)`(블록·영상), `사용자 확정(2026-12-13)`(개발 판단 — 담당자 회신 아님을 적는다). 근거 없이 `담당자 확정`을 붙이지 않는다.
- 코드를 고치면 같은 커밋에서 그 폴더 README·주석도 고친다(CLAUDE.md 3절).
- 끝내기 전 `npm run typecheck && npm run lint && npm test && npm run build` 전부 통과. 빌드가 `next-env.d.ts`를 바꾸면 `git checkout next-env.d.ts`.
- **구현 서브에이전트는 커밋·push하지 않는다** — 오케스트레이터가 diff를 검토하고 Task마다 커밋한다. `git add -A`·`git add .` 금지(루트의 `11월_요청_반영.pdf`는 추적하지 않는 파일).
- 운영 `.env.local`을 읽지 않는다. 운영(lidislab.com)에 시험 데이터를 넣지 않는다 — 화면 확인은 로컬 시험 스택(`scripts/local-stack/README.md`: `up.sh` → `app.sh start` → http://localhost:3100, 끝나면 `down.sh`).
- 실제 검사 문항을 평문으로 쓰지 않는다(CLAUDE.md 2절). 로컬 스택은 `FORMS_KEY` 없이 돌아 가짜 문항만 보인다.
- `app/zz-preview/`(git 제외 로컬 하네스)는 작업 동안 저장소 밖에 치워 두었다 — 찾거나 되살리지 않는다(오케스트레이터가 마지막에 되돌린다).
- 새 프로그램·의존성을 설치하지 않는다(brew·npm install 금지). 영상 인코딩은 Swift(`/usr/bin/swift`), 브라우저는 `~/Library/Caches/ms-playwright/chromium-1234`의 Chrome for Testing.
- 브랜치 `feat/coordinator-1213-followups`. push·PR은 오케스트레이터가 한다 — **머지하지 않는다**.

## 작업 배분 — Task별 모델·effort 평가

| Task | 하는 일 | 난도·위험 | 모델 | effort | 근거 |
|---|---|---|---|---|---|
| 1 | 학년 표기 「2학년」 | 낮음 — 문자열 2곳, 테스트 3곳, 문서 3곳. 정답이 이 문서에 다 있다 | Sonnet | low | 판단할 것이 없고 바꿀 자리가 정해져 있다 |
| 2 | 시작 화면 「선생님 페이지」 블록 | 낮음~중간 — 블록 하나와 문서 5곳, 로컬 화면 캡처로 확인 | Sonnet | medium | 화면 확인과 문서 동기화에 약간의 판단 |
| 3 | 안내 페이지 `/guide`와 링크 네 곳 | 중간 — 새 라우트, 승인 안내 3채널 일치(테스트가 대조), 문서 여러 곳 | Sonnet | high | 파일이 많고 채널 일치 규칙을 놓치기 쉽다 |
| 4 | 안내 영상 두 편 제작 | 높음 — 화면 흐름 탐색, 선택자 조정, 녹화·인코딩 실패 지점이 많고 결과를 눈으로 판정해야 한다 | Opus | high | 긴 자율 작업, 시행착오와 판단이 가장 많다 |
| 5 | 독립 검토(전체 diff) | 중간 — 회귀·CLAUDE.md 규칙·문구 | Opus | medium | 구현과 다른 눈. 결론만 받는다 |
| 6 | 마무리 검증·PR | — | 오케스트레이터 | — | 커밋·push·PR은 직접 한다 |

순서: 1 → 2 → 3 → 4 → 5 → 6. 영상(4)은 1~3이 끝난 화면을 찍어야 해서 마지막 구현이다. 같은 파일(README.md, docs/qa)을 여러 Task가 고치므로 병렬로 돌리지 않는다.

## 화면 확인 도구(커밋하지 않음)

Task 2·3이 로컬 화면을 찍을 때 쓴다. 임시 폴더에 `snap.mjs`로 저장해 `node snap.mjs <url> <out.png> [폭] [높이] [찍기 전 JS]`.
선생님 페이지는 환경변수 `TEACHER_TOKEN`에 로그인 쿠키를 넣는다:
`curl -s -c /tmp/cj -H 'Content-Type: application/json' -d '{"email":"teacher@local.test","password":"local-teacher-pass"}' http://localhost:3100/api/teacher/login >/dev/null; export TEACHER_TOKEN=$(awk '$6=="teacher_token"{print $7}' /tmp/cj)`
(그 계정이 없으면 http://localhost:3100/teacher/login 「처음 오셨거나…」로 링크를 받아 — 가짜 메일함 `curl -s http://127.0.0.1:54320/__local/mails` — 비밀번호를 정한다.)

```js
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [,, url, out, w = '1280', h = '900', js = ''] = process.argv
const CHROME = process.env.CHROME || `${os.homedir()}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'))
const port = 9400 + Math.floor(Math.random() * 400)
const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
let list; for (let i = 0; i < 75; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.length) break } catch { /* 아직 */ } await sleep(200) }
const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r))
let id = 0; const pend = new Map()
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id) } }
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 2, mobile: false })
if (process.env.TEACHER_TOKEN) { await send('Network.enable'); await send('Network.setCookie', { name: 'teacher_token', value: process.env.TEACHER_TOKEN, domain: 'localhost', path: '/', httpOnly: true }) }
await send('Page.navigate', { url }); await sleep(2500)
if (js) { await send('Runtime.evaluate', { expression: js, awaitPromise: true }); await sleep(1200) }
const { cssContentSize: s } = await send('Page.getLayoutMetrics')
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: +w, height: Math.ceil(s.height), scale: 1 } })
fs.writeFileSync(out, Buffer.from(shot.data, 'base64')); ws.close(); proc.kill(); fs.rmSync(prof, { recursive: true, force: true }); console.log('saved', out)
```

---

### Task 1: 받아쓰기 학년 표기 「2학년」

**Files:**
- Modify: `lib/format.ts:215-226`(`writingNoticeLead`, `dictationGradeLabel`), `lib/format.ts:277`(주석)
- Test: `tests/dictation.test.ts`, `tests/format.test.ts:160`, `tests/mail.test.ts:293`
- Docs: `README.md:314`, `lib/README.md:67`, `docs/qa/2026-10-22-full-e2e.md:710`(V31)

**Interfaces:**
- Consumes: 없음
- Produces: `dictationGradeLabel(g: 1 | 2): string`이 `'1학년' | '2학년'`, `dictationSetLabel({grade, semester})`가 `'2학년 2학기'` 꼴. `writingNoticeLead(w, { withGrade: true })`의 문장 쓰기 머리가 `'2학년 반의 '`.

- [ ] **Step 1: 실패하는 테스트 쓰기**

`tests/dictation.test.ts` 18행의 import를 바꾼다:
```ts
import { dictationSetLabel, termOf } from '@/lib/format'
```
파일 끝에 붙인다:
```ts
describe('받아쓰기 문항 이름 — 담당자 요청(2026-12-13 사용자 전달): 「2학년 이상」이 아니라 「2학년」', () => {
  it('학년·학기를 「N학년 N학기」로 적는다 — 2학년용 양식(3학년 이상 반도 쓴다)도 「2학년」', () => {
    expect(dictationSetLabel({ grade: 1, semester: 2 })).toBe('1학년 2학기')
    expect(dictationSetLabel({ grade: 2, semester: 2 })).toBe('2학년 2학기')
    expect(dictationSetLabel({ grade: 2, semester: 1 })).not.toContain('이상')
  })
})
```
`tests/format.test.ts:160`의 `'2학년 이상 반의 받아쓰기는 아래 문장으로'` → `'2학년 반의 받아쓰기는 아래 문장으로'`.
`tests/mail.test.ts:293`의 `'2학년 이상 반의 받아쓰기'` → `'2학년 반의 받아쓰기'`.

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/dictation.test.ts tests/format.test.ts tests/mail.test.ts`
Expected: FAIL 3건(`'2학년 이상 2학기'`를 받음, `'2학년 반의'`가 없음 ×2)

- [ ] **Step 3: 구현**

`lib/format.ts` — 찾을 것:
```ts
  // 반이 여럿(기초학습 담당)이고 쓰기 과제가 둘이면 어느 반의 문항인지 앞에 적는다 — 낱말 쓰기는 1학년, 문장 쓰기는 2학년 이상(3학년 이상은 2학년 양식)
  const who = withGrade ? (w.kind === 'word' ? '1학년 반의 ' : '2학년 이상 반의 ') : ''
```
바꿀 것:
```ts
  // 반이 여럿(기초학습 담당)이고 쓰기 과제가 둘이면 어느 반의 문항인지 앞에 적는다 — 낱말 쓰기는 1학년, 문장 쓰기는 2학년.
  // 3학년 이상 반도 2학년 양식이지만 「2학년 이상」이 아니라 「2학년」으로 적는다 — 선생님 페이지 표기(dictationGradeLabel)와 같은 이유
  // (담당자 요청 2026-12-13 사용자 전달: 3학년 이상 신청은 되도록 받지 않는다). 메일에도 적용한 것은 사용자 확정(같은 날) — 담당자 회신 아님
  const who = withGrade ? (w.kind === 'word' ? '1학년 반의 ' : '2학년 반의 ') : ''
```
찾을 것:
```ts
/** 선생님 페이지 「받아쓰기 문항」의 학년 표기 — 문항 양식은 1학년용과 2학년용뿐이고 2학년용은 3학년 이상 반도 쓴다(lib/dictation) */
export const dictationGradeLabel = (g: 1 | 2) => (g === 1 ? '1학년' : '2학년 이상')
```
바꿀 것:
```ts
/** 선생님 페이지 「받아쓰기 문항」의 학년 표기 — 문항 양식은 1학년용과 2학년용뿐이고 2학년용은 3학년 이상 반도 쓴다(lib/dictation).
 *  그래도 「2학년 이상」이 아니라 「2학년」으로 적는다 — 담당자 요청(2026-12-13 사용자 전달): 3학년 이상 신청은 되도록 받지 않고,
 *  하겠다고 하면 안내만 한다(종전 「2학년 이상」, 2026-12-11). 단추·목록 머리·PDF 제목·파일 이름이 이 값을 쓴다 */
export const dictationGradeLabel = (g: 1 | 2) => `${g}학년`
```
찾을 것: `    // 쓰기 과제가 둘이면(1학년 반과 2학년 이상 반) 문항을 과제마다` → 바꿀 것: `    // 쓰기 과제가 둘이면(1학년 반과 2학년 반) 문항을 과제마다`

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/dictation.test.ts tests/format.test.ts tests/mail.test.ts`
Expected: PASS

- [ ] **Step 5: 문서**

- `README.md:314` 「1학년 반의」, 「2학년 이상 반의」를 앞에 적는다 → 「1학년 반의」, 「2학년 반의」를 앞에 적는다 — 3학년 이상 반도 「2학년」(담당자 요청 2026-12-13 사용자 전달, 종전 「2학년 이상」)
- `lib/README.md:67` `writingNoticeLead`(`withGrade`면 「1학년 반의」, 「2학년 이상 반의」 → `withGrade`면 「1학년 반의」, 「2학년 반의」. 같은 행이나 바로 다음 행에 `dictationGradeLabel`이 있으면 「2학년 이상」 표기를 「2학년」(담당자 요청 2026-12-13 사용자 전달)으로.
- `docs/qa/2026-10-22-full-e2e.md:710` V31 기대 칸: 「1학년 반과 2학년 반이 섞이면 「1학년 반의 받아쓰기…」·「2학년 반의 받아쓰기…」(2026-12-13 「2학년 이상」→「2학년」)」 — 결과 칸은 그대로 둔다.
- `grep -rn "2학년 이상" README.md lib components app docs/qa` — 남는 것은 담당자 원문 인용(`README.md:53`, `lib/forms/index.ts:147`)과 「3학년 이상」 설명뿐이어야 한다.

- [ ] **Step 6: 전체 검사**

Run: `npm run typecheck && npm run lint && npm test && npm run build && git checkout next-env.d.ts 2>/dev/null; git status --short`
Expected: 네 가지 통과. 바뀐 파일은 `lib/format.ts`, 테스트 3개, 문서 3개뿐.

- [ ] **Step 7: (오케스트레이터) 커밋** — `fix(teacher): 받아쓰기 문항 학년 표기를 「2학년」으로`

---

### Task 2: 시작 화면 「선생님 페이지」 블록

**Files:**
- Modify: `app/page.tsx:18-19`(머리 주석), `app/page.tsx:626-631`(줄 글 → 블록)
- Docs: `README.md:14`, `app/README.md:24-27`, `components/start/README.md:3-4`, `docs/qa/2026-10-22-full-e2e.md:700`(V21)

**Interfaces:**
- Consumes: 없음
- Produces: 시작 화면 폼 아래 `<section aria-labelledby="teacher-block-title">`. Task 3이 이 섹션의 [선생님 페이지로 가기] 아래에 「사용법 영상 보기」 링크를 넣는다.

- [ ] **Step 1: 블록으로 바꾸기**

`app/page.tsx` — 찾을 것:
```tsx
      {/* 선생님용 일(기록지 인쇄·스캔본 올리기·결과지 받기·명단 관리)은 선생님 페이지에서 한다(체크리스트 3.16). 아동 앞 공용 기기라
          여기서는 그리로 가는 길만 둔다 — 들어가려면 선생님 이메일과 비밀번호가 필요하다 */}
      <p className="mt-6 text-center text-[13px] text-ink-soft">
        기록지 인쇄, 스캔본 올리기, 결과지 받기는{' '}
        <a href="/teacher/login" className="font-bold text-blue underline underline-offset-2">선생님 페이지</a>에서 해요.
      </p>
```
바꿀 것:
```tsx
      {/* 선생님용 일(기록지 인쇄·스캔본 올리기·결과지 받기·명단 관리·받아쓰기 문항)은 선생님 페이지에서 한다(체크리스트 3.16). 아동 앞
          공용 기기라 여기서는 그리로 가는 길만 둔다 — 들어가려면 선생님 이메일과 비밀번호가 필요하다.
          한 줄 링크였던 것을 블록으로 바꿨다 — 담당자 제안(2026-12-13 사용자 전달), 사용자 확정(같은 날). 단추는 회색(btn-ghost)이다:
          이 화면의 주 동작은 [확인](학생 검사)이라 선생님 쪽 길이 그것과 겨루지 않게 한다. 학급 코드 입력은 그대로 둔다 — 학급 태블릿처럼
          선생님이 로그인하지 않는 기기는 코드로 들어온다(docs/superpowers/specs/2026-12-13-coordinator-1213-followups-design.md 2절) */}
      <section aria-labelledby="teacher-block-title" className="card mt-6 w-full p-5">
        <h2 id="teacher-block-title" className={blockTitleCls}>선생님 페이지</h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-ink-soft">
          기록지 인쇄, 스캔본 올리기, 결과지 받기, 받아쓰기 문항은 선생님 페이지에서 해요.
        </p>
        <a href="/teacher/login" className="btn-ghost mt-3 h-12 w-full">선생님 페이지로 가기</a>
      </section>
```
`app/page.tsx:18-19` 머리 주석의 「이 화면에는 그리로 가는 안내 한 줄만 둔다.」 → 「이 화면에는 그리로 가는 「선생님 페이지」 블록 하나만 둔다(한 줄 링크였다가 2026-12-13 블록으로 — 담당자 제안, 사용자 확정).」

- [ ] **Step 2: 로컬 화면 확인**

Run: `scripts/local-stack/up.sh && scripts/local-stack/app.sh start` 후 `node snap.mjs http://localhost:3100 /tmp/start-code.png 480 900` 과
`node snap.mjs http://localhost:3100 /tmp/start-roster.png 480 900 "(async()=>{const i=document.querySelector('#code');const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(i,'TEST23');i.dispatchEvent(new Event('input',{bubbles:true}));i.form.requestSubmit()})()"`
Expected: 두 캡처 모두 폼 아래에 「선생님 페이지」 블록(머리·한 줄·회색 [선생님 페이지로 가기]), 블록 폭이 위 블록들과 같다. 이미지를 Read로 열어 눈으로 본다.

- [ ] **Step 3: 문서**

- `README.md:14` 「그 아래는 「기록지 인쇄, 스캔본 올리기, 결과지 받기는 선생님 페이지에서 해요」 한 줄뿐이다」 → 「그 아래는 「선생님 페이지」 블록 하나뿐이다(한 줄 링크였던 것을 2026-12-13 블록으로 — 담당자 제안, 사용자 확정)」
- `app/README.md:24-27` 「그 아래에는 「기록지 인쇄, 스캔본 올리기, 결과지 받기는 선생님 페이지에서 해요」 한 줄(/teacher/login으로 가는 링크)만 둔다」 → 「그 아래에는 「선생님 페이지」 블록(/teacher/login으로 가는 [선생님 페이지로 가기], 2026-12-13 한 줄 링크에서 블록으로 — 담당자 제안, 사용자 확정)만 둔다」
- `components/start/README.md` 「(선생님 페이지 안내 한 줄만 남았다)」 → 「(선생님 페이지로 가는 블록 하나만 남았다)」
- `docs/qa/2026-10-22-full-e2e.md:700` V21 기대 칸의 「「기록지 인쇄, 스캔본 올리기, 결과지 받기는 선생님 페이지에서 해요.」 링크」 → 「「선생님 페이지」 블록([선생님 페이지로 가기] → /teacher/login, 2026-12-13)」. 행 머리에 🔁, 결과 칸은 비운다.

- [ ] **Step 4: 전체 검사**

Run: `npm run typecheck && npm run lint && npm test && npm run build && git checkout next-env.d.ts 2>/dev/null; git status --short`
Expected: 통과. 바뀐 파일은 `app/page.tsx`와 문서 4개.

- [ ] **Step 5: (오케스트레이터) 커밋** — `feat(start): 시작 화면 선생님 페이지 안내를 블록으로`

---

### Task 3: 안내 페이지 `/guide`와 링크 네 곳

**Files:**
- Create: `app/guide/page.tsx`
- Modify: `app/apply/page.tsx:133-136` 다음, `components/teacher/TeacherHome.tsx:3`(주석)·`:135-137`, `app/page.tsx`(Task 2 블록), `lib/format.ts`(새 조각 + `approvalNoticeText`), `lib/mail.ts:10`·`:206-207` 다음
- Test: `tests/mail.test.ts`(두 채널 describe에 한 건)
- Docs: `README.md`(화면 흐름 표에 `/guide` 행, 승인 안내 설명), `app/README.md`, `lib/README.md`(`format.ts`·`mail.ts` 행), `components/teacher/README.md`, `docs/qa/2026-10-22-full-e2e.md`(새 행)

**Interfaces:**
- Consumes: Task 2의 `<section aria-labelledby="teacher-block-title">`
- Produces: 라우트 `/guide`(절 id `apply`·`teacher`), 영상 경로 `/videos/apply.mp4`·`/videos/apply.jpg`·`/videos/teacher.mp4`·`/videos/teacher.jpg`(Task 4가 만든다), `lib/format.ts`의 `GUIDE_LEAD: string`·`guideUrl(surveyUrl: string): string`

- [ ] **Step 1: 실패하는 테스트**

`tests/mail.test.ts`의 `describe('승인 안내 두 채널(approvedMail ↔ approvalNoticeText)'` 안, 「두 채널 모두 「검사 진행」 4단계를…」 it 다음에:
```ts
  it('두 채널 모두 선생님 페이지 사용법 영상 주소를 싣는다 — 담당자 제안(2026-12-13 사용자 전달)', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).toContain('선생님 페이지 사용법은 영상으로도 보실 수 있습니다:')
      expect(out).toContain('https://x.test/guide#teacher')
    }
  })
```
Run: `npx vitest run tests/mail.test.ts` → Expected: FAIL 1건

- [ ] **Step 2: 승인 안내 조각**

`lib/format.ts` — `export const directStartLine = …` 줄 바로 아래에:
```ts

/** 사용법 영상 줄 — 승인 안내 3채널(메일 HTML·평문·관리자 복사)이 함께 쓴다. 담당자 제안(2026-12-13 사용자 전달) 안내 영상을 승인
 *  안내에도 건다(사용자 확정 2026-12-13 — 담당자 회신 아님). 받는 분은 신청을 마쳤으니 선생님 페이지 사용법 절(#teacher)로 보낸다 */
export const GUIDE_LEAD = '선생님 페이지 사용법은 영상으로도 보실 수 있습니다:'
export const guideUrl = (surveyUrl: string) => `${surveyUrl}/guide#teacher`
```
`approvalNoticeText` — 찾을 것:
```ts
    `선생님 페이지: ${v.surveyUrl}/teacher`,
    loginLine(),
```
바꿀 것:
```ts
    `선생님 페이지: ${v.surveyUrl}/teacher`,
    loginLine(),
    `${GUIDE_LEAD} ${guideUrl(v.surveyUrl)}`,
```
`lib/mail.ts:10` import 목록에 `GUIDE_LEAD`, `guideUrl`을 넣는다(알파벳 순 유지: `GUIDE_LEAD, OTHER_LINES, WRITING_PREVIEW_TITLE, classesPhrase, directStartLine, gradeClassLabel, guideUrl, loginLine, …`).
`approvedMail` — 찾을 것:
```ts
      <p style="margin:4px 0 0;font-size:13px;color:${C.mute}">선생님 페이지 주소
        <a target="_blank" rel="noopener noreferrer" href="${escapeHtml(teacherUrl)}" style="color:${C.blue};word-break:break-all">${escapeHtml(teacherUrl)}</a></p>
```
바로 아래에:
```ts
      <p style="margin:4px 0 0;font-size:13px;color:${C.mute}">${escapeHtml(GUIDE_LEAD)}
        <a target="_blank" rel="noopener noreferrer" href="${escapeHtml(guideUrl(v.surveyUrl))}" style="color:${C.blue};word-break:break-all">${escapeHtml(guideUrl(v.surveyUrl))}</a></p>
```
Run: `npx vitest run tests/mail.test.ts tests/format.test.ts` → Expected: PASS(「-다」체 검사 포함)

- [ ] **Step 3: 안내 페이지**

Create `app/guide/page.tsx`:
```tsx
// /guide — 이용 안내 영상(공개, 로그인 없음). 담당자 제안(2026-12-13 사용자 전달 — 선생님들이 글을 잘 읽지 않으셔서 영상으로),
// 사용자 확정(같은 날). 영상은 public/videos/ — scripts/guide-video가 로컬 시험 스택을 녹화해 만든다(가짜 데이터, 소리 없이 자막).
// 신청 화면 · 선생님 페이지 머리 · 시작 화면 「선생님 페이지」 블록 · 승인 안내가 #apply · #teacher로 건다(모두 새 탭).
import type { Metadata } from 'next'
import { Blip } from '@/components/Blip'

export const metadata: Metadata = { title: '이용 안내 영상' }

const VIDEOS = [
  { id: 'apply', title: '선별검사 신청 방법', src: '/videos/apply.mp4', poster: '/videos/apply.jpg',
    desc: '신청서를 쓰고 명단을 올린 뒤, 승인 메일로 비밀번호를 정해 선생님 페이지에 들어가기까지예요.' },
  { id: 'teacher', title: '선생님 페이지 사용법', src: '/videos/teacher.mp4', poster: '/videos/teacher.jpg',
    desc: '기록지 인쇄부터 검사 실시, 스캔본 올리기, 결과지 받기, 받아쓰기 문항까지예요.' },
] as const

export default function GuidePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 pb-10 pt-8 sm:px-6">
      <header className="flex items-center gap-2">
        <Blip variant="logo" className="h-8 w-8" />
        <span className="text-sm font-bold text-ink-soft">KODYS 읽기 선별검사</span>
      </header>
      <h1 className="mt-8 text-2xl font-bold">이용 안내 영상</h1>
      <p className="mt-2 text-sm text-ink-soft">소리 없이 자막으로 안내해요.</p>
      {VIDEOS.map(v => (
        <section key={v.id} id={v.id} aria-labelledby={`${v.id}-title`} className="card mt-6 scroll-mt-6 p-5">
          <h2 id={`${v.id}-title`} className="text-[17px] font-bold">{v.title}</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{v.desc}</p>
          <video className="mt-4 w-full rounded-xl border border-line bg-well" src={v.src} poster={v.poster}
            controls preload="metadata" playsInline />
        </section>
      ))}
      <nav aria-label="바로 가기" className="mt-6 flex flex-wrap gap-2">
        <a href="/apply" className="btn-ghost h-11 px-4 text-[14px]">신청하러 가기</a>
        <a href="/teacher/login" className="btn-ghost h-11 px-4 text-[14px]">선생님 페이지로 가기</a>
      </nav>
    </main>
  )
}
```
(`Blip`이 서버 컴포넌트에서 import되지 않으면 — 'use client' 여부와 상관없이 import는 된다 — 빌드 오류 문구대로 고친다. 루트 layout의 title 템플릿이 있으면 그대로 따른다.)

- [ ] **Step 4: 링크 세 곳**

`app/apply/page.tsx` — 찾을 것:
```tsx
        아래 정보를 채워 주시면 담당자가 확인한 뒤<br />
        학급 코드와 실시 방법을 메일로 보내드려요.
      </p>
```
바로 아래에:
```tsx
      {/* 신청 방법 영상 — 담당자 제안(2026-12-13 사용자 전달), 사용자 확정(같은 날). 새 탭: 쓰던 신청서를 잃지 않게 */}
      <a href="/guide#apply" target="_blank" rel="noopener noreferrer"
        className="mt-2 self-center text-[13px] font-bold text-blue underline underline-offset-2">신청 방법 영상 보기</a>
```
`components/teacher/TeacherHome.tsx` — 찾을 것:
```tsx
          <Link href="/teacher/password" className="rounded-lg px-2.5 py-2 text-[13px] font-bold text-ink-soft transition hover:bg-white">비밀번호 바꾸기</Link>
```
바로 위에:
```tsx
          {/* 사용법 영상 — 담당자 제안(2026-12-13 사용자 전달), 사용자 확정(같은 날). 새 탭: 이 화면(로그인 3시간)을 떠나지 않게 */}
          <a href="/guide#teacher" target="_blank" rel="noopener noreferrer" className="rounded-lg px-2.5 py-2 text-[13px] font-bold text-ink-soft transition hover:bg-white">사용법 영상</a>
```
같은 파일 3행 머리 주석 「머리: 로고 + [비밀번호 바꾸기] · [나가기]」 → 「머리: 로고 + 「사용법 영상」(새 탭 /guide#teacher) · [비밀번호 바꾸기] · [나가기]」.
`app/page.tsx`(Task 2 블록) — 찾을 것:
```tsx
        <a href="/teacher/login" className="btn-ghost mt-3 h-12 w-full">선생님 페이지로 가기</a>
```
바로 아래에:
```tsx
        <a href="/guide#teacher" target="_blank" rel="noopener noreferrer"
          className="mt-2.5 block text-center text-[13px] font-bold text-blue underline underline-offset-2">사용법 영상 보기</a>
```

- [ ] **Step 5: 로컬 화면 확인**

`scripts/local-stack/app.sh start` 후 `snap.mjs`로 `http://localhost:3100/guide`(영상 파일은 Task 4에서 생기므로 비어 있어도 된다 — 레이아웃만), `/apply` 머리, `/teacher`(TEACHER_TOKEN) 머리, `/` 블록을 찍어 눈으로 본다. `/guide`의 CSP 위반이 없는지: 찍기 전 JS에 `window.__v=[];document.addEventListener('securitypolicyviolation',e=>__v.push(e.violatedDirective))`를 넣지 말고, 대신 `curl -sI http://localhost:3100/guide | grep -i content-security` 로 `media-src 'self'`가 있는지 본다.

- [ ] **Step 6: 문서**

- `README.md` 화면 흐름 표 `/apply` 행 위에:
  `| \`/guide\` | 공개(교사) | 이용 안내 영상 두 편 — 신청 방법(\`#apply\`)·선생님 페이지 사용법(\`#teacher\`). 신청 화면, 선생님 페이지 머리, 시작 화면 「선생님 페이지」 블록, 승인 안내(메일·평문·복사)가 새 탭으로 건다. 영상은 \`public/videos/\`, 만드는 법은 \`scripts/guide-video/README.md\`(담당자 제안 2026-12-13 사용자 전달, 형식·자리는 사용자 확정) |`
- `README.md`의 승인 안내 설명(314행 근처 「선생님 페이지」 절)에 「선생님 페이지 주소 아래 사용법 영상 한 줄(`GUIDE_LEAD`, `/guide#teacher`)」을 덧붙인다.
- `app/README.md` 교사 흐름에 `/guide` 한 줄.
- `lib/README.md` `format.ts` 행에 `GUIDE_LEAD`·`guideUrl`(승인 안내 3채널 공용, 2026-12-13), `mail.ts` 행에 사용법 영상 줄.
- `components/teacher/README.md` 머리 설명에 「사용법 영상」.
- `docs/qa/2026-10-22-full-e2e.md` 선생님 페이지 절(V행) 끝 다음 번호로 🆕 행 넷: `/guide` 두 영상 재생 · 신청 화면 「신청 방법 영상 보기」(새 탭) · 선생님 페이지 「사용법 영상」(새 탭) · 시작 화면 블록 「사용법 영상 보기」 · 승인 메일·복사 문구의 사용법 영상 줄(행은 넷이 되게 묶는다). 결과 칸은 비운다.

- [ ] **Step 7: 전체 검사**

Run: `npm run typecheck && npm run lint && npm test && npm run build && git checkout next-env.d.ts 2>/dev/null; git status --short`
Expected: 통과. 빌드 출력의 라우트 목록에 `/guide`, 「ƒ Proxy」가 남아 있다.

- [ ] **Step 8: (오케스트레이터) 커밋** — `feat(guide): 이용 안내 영상 페이지와 신청·선생님 페이지·승인 안내 링크`

---

### Task 4: 안내 영상 두 편

**Files:**
- Create: `scripts/guide-video/record.mjs`, `scripts/guide-video/scenes.mjs`, `scripts/guide-video/encode.swift`, `scripts/guide-video/thumb.swift`, `scripts/guide-video/make.sh`, `scripts/guide-video/roster.csv`, `scripts/guide-video/README.md`
- Create(산출물): `public/videos/apply.mp4`, `public/videos/apply.jpg`, `public/videos/teacher.mp4`, `public/videos/teacher.jpg`
- Docs: `scripts/README.md`(guide-video 행)

**Interfaces:**
- Consumes: Task 1~3이 끝난 화면(로컬 스택 `app.sh start`로 다시 빌드), `/guide`가 읽는 네 파일 경로
- Produces: 위 네 파일(MP4 H.264 1920×1080 30fps, 한 편 20MB 이하 / JPEG 포스터)

**원칙(스펙 3절)**: 가짜 데이터만, 실제 학교 이름·`localhost` 노출 없음, 자막은 해요체 두 줄 이하·버튼 이름은 화면 글자 그대로. 운영에 닿지 않는다(로컬 스택만). 프로그램을 새로 설치하지 않는다.
아래 `scenes.mjs`의 선택자·흐름은 **첫 초안**이다 — 화면을 실제로 돌려 보며 맞춘다(자막 문구는 화면과 다를 때만 고친다). 결과 목록에 보일 가짜 채점 결과는 20분 안에 로컬 DB에 넣을 수 있으면 넣고, 아니면 넣지 않고 자막을 「채점이 끝나면 학생별 결과가 여기에 나와요.」로 바꾼다.

- [ ] **Step 1: 인코더 두 개**

Create `scripts/guide-video/encode.swift`:
```swift
// scripts/guide-video/encode.swift — 녹화 프레임(JPEG)과 시각표를 30fps H.264 MP4로 굽는다. 새 프로그램 없이 macOS AVFoundation만 쓴다.
// 쓰는 법: swift scripts/guide-video/encode.swift <frames.json> <out.mp4>   (BITRATE=bps 로 평균 비트레이트, 기본 1000000)
// frames.json: { "width": 1920, "height": 1080, "frames": [{ "file": "/abs/00000.jpg", "t": 0.0 }, …], "end": 93.5 } — t는 녹화 시작부터 초.
// 출력 프레임 k(k/30초)에는 t ≤ k/30인 마지막 녹화 프레임을 쓴다 — 스크린캐스트는 화면이 바뀔 때만 프레임을 보내므로 정지 구간은 반복된다.
import AVFoundation
import CoreImage
import Foundation

struct Frame: Decodable { let file: String; let t: Double }
struct Manifest: Decodable { let width: Int; let height: Int; let frames: [Frame]; let end: Double }

let args = CommandLine.arguments
guard args.count == 3 else { print("쓰는 법: swift encode.swift <frames.json> <out.mp4>"); exit(2) }
let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
let outURL = URL(fileURLWithPath: args[2])
try? FileManager.default.removeItem(at: outURL)

let fps: Int32 = 30
let bitrate = Int(ProcessInfo.processInfo.environment["BITRATE"] ?? "") ?? 1_000_000
let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true  // moov를 앞에 — 다 받기 전에 재생이 시작된다
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: manifest.width,
  AVVideoHeightKey: manifest.height,
  AVVideoColorPropertiesKey: [
    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
  ],
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: bitrate,
    AVVideoMaxKeyFrameIntervalKey: Int(fps) * 2,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
  ],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: manifest.width,
  kCVPixelBufferHeightKey as String: manifest.height,
])
writer.add(input)
guard writer.startWriting() else { fatalError("startWriting: \(String(describing: writer.error))") }
writer.startSession(atSourceTime: .zero)

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let ci = CIContext(options: [.workingColorSpace: srgb])
func pixelBuffer(_ path: String) -> CVPixelBuffer {
  guard let pool = adaptor.pixelBufferPool else { fatalError("pixelBufferPool 없음") }
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
  guard let buffer = pb, let image = CIImage(contentsOf: URL(fileURLWithPath: path)) else { fatalError("읽기 실패 \(path)") }
  // 스크린캐스트가 가끔 크기가 1px 다른 프레임을 보낸다 — 출력 크기에 맞춘다
  let sx = CGFloat(manifest.width) / image.extent.width, sy = CGFloat(manifest.height) / image.extent.height
  ci.render(image.transformed(by: CGAffineTransform(scaleX: sx, y: sy)), to: buffer,
            bounds: CGRect(x: 0, y: 0, width: manifest.width, height: manifest.height), colorSpace: srgb)
  return buffer
}

let frames = manifest.frames.sorted { $0.t < $1.t }
guard !frames.isEmpty else { fatalError("프레임 없음") }
let total = Int((manifest.end * Double(fps)).rounded(.up))
var idx = 0, shown = 0
var current = pixelBuffer(frames[0].file)
for k in 0..<total {
  let t = Double(k) / Double(fps)
  while idx + 1 < frames.count && frames[idx + 1].t <= t { idx += 1 }
  if idx != shown { current = pixelBuffer(frames[idx].file); shown = idx }
  while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.005) }
  if !adaptor.append(current, withPresentationTime: CMTime(value: CMTimeValue(k), timescale: fps)) {
    fatalError("append \(k): \(String(describing: writer.error))")
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fatalError("finishWriting: \(String(describing: writer.error))") }
print("ok \(outURL.path) — \(total)프레임, \(String(format: "%.1f", manifest.end))초")
```

Create `scripts/guide-video/thumb.swift`:
```swift
// scripts/guide-video/thumb.swift — MP4의 한 장면을 JPEG로 뽑는다(포스터·눈으로 확인할 때).
// 쓰는 법: swift scripts/guide-video/thumb.swift <in.mp4> <초> <out.jpg>
import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 4, let sec = Double(a[2]) else { print("쓰는 법: swift thumb.swift <in.mp4> <초> <out.jpg>"); exit(2) }
let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: a[1])))
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = .zero
gen.requestedTimeToleranceAfter = .zero
let img = try gen.copyCGImage(at: CMTime(seconds: sec, preferredTimescale: 600), actualTime: nil)
guard let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[3]) as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
guard CGImageDestinationFinalize(dest) else { print("쓰기 실패"); exit(1) }
print("ok \(a[3])")
```

시험: 아무 PNG 두 장으로 `frames.json`(t 0, 1.0, end 2.0)을 만들어 `swift scripts/guide-video/encode.swift /tmp/t/frames.json /tmp/t/t.mp4 && swift scripts/guide-video/thumb.swift /tmp/t/t.mp4 1.5 /tmp/t/t.jpg` → `ok` 두 줄, `t.jpg`를 Read로 열어 **위아래가 뒤집히지 않았는지** 본다(뒤집혔으면 `encode.swift`에서 `image.transformed(by:)`에 세로 뒤집기를 더한다).

- [ ] **Step 2: 녹화기**

Create `scripts/guide-video/record.mjs`:
```js
// scripts/guide-video/record.mjs — 로컬 시험 스택(http://localhost:3100)을 헤드리스 크롬으로 조작하며 화면을 녹화한다.
// 쓰는 법: node scripts/guide-video/record.mjs <apply|teacher> <작업 폴더>  → <작업 폴더>/<이름>/frames/*.jpg + frames.json
// 운영에 닿지 않는다(BASE는 로컬). 화면에 보이는 localhost 주소와 바꿀 글자(scenes의 replace)는 녹화 표시에서만 바꾼다.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BASE, SCENES } from './scenes.mjs'

const CHROME = process.env.CHROME
  || `${os.homedir()}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const W = 1280, H = 720, DSF = 1.5
const sleep = ms => new Promise(r => setTimeout(r, ms))
const REPLACE = [['http://localhost:3100', 'https://lidislab.com'], ['localhost:3100', 'lidislab.com']]

/** 모든 문서에 먼저 실리는 스크립트 — 자막 막대(__cap), 누른 자리 고리(__ring), 녹화 표시용 글자 바꾸기 */
function overlaySource(pairs) {
  return `(() => {
    const PAIRS = ${JSON.stringify(pairs)}
    const fix = n => { let v = n.nodeValue; if (!v) return; for (const [a, b] of PAIRS) if (v.includes(a)) v = v.split(a).join(b); if (v !== n.nodeValue) n.nodeValue = v }
    const walk = root => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) fix(n) }
    const css = '#__cap{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);max-width:1100px;padding:12px 26px;border-radius:16px;'
      + 'background:rgba(17,24,39,.88);color:#fff;font:700 25px/1.5 "Apple SD Gothic Neo",sans-serif;text-align:center;'
      + 'z-index:2147483647;pointer-events:none;white-space:pre-line}#__cap:empty{display:none}'
      + '.__ring{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:4px solid #ff4d4f;'
      + 'z-index:2147483647;pointer-events:none;animation:__ring .75s ease-out forwards}'
      + '@keyframes __ring{from{transform:scale(.4);opacity:1}to{transform:scale(1.35);opacity:0}}'
    const mount = () => {
      if (document.getElementById('__cap')) return
      const s = document.createElement('style'); s.textContent = css; document.head.append(s)
      const c = document.createElement('div'); c.id = '__cap'; document.body.append(c)
    }
    addEventListener('DOMContentLoaded', mount)
    // 글자 바꾸기는 하이드레이션 뒤에 시작한다 — 서버가 그린 글자를 그 전에 바꾸면 React가 불일치로 다시 그린다
    addEventListener('load', () => setTimeout(() => {
      walk(document.body)
      new MutationObserver(ms => { for (const m of ms) { if (m.type === 'characterData') fix(m.target); for (const n of m.addedNodes) n.nodeType === 3 ? fix(n) : n.nodeType === 1 && walk(n) } })
        .observe(document.body, { subtree: true, childList: true, characterData: true })
    }, 800))
    window.__cap = t => { mount(); document.getElementById('__cap').textContent = t }
    window.__ring = (x, y) => { const r = document.createElement('div'); r.className = '__ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.append(r); setTimeout(() => r.remove(), 900) }
  })()`
}

async function launch() {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-video-'))
  const port = 9500 + Math.floor(Math.random() * 300)
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run',
    '--hide-scrollbars', '--lang=ko-KR', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' })
  let list
  for (let i = 0; i < 75; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.length) break } catch { /* 아직 */ } await sleep(200) }
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise(r => (ws.onopen = r))
  let seq = 0
  const pending = new Map(), listeners = new Map()
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result) }
    else if (m.method) for (const f of listeners.get(m.method) ?? []) f(m.params)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params })) })
  const on = (method, f) => listeners.set(method, [...(listeners.get(method) ?? []), f])
  const off = (method, f) => listeners.set(method, (listeners.get(method) ?? []).filter(x => x !== f))
  const once = method => new Promise(r => { const f = p => { off(method, f); r(p) }; on(method, f) })
  const close = () => { ws.close(); proc.kill(); fs.rmSync(prof, { recursive: true, force: true }) }
  return { send, on, once, close }
}

/** 스크린캐스트 → JPEG 프레임 + 시각표. 시각은 녹화를 시작한 벽시계 기준(정지 구간도 길이가 맞게) */
function recorder(cdp, dir) {
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'frames'), { recursive: true })
  const frames = []
  let wall0 = 0
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId })
    const file = path.join(dir, 'frames', `${String(frames.length).padStart(5, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    frames.push({ file, t: Math.max(0, metadata.timestamp - wall0 / 1000) })
  })
  return {
    async start() { wall0 = Date.now(); await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W * DSF, maxHeight: H * DSF, everyNthFrame: 1 }) },
    async stop(hold = 1.2) {
      await sleep(hold * 1000)
      await cdp.send('Page.stopScreencast')
      const end = (Date.now() - wall0) / 1000
      fs.writeFileSync(path.join(dir, 'frames.json'), JSON.stringify({ width: W * DSF, height: H * DSF, frames, end }))
      return { count: frames.length, end }
    },
  }
}

/** 장면이 쓰는 손 — 이동·자막·누르기·입력·파일 넣기 */
function hands(cdp) {
  const ev = async expression => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
  async function goto(url) { const loaded = cdp.once('Page.loadEventFired'); await cdp.send('Page.navigate', { url }); await loaded; await sleep(1000) }
  async function waitFor(expression, timeout = 15000) {
    const until = Date.now() + timeout
    while (Date.now() < until) { if (await ev(`!!(${expression})`)) return; await sleep(150) }
    throw new Error(`기다리다 지침: ${expression}`)
  }
  const byText = (text, sel = 'button, a, [role=radio], [role=option], label, summary, li') =>
    `[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.offsetParent !== null && e.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)})`
  async function point(el) {
    return ev(`(() => { const e = ${el}; if (!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  }
  async function click(el, { pause = 450 } = {}) {
    const p = await point(el); if (!p) throw new Error(`못 찾음: ${el}`)
    await sleep(250); await ev(`window.__ring(${p.x}, ${p.y})`); await sleep(pause)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 })
    await sleep(600)
  }
  const clickText = (text, sel) => click(byText(text, sel))
  async function type(el, text, { delay = 45 } = {}) {
    await click(el, { pause: 200 })
    for (const ch of text) { await cdp.send('Input.insertText', { text: ch }); await sleep(delay) }
    await sleep(300)
  }
  async function setFiles(selector, files) {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
    await cdp.send('DOM.setFileInputFiles', { nodeId, files })
    await sleep(1200)
  }
  async function say(text, ms) { await ev(`window.__cap(${JSON.stringify(text)})`); await sleep(ms ?? Math.max(2400, 1000 + text.length * 95)) }
  const hush = () => ev('window.__cap("")')
  async function scroll(dy) { await ev(`window.scrollBy({ top: ${dy}, behavior: 'smooth' })`); await sleep(800) }
  async function card(title, sub = '소리 없이 자막으로 안내해요', ms = 2800) {
    const html = '<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f4f6fa;'
      + 'font-family:\'Apple SD Gothic Neo\',sans-serif"><div style="text-align:center"><div style="font-size:22px;font-weight:700;color:#2f6bff">'
      + `KODYS 읽기 선별검사</div><div style="margin-top:14px;font-size:46px;font-weight:800;color:#1b2230">${title}</div>`
      + `<div style="margin-top:14px;font-size:20px;color:#6b7482">${sub}</div></div>`
    await goto('data:text/html;charset=utf-8,' + encodeURIComponent(html)); await sleep(ms)
  }
  return { ev, goto, waitFor, byText, click, clickText, type, setFiles, say, hush, scroll, card, sleep, cdp }
}

const [,, name, workDir] = process.argv
const scene = SCENES[name]
if (!scene || !workDir) { console.error('쓰는 법: node scripts/guide-video/record.mjs <apply|teacher> <작업 폴더>'); process.exit(2) }
if (!(await fetch(BASE).catch(() => null))?.ok) { console.error(`${BASE}가 열리지 않아요 — scripts/local-stack/up.sh, app.sh start 먼저`); process.exit(1) }
const cdp = await launch()
try {
  for (const m of ['Page.enable', 'Runtime.enable', 'DOM.enable', 'Network.enable']) await cdp.send(m)
  await cdp.send('Page.setBypassCSP', { enabled: true })
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: false })
  await cdp.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: overlaySource([...REPLACE, ...(scene.replace ?? [])]) })
  const p = hands(cdp)
  await scene.prepare?.(p)
  const rec = recorder(cdp, path.join(workDir, name))
  await rec.start()
  await scene.run(p)
  const r = await rec.stop()
  console.log(`녹화 ${name}: 프레임 ${r.count}개, ${r.end.toFixed(1)}초`)
} finally { cdp.close() }
```

- [ ] **Step 3: 장면(첫 초안 — 화면에 맞춰 고친다)**

Create `scripts/guide-video/roster.csv`(가상 인물):
```csv
번호,이름,성별,생년월일
1,김하늘,여,2019-05-14
2,이도윤,남,2019-08-02
3,박서연,여,2019-11-23
4,최준우,남,2019-02-07
```

Create `scripts/guide-video/scenes.mjs`:
```js
// scripts/guide-video/scenes.mjs — 안내 영상 두 편의 장면과 자막. 자막은 해요체·두 줄 이하, 버튼 이름은 화면 글자 그대로.
// 데이터는 전부 가짜다 — 학교는 녹화 브라우저에만 보이는 가짜 학교(학교 목록 응답에 끼워 넣는다), 인물은 roster.csv, 문항은 FORMS_KEY 없는 가짜 문항.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BASE = 'http://localhost:3100'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const GW = 'http://127.0.0.1:54320'
const PSQL = '/opt/homebrew/opt/postgresql@17/bin/psql'
const T = { name: '김선생', email: 'teacher@example.com', password: 'guide-video-2026', school: '예시초등학교', grade: '1', classNo: '2' }
const FAKE_SCHOOL_ID = 'GUIDE-VIDEO'
const sql = q => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', q], { encoding: 'utf8' })

/** 영상의 가짜 선생님 기록을 로컬 DB에서 지운다 — 다시 찍을 때 같은 이메일로 신청할 수 있게(로컬 시험 스택만) */
function cleanLocal() {
  sql(`begin;
    delete from sessions where class_code_id in (select id from class_codes where teacher_email = '${T.email}');
    delete from class_codes where teacher_email = '${T.email}';
    delete from teacher_accounts where email = '${T.email}';
    commit;`)
}

/** 학교 목록 응답에 가짜 학교를 끼워 넣는다 — 실제 학교 이름이 영상에 남지 않게(녹화 브라우저 안에서만) */
async function fakeSchool(p) {
  await p.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/schools/*.json', requestStage: 'Response' }] })
  p.cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const { body, base64Encoded } = await p.cdp.send('Fetch.getResponseBody', { requestId })
    let text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body
    if (!request.url.endsWith('/index.json')) {
      const list = JSON.parse(text)
      if (Array.isArray(list) && list.length) text = JSON.stringify([{ id: FAKE_SCHOOL_ID, name: T.school, addr: '예시시 예시구' }, ...list]) // School = { id, name, addr } — 주소도 가짜
    }
    await p.cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }], body: Buffer.from(text).toString('base64') })
  })
}

// show-password.sh는 「로컬 관리자 비밀번호: …」 한 줄을 찍는다
const adminPassword = () => execFileSync(path.join(REPO, 'scripts/local-stack/show-password.sh'), { encoding: 'utf8' }).trim().split(': ').at(-1)

/** 관리자 승인(화면 밖) — 로컬 관리자 API로 영상의 신청을 승인해 승인 메일이 가짜 메일함에 쌓이게 한다 */
async function approve() {
  const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: adminPassword() }) })
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  const id = sql(`select id from class_codes where teacher_email = '${T.email}' and status = 'pending' limit 1`).trim()
  const r = await fetch(`${BASE}/api/admin/codes/${id}/approve`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' })
  if (!r.ok) throw new Error(`승인 실패 ${r.status} ${await r.text()}`)
}

async function lastMail() {
  const mails = await (await fetch(`${GW}/__local/mails`)).json()
  return mails.filter(m => JSON.stringify(m.body.to).includes(T.email)).at(-1)?.body
}

export const SCENES = {
  apply: {
    async prepare(p) { cleanLocal(); await fakeSchool(p) },
    async run(p) {
      await p.card('선별검사 신청 방법')
      await p.goto(`${BASE}/apply`)
      await p.say('신청 화면에서 학급 정보와 학생 명단을 보내요.')
      await p.clickText('담임')
      await p.say('먼저 신청하는 선생님을 골라요.\n여러 반을 맡으셨다면 [기초학습 담당]을 눌러요.')
      await p.say('지역을 고르고, 학교 이름으로 찾아 골라요.', 1800)
      await p.click(`document.querySelector('[aria-label="지역 선택"]')`)
      await p.click(`document.querySelector('[role=option], [role=listbox] li')`) // 지역은 아무거나 — 가짜 학교는 어느 지역 목록에도 끼워 넣는다
      await p.type(`document.querySelector('[aria-label="학교 검색"]')`, '예시')
      await p.clickText(T.school, 'button, li, [role=option]')
      await p.say('학년과 반, 선생님 성함을 넣어요.', 1800)
      await p.click(`document.querySelector('#ap-grade')`); await p.clickText(`${T.grade}학년`, '[role=option], li, button, option')
      await p.click(`document.querySelector('#ap-class')`); await p.clickText(`${T.classNo}반`, '[role=option], li, button, option')
      await p.type(`document.querySelector('#ap-teacher')`, T.name)
      await p.say('이메일은 선생님 페이지 아이디가 돼요.\n확인 칸에 한 번 더 넣어요.', 1800)
      await p.type(`document.querySelector('#ap-email')`, T.email, { delay: 30 })
      await p.type(`document.querySelector('#ap-email2')`, T.email, { delay: 30 })
      await p.say('학급 명단 파일을 올려요.\n번호, 이름, 성별, 생년월일 네 칸만 써요.')
      await p.setFiles('input[type=file][accept=".xlsx,.csv"]:not([multiple])', [path.join(HERE, 'roster.csv')])
      await p.say('올린 명단은 여기서 확인하고 고칠 수 있어요.')
      await p.say('검사 안내를 읽고 동의에 체크해요.', 1800)
      // 체크 상자가 화면에서 감춰져 있고 label로 그려지면 label을 누르게 고친다
      const unchecked = `[...document.querySelectorAll('input[type=checkbox]')].filter(c => !c.checked)`
      const boxes = await p.ev(`${unchecked}.length`)
      for (let i = 0; i < boxes; i++) await p.click(`(${unchecked}[0].closest('label') ?? ${unchecked}[0])`, { pause: 250 })
      await p.say('[신청하기]를 누르면 끝이에요.', 1800)
      await p.clickText('신청하기')
      await p.waitFor(`document.body.innerText.includes('신청이 접수됐어요')`)
      await p.say('담당자가 확인하면 메일이 와요.')
      await approve()
      const mail = await lastMail()
      const html = mail.html
      const pw = html.match(/href="(http:\/\/localhost:3100\/teacher\/password[^"]+)"/)?.[1]?.replace(/&amp;/g, '&')
      const frame = '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#eef1f6;font-family:\'Apple SD Gothic Neo\',sans-serif">'
        + `<div style="max-width:760px;margin:24px auto;background:#fff;border-radius:14px;box-shadow:0 2px 10px rgb(0 0 0/.08)">`
        + `<div style="padding:16px 24px;border-bottom:1px solid #e4e7ec;font-size:14px;color:#6b7482">받은편지함 · <b style="color:#1b2230">${mail.subject}</b></div>`
        + `<div style="padding:8px 12px">${html}</div></div>`
      await p.goto('data:text/html;charset=utf-8,' + encodeURIComponent(frame))
      await p.say('메일에 학급 코드와 [비밀번호 정하기] 버튼이 있어요.')
      await p.click(p.byText('비밀번호 정하기', 'a'))
      await p.goto(pw)
      await p.say('비밀번호를 정하면 선생님 페이지로 들어가요.', 1800)
      await p.type(`[...document.querySelectorAll('input[type=password]')][0]`, T.password, { delay: 30 })
      await p.type(`[...document.querySelectorAll('input[type=password]')][1]`, T.password, { delay: 30 })
      await p.click(`[...document.querySelectorAll('button[type=submit], button')].find(b => b.offsetParent !== null && /비밀번호/.test(b.textContent))`)
      await p.waitFor(`location.pathname === '/teacher'`, 20000)
      await p.say('이제 선생님 페이지에서 검사를 진행해요.')
      await p.hush()
      await p.card('다음 영상: 선생님 페이지 사용법', 'lidislab.com/guide 에서 볼 수 있어요')
    },
  },

  teacher: {
    async prepare() {
      const has = sql(`select count(*) from teacher_accounts where email = '${T.email}' and password_hash is not null`).trim()
      if (has !== '1') throw new Error('apply 영상을 먼저 찍어 주세요(가짜 선생님 계정과 비밀번호가 필요해요)')
    },
    async run(p) {
      await p.card('선생님 페이지 사용법')
      await p.goto(`${BASE}/teacher/login`)
      await p.say('lidislab.com/teacher 에서\n신청한 이메일과 비밀번호로 로그인해요.', 2000)
      await p.type(`document.querySelector('input[type=email]')`, T.email, { delay: 30 })
      await p.type(`document.querySelector('input[type=password]')`, T.password, { delay: 30 })
      await p.click(`[...document.querySelectorAll('button')].find(b => b.offsetParent !== null && b.textContent.trim() === '로그인')`)
      await p.waitFor(`location.pathname === '/teacher'`, 20000)
      await p.say('검사는 「검사 진행」 네 단계 순서대로 해요.')
      await p.clickText('기록지 인쇄')
      await p.say('① [기록지 인쇄] 학생마다 쓰기 기록지를 한 장씩 뽑아요.')
      await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
      await p.clickText('닫기').catch(() => {})
      await p.clickText('검사 실시')
      await p.say('② [검사 실시]를 누르면 이 기기가 학생 화면으로 바뀌어요.')
      await p.say('다른 태블릿에서는 lidislab.com 에서 학급 코드를 넣으면 돼요.')
      await p.clickText('취소')
      await p.say('③ 반 검사가 끝나면 기록지를 스캔해 [스캔본 올리기]로 올려요.')
      await p.say('④ 채점이 끝나면 [결과지 받기]로 결과지를 받아요.')
      await p.scroll(500)
      await p.say('학생별 결과는 여기서 봐요.\n[위험]을 누르면 위험 학생만 보여요.')
      await p.say('전학 간 학생은 「명단에서 빼기」,\n새로 온 학생은 [학생 추가]로 고쳐요.')
      await p.scroll(800)
      await p.say('받아쓰기 문항은 맨 아래에서 봐요.', 1800)
      await p.clickText('문항 보기')
      await p.say('맡은 학년의 문항이 나와요.\n[PDF 받기]를 누르면 A4 한 장으로 받아요.')
      await p.ev('window.scrollTo({ top: 0, behavior: "smooth" })'); await p.sleep(900)
      await p.say('검사를 시작할 때는 [검사 실시]를 눌러요.', 1800)
      await p.clickText('검사 실시')
      await p.clickText('검사 실시', '[role=dialog] button, dialog button')
      await p.waitFor(`location.pathname === '/'`, 20000)
      await p.say('학생 화면이에요. 검사할 학생을 골라 시작해요.')
      await p.say('선생님 페이지로 돌아갈 때는\n[선생님 페이지로 가기]를 눌러요.')
      await p.hush()
      await p.card('궁금한 점은 담당자에게 물어봐 주세요', 'lidislab.com/guide')
    },
  },
}
```

- [ ] **Step 4: 한 번에 만드는 스크립트**

Create `scripts/guide-video/make.sh`:
```bash
#!/usr/bin/env bash
# scripts/guide-video/make.sh — 안내 영상을 다시 만든다(로컬 시험 스택이 떠 있어야 한다: scripts/local-stack/up.sh → app.sh start).
# 쓰는 법: scripts/guide-video/make.sh [apply] [teacher]   (기본 둘 다, teacher는 apply가 만든 가짜 계정을 쓴다)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="${GUIDE_VIDEO_WORK:-${TMPDIR:-/tmp}/guide-video}"
OUT="$REPO/public/videos"
names=("$@"); [ ${#names[@]} -eq 0 ] && names=(apply teacher)
mkdir -p "$OUT" "$WORK"
for n in "${names[@]}"; do
  node "$HERE/record.mjs" "$n" "$WORK"
  swift "$HERE/encode.swift" "$WORK/$n/frames.json" "$OUT/$n.mp4"
  swift "$HERE/thumb.swift" "$OUT/$n.mp4" 1.2 "$OUT/$n.jpg"
  ls -lh "$OUT/$n.mp4" "$OUT/$n.jpg"
done
```
`chmod +x scripts/guide-video/make.sh`

- [ ] **Step 5: 만들고 맞추기**

```bash
scripts/local-stack/up.sh && scripts/local-stack/app.sh start
scripts/guide-video/make.sh apply      # 실패하면 오류 문구의 선택자를 화면에 맞게 고치고 다시
scripts/guide-video/make.sh teacher
```
Expected: `public/videos/{apply,teacher}.{mp4,jpg}`, 각 MP4 20MB 이하(넘으면 `BITRATE=800000 scripts/guide-video/make.sh …`), 길이 1분 10초~3분.
`.env.local-stack`에 `FORMS_KEY`가 비어 있는지 확인한다(`grep -c '^FORMS_KEY=$' scripts/local-stack/.env.local-stack` 또는 키가 없음) — 가짜 문항만 찍혀야 한다.

- [ ] **Step 6: 눈으로 확인**

각 영상에서 8~10초 간격으로 `swift scripts/guide-video/thumb.swift public/videos/<n>.mp4 <초> /tmp/gv/<n>-<초>.jpg`를 뽑아 Read로 본다. 확인:
- 자막이 가려지지 않고 두 줄 이하, 버튼 이름이 화면과 같다
- `localhost`, 실제 학교 이름, 운영 데이터가 없다(학교는 「예시초등학교」만)
- 받아쓰기 단추·목록 머리가 「1학년 2학기」 꼴(「이상」 없음), 시작 화면에 「선생님 페이지」 블록, 선생님 페이지 머리에 「사용법 영상」
- 위아래 뒤집힘·찌그러짐이 없다
고친 뒤 다시 만든다. 다 되면 `scripts/local-stack/down.sh`.

- [ ] **Step 7: 문서**

Create `scripts/guide-video/README.md`: 무엇(영상 두 편, `/guide`가 보여 준다), 언제 다시 만드나(신청 화면·선생님 페이지·승인 메일·시작 화면이 눈에 띄게 바뀌었을 때), 어떻게(`up.sh` → `app.sh start` → `make.sh`), 무엇이 가짜인가(학교 끼워 넣기, `roster.csv`, `teacher@example.com`, 가짜 문항), 표시 바꾸기(`localhost` → `lidislab.com`), 파일 표(record·scenes·encode·thumb·make·roster), 크기 기준(한 편 20MB 이하, `BITRATE`), 출처(담당자 제안 2026-12-13 사용자 전달, 형식·자리는 사용자 확정).
`scripts/README.md` 표에 `guide-video/` 행.

- [ ] **Step 7b: 전체 검사**

Run: `npm run typecheck && npm run lint && npm test && npm run build && git checkout next-env.d.ts 2>/dev/null; git status --short`
Expected: 통과(`scripts/guide-video/*.mjs`도 lint 대상). 새 파일은 `scripts/guide-video/` 7개, `public/videos/` 4개, `scripts/README.md` 수정.

- [ ] **Step 8: (오케스트레이터) 커밋** — `feat(guide): 신청 방법·선생님 페이지 사용법 안내 영상`

---

### Task 5: 독립 검토

- [ ] **Step 1:** `git diff origin/main...HEAD`(커밋된 Task 1~4)를 스펙·이 계획·CLAUDE.md(출처 표기, README 동시 수정, 실제 문항 평문 금지)와 대조한다. 영상은 프레임 6장 이상을 뽑아 본다.
- [ ] **Step 2:** 결과는 「고칠 것(파일:줄, 왜, 어떻게)」 목록으로만 돌려준다 — 직접 고치지 않는다.

### Task 6: 마무리(오케스트레이터)

- [ ] **Step 1:** 검토에서 나온 것을 고치고 네 가지 검사.
- [ ] **Step 2:** `app/zz-preview/`를 제자리로 돌린다.
- [ ] **Step 3:** `git push -u origin feat/coordinator-1213-followups`, `gh pr create`(본문: 세 건 요약 · 담당자 확인 필요(영상 자막) · 확인한 것/못 한 것). **머지하지 않는다.**
