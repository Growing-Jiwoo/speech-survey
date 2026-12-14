// scripts/guide-video/scenes.mjs — 안내 영상 두 편의 장면과 자막. 자막은 해요체·두 줄 이하, 버튼 이름은 화면 글자 그대로.
// 영상은 담당자 제안(2026-12-13 사용자 전달 — 선생님들이 글을 잘 읽지 않는다), 형식(소리 없는 자막 영상)·자리(/guide)는 사용자 확정(2026-12-13 — 담당자 회신 아님).
// 데이터는 전부 가짜다 — 학교는 녹화 브라우저에만 보이는 가짜 학교(학교 목록 응답을 바꿔 끼운다), 인물은 roster.csv, 문항은 FORMS_KEY 없는 가짜 문항.
// 인쇄·내려받기·올리기·새 탭·데이터를 바꾸는 버튼은 누르지 않고 빨간 테두리(mark)로 가리키기만 한다.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BASE = 'http://localhost:3100'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '../..')
const GW = 'http://127.0.0.1:54320'
const PSQL = '/opt/homebrew/opt/postgresql@17/bin/psql'
const T = { name: '김선생', email: 'teacher@example.com', password: 'guide-video-2026', school: '예시초등학교', grade: '1', classNo: '2' }
const FAKE_SCHOOL_ID = 'GUIDE-VIDEO'
// 로컬 시험 스택의 Postgres(127.0.0.1:54329)에만 붙는다 — 운영 DB 주소는 이 파일 어디에도 없다
const sql = q => execFileSync(PSQL, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', q], { encoding: 'utf8' })

// 사전 점검에 쓰는 임시 학급 코드의 문자 — lib/schema.ts의 CODE_ALPHABET·CODE_LEN과 같다(혼동 문자 제외 대문자+숫자 6자)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LEN = 6
const PREFLIGHT_SCHOOL = '사전점검임시초등학교'  // 가짜 학교 — 점검이 끝나면 이 이름의 행은 남지 않는다
const STACK_ENV = path.join(REPO, 'scripts/local-stack/.env.local-stack')

/** 녹화 전 사전 점검 — 「로컬 시험 스택의 앱이고 가짜 문항」일 때만 통과한다. 아니면 한국어 메시지로 throw.
 *  막으려는 일: (1) 3100에 운영 env로 띄운 개발 서버가 떠 있으면 apply 장면이 운영 DB에 신청 행을 만들고 메일을 보낸다.
 *  (2) 로컬 스택에 진짜 FORMS_KEY가 들어 있으면 승인 메일 프레임에 실제 받아쓰기 문항이 흐림 없이 찍혀 공개 저장소 이력에 남는다.
 *  env 파일은 FORMS_KEY 한 줄만 본다(다른 값은 읽어도 쓰지 않고 찍지 않는다) */
export async function preflight() {
  // 1. 로컬 게이트웨이(Supabase·메일 흉내)가 답하는가
  const gw = await fetch(`${GW}/__local/health`, { signal: AbortSignal.timeout(3000) }).catch(() => null)
  if (!gw?.ok) throw new Error(`로컬 게이트웨이(${GW})가 답하지 않아요 — scripts/local-stack/up.sh, seed.sh, app.sh start 먼저`)
  // 2. 로컬 스택 env의 FORMS_KEY가 비어 있는가(= 가짜 문항)
  if (!fs.existsSync(STACK_ENV)) throw new Error('scripts/local-stack/.env.local-stack이 없어요 — 로컬 시험 스택이 아니에요. scripts/local-stack/up.sh 먼저')
  const keyLine = fs.readFileSync(STACK_ENV, 'utf8').split('\n').find(l => l.startsWith('FORMS_KEY='))
  if (!keyLine || !/^FORMS_KEY=''/.test(keyLine))
    throw new Error('로컬 스택 env의 FORMS_KEY가 비어 있지 않거나 없어요 — 실제 문항이 영상에 찍힐 수 있어 멈춰요(값은 찍지 않아요)')
  // 3. BASE의 앱이 이 스크립트가 쓰는 로컬 DB를 읽는가 — 임시 활성 학급 코드를 넣고 앱에 물어 본다
  const code = Array.from({ length: CODE_LEN }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('')
  try {
    // 이전 점검이 중간에 죽어 남긴 행이 있으면 먼저 지운다. 열은 scripts/local-stack/seed.sql과 같다
    sql(`delete from class_codes where school_name = '${PREFLIGHT_SCHOOL}';
      insert into class_codes (code, school_region, school_id, school_name, grade, class_no, teacher_name, teacher_phone, teacher_email, status, applied_at)
      values ('${code}', 'busan', 'PREFLIGHT', '${PREFLIGHT_SCHOOL}', 1, 1, '점검선생', '01000000000', 'preflight@example.com', 'active', now());`)
    const res = await fetch(`${BASE}/api/sessions/verify-code`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(8000),
    }).catch(() => null)
    if (!res) throw new Error(`${BASE}가 열리지 않아요 — scripts/local-stack/app.sh start 먼저`)
    const data = res.status === 200 ? await res.json().catch(() => null) : null
    if (data?.schoolName !== PREFLIGHT_SCHOOL)
      throw new Error(`${BASE}의 앱이 로컬 시험 스택이 아니에요(임시 학급 코드 조회가 ${res.status}) — 운영 env로 띄운 서버일 수 있어 멈춰요. app.sh stop 뒤 scripts/local-stack/app.sh start`)
  } finally {
    sql(`delete from class_codes where school_name = '${PREFLIGHT_SCHOOL}'`)
  }
}

/** 영상의 가짜 선생님 기록을 로컬 DB에서 지운다 — 다시 찍을 때 같은 이메일로 신청할 수 있게(로컬 시험 스택만).
 *  세션에 딸린 채점·녹음 행은 ON DELETE CASCADE, 명단(class_roster)·비밀번호 링크(teacher_links)도 CASCADE로 함께 지워진다 */
function cleanLocal() {
  sql(`begin;
    delete from sessions where class_code_id in (select id from class_codes where teacher_email = '${T.email}');
    delete from class_codes where teacher_email = '${T.email}';
    delete from teacher_accounts where email = '${T.email}';
    commit;`)
}

/** 학교 목록 응답을 가짜 학교 하나로 바꿔 끼운다 — 실제 학교 이름이 영상에 한 글자도 남지 않게(녹화 브라우저 안에서만).
 *  지역 목록(index.json)은 그대로 둔다(교육청 이름뿐이다) */
async function fakeSchool(p) {
  await p.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/schools/*.json', requestStage: 'Response' }] })
  p.cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const { body, base64Encoded } = await p.cdp.send('Fetch.getResponseBody', { requestId })
    let text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body
    if (!request.url.endsWith('/index.json')) text = JSON.stringify([{ id: FAKE_SCHOOL_ID, name: T.school, addr: '예시구' }]) // School = { id, name, addr }
    await p.cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }], body: Buffer.from(text).toString('base64') })
  })
}

// show-password.sh는 「로컬 관리자 비밀번호: …」 한 줄을 찍는다
const adminPassword = () => execFileSync(path.join(REPO, 'scripts/local-stack/show-password.sh'), { encoding: 'utf8' }).trim().split(': ').at(-1)

/** 관리자 승인(화면 밖) — 로컬 관리자 API로 영상의 신청을 승인해 승인 메일이 가짜 메일함에 쌓이게 한다 */
async function approve() {
  const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: adminPassword() }) })
  if (!login.ok) throw new Error(`관리자 로그인 실패 ${login.status}`)
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  const id = sql(`select id from class_codes where teacher_email = '${T.email}' and status = 'pending' limit 1`).trim()
  const r = await fetch(`${BASE}/api/admin/codes/${id}/approve`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' })
  if (!r.ok) throw new Error(`승인 실패 ${r.status} ${await r.text()}`)
}

async function lastMail() {
  const mails = await (await fetch(`${GW}/__local/mails`)).json()
  return mails.filter(m => JSON.stringify(m.body.to).includes(T.email)).at(-1)?.body
}

/** 결과 목록에 보일 가짜 채점 결과 — 명단 다섯 명 중 1~3번은 「제출·채점 끝」(양호·주의·위험 한 명씩), 4번은 「제출·스캔본 기다림」,
 *  5번은 검사 전으로 둔다 — 「검사 진행」 네 단계가 모두 살아 있는 반(기록지 인쇄·검사 실시·스캔본 올리기·결과지 받기).
 *  가짜 선생님의 반에만 넣는다 — 넣기 전에 그 반의 세션을 지워 teacher만 다시 찍어도 겹치지 않고, cleanLocal()도 세션째 지운다(채점 행은 CASCADE).
 *  문항 코드는 1학년 2학기 양식(KODYS-G1-S2 — lib/forms·lib/items): 낱말 읽기 rw01~14(녹음 쪽 p_rw_meaning·p_rw_nonsense),
 *  문장 읽기 rs01~04(쪽 p_rs01~04, 어절은 가장 짧은 문장의 상한 7 이하로), 낱말 쓰기 ww01~10(스캔본 방식 — 쓰기 답이 있으면 「채점됨」).
 *  녹음 행이 없으면 제출된 검사는 미녹음(0점)으로 채점되므로 녹음 행도 넣는다 — 파일은 없다(이 영상은 녹음을 열지 않는다).
 *  판정 기준(lib/forms 기준표): 낱말 읽기 ≤12 주의·≤9 위험, 문장 10초당 ≤8.12 주의·≤5.43 위험, 쓰기 ≤7 주의·≤4 위험 */
function fakeResults() {
  sql(`begin;
    delete from sessions where class_code_id in (select id from class_codes where teacher_email = '${T.email}');
    with c as (select * from class_codes where teacher_email = '${T.email}' and status = 'active' order by created_at desc limit 1),
    kids(no, name, gender, birth, word_ok, sent_words, sent_sec, write_ok) as (values
      (1, '김하늘', '여', '190514', 13, 7, 7.0, 9),     -- 양호: 14 중 13 · 28어절/28초 → 10.0 · 10 중 9
      (2, '이도윤', '남', '190802', 11, 7, 7.0, 9),     -- 주의: 낱말 읽기만 11
      (3, '박서연', '여', '191123', 7, 2, 15.0, 3),     -- 위험: 7 · 8어절/60초 → 1.33 · 3
      (4, '최준우', '남', '190207', 12, 6, 6.0, null)), -- 쓰기 기록지(스캔본) 기다림
    s as (
      insert into sessions (class_code_id, child_no, school_region, school_id, school_name, birth_ymd, grade, class_no, gender,
        child_name, teacher_name, teacher_email, started_at, submitted_at, form_id, writing_mode)
      select c.id, k.no, c.school_region, c.school_id, c.school_name, k.birth, c.grade, c.class_no, k.gender, k.name,
        c.teacher_name, c.teacher_email, d.t + k.no * interval '8 minutes', d.t + k.no * interval '8 minutes' + interval '6 minutes',
        'KODYS-G1-S2', 'scan'
      from c, kids k,
        -- 어제 오전 10시(한국 시각) — 검사일 칸이 한 날짜로 보이게
        (select (date_trunc('day', now() at time zone 'Asia/Seoul') - interval '1 day' + interval '10 hours') at time zone 'Asia/Seoul' as t) d
      returning id, child_no),
    sk as (select s.id, k.* from s join kids k on k.no = s.child_no),
    rec as (insert into recordings (session_id, item_code, attempt_no, audio_path, duration_sec)
      select sk.id, pg, 1, 'guide-video/' || sk.id || '/' || pg || '.webm', 5 from sk,
        unnest(array['p_rw_meaning', 'p_rw_nonsense', 'p_rs01', 'p_rs02', 'p_rs03', 'p_rs04']) pg),
    rm as (insert into reading_marks (session_id, item_code, correct)
      select sk.id, 'rw' || lpad(i::text, 2, '0'), i <= sk.word_ok from sk, generate_series(1, 14) i),
    ss as (insert into sentence_scores (session_id, item_code, words)
      select sk.id, 'rs0' || i, sk.sent_words from sk, generate_series(1, 4) i),
    st as (insert into sentence_times (session_id, item_code, seconds)
      select sk.id, 'rs0' || i, sk.sent_sec from sk, generate_series(1, 4) i),
    wa as (insert into writing_answers (session_id, item_code, can_write)
      select sk.id, 'ww' || lpad(i::text, 2, '0'), i <= sk.write_ok from sk, generate_series(1, 10) i where sk.write_ok is not null)
    select count(*) from s;
    commit;`)
}

const visible = sel => `[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.offsetParent !== null)`
const button = (text, sel = 'button') => `${visible(sel)}.find(e => e.textContent.replace(/\\s+/g, ' ').trim() === ${JSON.stringify(text)})`
const startsWith = (text, sel = 'button') => `${visible(sel)}.find(e => e.textContent.replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(text)}))`

export const SCENES = {
  apply: {
    async prepare(p) { cleanLocal(); await fakeSchool(p) },
    async run(p) {
      await p.card('선별검사 신청 방법')
      await p.goto(`${BASE}/apply`)
      await p.say('신청 화면에서 학급 정보와\n학생 명단을 보내요.')
      await p.click(button('담임'))
      await p.mark(button('기초학습 담당'), '담임이면 [담임]을,\n여러 반을 맡았다면 [기초학습 담당]을 눌러요.')
      await p.say('지역을 고르고 학교 이름을 넣어 찾아요.', 2600)
      await p.click(`document.querySelector('[aria-label="지역 선택"]')`)
      await p.click(startsWith('서울', '[role=option]'))
      await p.type(`document.querySelector('[aria-label="학교 검색"]')`, '예시')
      await p.click(startsWith(T.school))
      await p.say('학년과 반을 고르고 선생님 성함을 넣어요.', 2600)
      await p.click(`document.querySelector('#ap-grade')`); await p.click(button(`${T.grade}학년`, '[role=option]'))
      await p.click(`document.querySelector('#ap-class')`); await p.click(button(`${T.classNo}반`, '[role=option]'))
      await p.type(`document.querySelector('#ap-teacher')`, T.name)
      await p.say('이메일은 선생님 페이지 아이디가 돼요.\n확인 칸에 한 번 더 넣어요.')
      await p.type(`document.querySelector('#ap-email')`, T.email, { delay: 30 })
      await p.type(`document.querySelector('#ap-email2')`, T.email, { delay: 30 })
      await p.mark(button('파일 선택'), '[파일 선택]을 눌러 학급 명단 파일을 올려요.\n번호, 이름, 성별, 생년월일만 있으면 돼요.')
      await p.setFiles('input[type=file][accept=".xlsx,.csv"]:not([multiple])', [path.join(HERE, 'roster.csv')])
      await p.mark(`document.querySelector('[aria-label="1번째 줄 이름"]')?.closest('table')`,
        '올린 명단은 여기서 확인하고 고칠 수 있어요.', 3200)
      await p.say('검사 안내를 읽고 아래 세 칸에 모두 체크해요.', 2600)
      const unchecked = `[...document.querySelectorAll('input[type=checkbox]')].filter(c => !c.checked)`
      const boxes = await p.ev(`${unchecked}.length`)
      for (let i = 0; i < boxes; i++) await p.click(`(${unchecked}[0].closest('label') ?? ${unchecked}[0])`, { pause: 250 })
      await p.say('[신청하기]를 누르면 신청이 끝나요.', 2400)
      await p.click(button('신청하기'))
      await p.waitFor(`document.body.innerText.includes('신청이 접수됐어요')`)
      await p.ev('window.__capTop(false)')  // [신청하기] 때 위로 올린 자막을 접수 화면에서는 다시 아래로
      await p.say('담당자가 확인하고 승인하면\n이메일로 학급 코드가 와요.', 3400)
      await approve()
      const mail = await lastMail()
      if (!mail) throw new Error('승인 메일이 가짜 메일함에 없어요')
      const pw = mail.html.match(/href="(http:\/\/localhost:3100\/teacher\/password[^"]+)"/)?.[1]?.replace(/&amp;/g, '&')
      if (!pw) throw new Error('승인 메일에 [비밀번호 정하기] 링크가 없어요')
      // 메일 글자의 로컬 주소는 그리기 전에 바꾼다(링크 주소는 화면에 보이지 않는다)
      const shown = mail.html.split('http://localhost:3100').join('https://lidislab.com')
      const frame = '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#eef1f6;font-family:\'Apple SD Gothic Neo\',sans-serif">'
        + '<div style="max-width:760px;margin:24px auto;background:#fff;border-radius:14px;box-shadow:0 2px 10px rgb(0 0 0/.08)">'
        + `<div style="padding:16px 24px;border-bottom:1px solid #e4e7ec;font-size:14px;color:#6b7482">받은편지함 · <b style="color:#1b2230">${mail.subject}</b></div>`
        + `<div style="padding:8px 12px">${shown}</div></div>`
      await p.goto('data:text/html;charset=utf-8,' + encodeURIComponent(frame))
      await p.say('승인 메일에 학급 코드가 있어요.', 2800)
      await p.mark(`[...document.querySelectorAll('a')].find(a => a.textContent.trim() === '비밀번호 정하기')`,
        '처음이면 [비밀번호 정하기]를 눌러\n선생님 페이지 비밀번호를 정해요.', 3600)
      await p.goto(pw)
      await p.mark(`[...document.querySelectorAll('b')].find(b => b.textContent.trim() === ${JSON.stringify(T.email)})?.parentElement`,
        '이메일이 아이디예요.\n비밀번호를 두 번 넣어요.', 2800)
      await p.type(`document.querySelector('#p-new')`, T.password, { delay: 30 })
      await p.type(`document.querySelector('#p-again')`, T.password, { delay: 30 })
      // 버튼을 먼저 가리킨다 — 화면 아래쪽 버튼이라 자막이 위로 올라가 버튼을 가리지 않는다
      await p.mark(button('저장하고 들어가기'), '[저장하고 들어가기]를 누르면\n선생님 페이지가 열려요.', 2800)
      await p.click(button('저장하고 들어가기'))
      await p.waitFor(`location.pathname === '/teacher' && document.body.innerText.includes('검사 진행')`, 20000)
      await p.sleep(800)
      await p.say('이제 선생님 페이지에서 검사를 시작해요.', 3000)
      await p.hush()
      await p.card('다음 영상: 선생님 페이지 사용법', 'lidislab.com/guide에서 볼 수 있어요')
    },
  },

  teacher: {
    async prepare() {
      const has = sql(`select count(*) from teacher_accounts where email = '${T.email}' and password_hash is not null`).trim()
      if (has !== '1') throw new Error('apply 영상을 먼저 찍어 주세요(가짜 선생님 계정과 비밀번호가 필요해요)')
      fakeResults()
    },
    async run(p) {
      const dialogBtn = text => button(text, '[role=dialog] button, dialog button')
      const filter = text => startsWith(text, '[aria-label="판정으로 걸러 보기"] button')
      const resultsTable = `[...document.querySelectorAll('table')].find(t => t.textContent.includes('판정'))`
      await p.card('선생님 페이지 사용법')
      await p.goto(`${BASE}/teacher/login`)
      // 로그인 칸 전체를 가리킨다 — 자막이 위로 올라가 [들어가기]를 가리지 않는다
      await p.mark(`document.querySelector('main form')`, 'lidislab.com/teacher에서\n신청한 이메일과 비밀번호로 들어가요.', 3600)
      await p.type(`document.querySelector('#t-email')`, T.email, { delay: 30 })
      await p.type(`document.querySelector('#t-pw')`, T.password, { delay: 30 })
      await p.click(button('들어가기'))
      await p.waitFor(`location.pathname === '/teacher' && document.body.innerText.includes('검사 진행')`, 20000)
      await p.sleep(800)
      await p.mark(`[document.querySelector('main h1'), document.querySelector('main h1 + p')]`,
        '선생님 페이지예요.\n맨 위에 반과 학급 코드가 있어요.', 3600)
      await p.mark(`document.querySelector('#steps-title')?.closest('section')`, '「검사 진행」의 네 단계를 차례대로 해요.\n지금 할 단계는 버튼이 파랗게 칠해져 있어요.', 4400)
      await p.mark(button('기록지 인쇄'), '① 검사 전에 [기록지 인쇄]로 학생마다\n쓰기 기록지를 한 장씩 뽑아 나눠 줘요.', 4400)
      await p.mark(button('검사 실시'), '② [검사 실시]를 누르고 한 번 더 확인하면\n이 기기가 학생 검사 화면으로 바뀌어요.', 4000)
      await p.click(button('검사 실시'))
      await p.say('태블릿 같은 다른 기기에서는\nlidislab.com에서 학급 코드를 넣으면 돼요.', 4200)
      await p.click(dialogBtn('취소'))
      await p.mark(button('스캔본 올리기'), '③ 검사가 끝나면 쓰기 기록지를 스캔해\n[스캔본 올리기]로 올려요.', 4200)
      await p.say('반 전체를 한 파일로 올려도 돼요.\n기록지 QR 코드로 학생마다 자동으로 나뉘어요.', 4400)
      await p.mark(button('결과지 받기'), '④ 채점이 끝나면 [결과지 받기]를 눌러요.', 4000)
      await p.mark(resultsTable, '학생별 결과는 여기서 봐요.\n과제별 점수와 판정이 나와요.', 4400)
      await p.mark(`document.querySelector('[aria-label="판정으로 걸러 보기"]')`, '판정은 양호·주의·위험으로 나와요.', 3400)
      await p.click(filter('위험'))
      await p.say('[위험]을 누르면 판정이 위험인 학생만 보여요.', 3200)
      await p.mark(startsWith('위험', 'button.btn-ghost'), '화면에 남은 학생의 결과지는\n[위험 1명 결과지 받기]로 한 번에 받아요.', 3800)
      await p.click(filter('전체'))
      // 한 명을 체크해 버튼 글자(「선택한 1장 받기」)가 자막과 같고 눌러지는 모습으로 보이게 — 화면에서만 바뀌고 데이터는 그대로다
      const firstRow = `document.querySelector('[aria-label="1번 김하늘 전체 선택"]')`
      await p.click(firstRow)
      await p.mark(startsWith('선택한 1장'), '원하는 학생만 체크해서\n[선택한 1장 받기]로 받을 수도 있어요.', 4200)
      await p.click(firstRow)
      await p.mark(button('명단에서 빼기'), '전학 간 학생은 이름 아래\n[명단에서 빼기]를 눌러요.', 4000)
      await p.mark(button('학생 추가'), '전학 온 학생은 [학생 추가]로 넣어요.', 3400)
      await p.mark(button('문항 보기'), '받아쓰기 문항은 맨 아래에 있어요.\n[문항 보기]를 누르면 펼쳐져요.', 3800)
      // 문항 글자는 녹화에서만 흐리게 — 가짜 문항이지만 영상에 문항 목록이 남지 않게
      await p.ev(`document.head.append(Object.assign(document.createElement('style'), { textContent: '#dictation-body ol { filter: blur(7px) }' }))`)
      await p.click(button('문항 보기'))
      await p.waitFor(`${button('PDF 받기')}`, 15000)
      await p.mark(button('PDF 받기'), '맡은 반에 맞는 문항이 나와요.\n[PDF 받기]로 내려받을 수 있어요.', 3800)
      await p.click(button('접기'))
      await p.ev('window.scrollTo({ top: 0, behavior: "smooth" })'); await p.sleep(1000)
      await p.mark(`[...document.querySelectorAll('header a')].find(a => a.textContent.trim() === '사용법 영상')`,
        '이 영상은 위의 [사용법 영상]에서\n다시 볼 수 있어요.', 3600)
      await p.mark(button('나가기'), '일이 끝나면 [나가기]를 눌러 주세요.\n들어온 지 3시간이 지나면 저절로 닫혀요.', 4200)
      await p.mark(button('검사 실시'), '이제 이 기기에서 검사를 시작해 볼게요.\n[검사 실시]를 눌러요.', 3800)
      await p.click(button('검사 실시'))
      await p.mark(dialogBtn('이 기기에서 시작'), '[이 기기에서 시작]을 누르면\n선생님 페이지가 닫히고 학생 검사 화면이 열려요.', 4200)
      await p.click(dialogBtn('이 기기에서 시작'))
      await p.waitFor(`location.pathname === '/'`, 20000)
      await p.sleep(1500)
      await p.mark(`document.querySelector('#code')`, '학생 검사 화면이에요.\n학급 코드가 미리 들어가 있어요.', 3800)
      await p.mark(`[document.querySelector('label[for=pick]'), document.querySelector('#pick')]`, '검사할 학생을 골라 시작해요.', 3200)
      await p.mark(`[...document.querySelectorAll('a')].find(a => a.textContent.trim() === '선생님 페이지로 가기')`,
        '선생님 페이지로 돌아갈 때는\n[선생님 페이지로 가기]를 눌러요.', 4200)
      // 학생 PC에서 바로 시작하기 — 선생님 페이지를 거치지 않는 길(담당자가 헷갈리실까 봐, 사용자 요청 2026-12-14).
      // 기억된 학급 코드를 지워 처음 쓰는 학생 PC처럼 보이게 한다(녹화 브라우저의 localStorage만). 코드는 세션을 만들 때 저장된다(app/page.tsx saveClassCode)
      const code = sql(`select code from class_codes where teacher_email = '${T.email}' and status = 'active' limit 1`).trim()
      await p.hush()
      // 제목 카드는 다른 페이지(data:)를 띄우므로 지우기는 카드 **앞**, 앱 주소에 있을 때 한다
      await p.ev('localStorage.clear()')
      await p.card('학생 PC에서 바로 시작하기', '선생님 페이지를 거치지 않아도 돼요')
      await p.goto(`${BASE}/`)
      await p.mark(`document.querySelector('#code')`, '학생 PC에서는 lidislab.com을 열어요.\n이 화면이 바로 학생 검사 화면이에요.', 3800)
      await p.type(`document.querySelector('#code')`, code, { delay: 120 })
      await p.mark(button('확인'), '학급 코드를 넣고 [확인]을 눌러요.', 3000)
      await p.click(button('확인'))
      await p.waitFor(`document.querySelector('#pick')?.offsetParent`, 15000)
      await p.mark(`[document.querySelector('label[for=pick]'), document.querySelector('#pick')]`, '우리 반 명단이 나와요.\n검사할 학생을 골라 시작해요.', 3800)
      await p.say('첫 학생 검사를 시작하면\n그 PC가 학급 코드를 기억해요.', 3600)
      await p.say('다음 학생부터는 코드를 넣지 않아도\n명단이 바로 나와요.', 3600)
      await p.say('lidislab.com을 즐겨찾기에\n넣어 두면 더 편해요.', 3200)
      await p.hush()
      await p.card('궁금한 점은 담당자에게 물어봐 주세요', '이 영상은 lidislab.com/guide에서 다시 볼 수 있어요')
    },
  },
}
