// lib/mail.ts — 메일 발송 단일 창구(서버 전용 — 클라이언트에서 import 금지).
// 발송은 Resend HTTP API에 POST 한 번이라 SDK를 넣지 않는다(의존성·번들 증가 없음).
//
// 이 앱이 보내는 메일은 세 종류다:
//  ① 새 신청 알림 → 관리자        ② 승인·학급 코드 안내 → 교사
//  ③ 선생님 페이지 비밀번호 정하기 링크 → 교사(학급에 등록된 주소로만)
//  ④ 학급 명단 전원 제출 + 쓰기 스캔본 모두 올라옴 → 관리자      ⑤ 학급 명단 전원 채점 완료 → 교사(둘 다 자동, 학기마다 한 번 — lib/class-notice)
// (시작 화면 [결과지 받기]가 보내던 결과지 링크 메일은 선생님 페이지로 옮기며 없앴다 — 2026-11-29, 체크리스트 3.16)
// 문구는 templates 절에 모아 두고, 담당자 확정본이 오면 그 함수만 갈아 끼운다.
import { env } from './env'
import { GUIDE_LEAD, OTHER_LINES, WRITING_PREVIEW_TITLE, classLabel, classesPhrase, directStartLine, gradeClassLabel, guideUrl, loginLine, progressSteps, roleLabel, writingNoticeLead, type ApprovalNotice } from './format'

const ENDPOINT = 'https://api.resend.com/emails'

export type MailResult = { ok: true; id: string } | { ok: false; error: string }

export interface Mail {
  to: string
  subject: string
  html: string
}

/**
 * 메일 한 통 발송. 던지지 않고 결과형으로 돌려준다(lib/http.ts와 같은 관례) —
 * 메일 실패로 신청·승인 자체가 실패하면 안 되므로, 호출부가 실패를 조용히 기록하고 넘어갈 수 있어야 한다.
 *
 * **MAIL_TO_OVERRIDE가 설정돼 있으면 수신자를 그 주소로 강제한다.**
 * 개발·스테이징에서 실수로 진짜 교사에게 메일이 나가는 것을 막는 안전장치이며,
 * 도메인 인증 전 Resend 샌드박스가 *가입 이메일로만* 발송을 허용하는 제약도 이걸로 넘긴다.
 * 원래 수신자를 본문 머리에 적어, 수신자 결정 로직까지 눈으로 검증할 수 있게 한다.
 *
 * **MAIL_REPLY_TO가 있으면 답장 주소(Reply-To)로 싣는다**(사용자 확정 2026-10-13 — 담당자 회신 아님). 보내는 주소
 * `noreply@`에는 받는 메일함이 없어 선생님이 [답장]을 누르면 반송됐다. 주소는 환경변수로만 받는다 — 저장소가 공개라
 * 연락처를 코드에 두지 않는다(「연락처 값을 앱에 두지 않는다」 사용자 확정 2026-09-22와 같은 방침). 테스트 발송
 * (override)에는 싣지 않는다 — 개발자가 시험 메일에 답장하면 담당자 메일함으로 간다.
 */
export async function sendMail({ to, subject, html }: Mail): Promise<MailResult> {
  const override = process.env.MAIL_TO_OVERRIDE?.trim()
  const replyTo = override ? '' : process.env.MAIL_REPLY_TO?.trim()
  if (override) {
    html = `<p style="background:#FCF4E4;border:1px solid #96660C33;border-radius:8px;padding:10px 12px;
      font:13px/1.6 sans-serif;color:#3A4256;margin:0 0 16px">
      테스트 발송 — 원래 수신자: <b>${escapeHtml(to)}</b></p>` + html
    to = override
    subject = `[테스트] ${subject}`
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env('RESEND_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: env('MAIL_FROM'), to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
    })
    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string }
    if (!res.ok) return { ok: false, error: data.message ?? `발송 실패 (${res.status})` }
    if (!data.id) return { ok: false, error: '발송 응답에 id가 없습니다' }
    return { ok: true, id: data.id }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : '발송 중 오류' }
  }
}

/** 메일 본문에 사용자 입력을 넣기 전 이스케이프 — 학교명·교사명이 그대로 들어간다. */
export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

// ── 문구 ───────────────────────────────────────────────────────────
// 사용자 확정 2026-08-22. 이전 판은 "개발용 초안"이었고 교사가 실제로 묻는 것(얼마나 걸리나 ·
// 무엇이 필요하나 · 코드를 잃으면)에 답하지 않았다.
//
// 말투는 **「-다」체**다 — 담당자 확정(인계 확인 사항 PDF 2026-10-12판 회신, 2026-10-22 사용자 전달 — 회신 날짜는 저장소에 없다)
// 「승인 메일에서 '-요', '-다'체가 섞여있어서, '-다'체로 일괄 수정되면 좋겠습니다」. 부탁은 「~해 주시기 바랍니다」, 인사도
// 「안녕하십니까」. lib/format의 승인 안내 문장(평문·[안내 문구 복사]가 함께 쓴다)도 같다 — tests/mail.test.ts가 두 채널을 핀한다.
// 받아쓰기 문항(2학년은 「…요」 문장)은 검사지 원문이라 손대지 않는다.
//
// ⚠️ 승인 메일은 **코드 전달이 목적**이라 짧게 유지한다. 소요 시간·준비물·보호자 동의 조건을
// 담은 「검사 전에 확인해 주세요」 블록은 실제 발송본을 검수한 뒤 뺐다(사용자 확정 2026-08-22)
// — 그 내용은 신청 화면(`app/apply`의 `SURVEY_NOTICE`)에서 교사가 **이미 읽고 체크한 것**이라
// 중복이었다. 다시 넣자는 말이 나오면 각 문장의 근거는 그쪽 상수 주석에 있다.
// ⚠️ 승인 안내는 **3채널**이다 — 이 파일의 approvedMail(HTML), lib/format의 approvalNoticeText
// (관리자가 카톡·문자로 붙여넣는 평문), 그리고 관리자 화면의 [안내 문구 복사]. 한쪽만 고치면
// 채널에 따라 안내가 갈린다(tests/mail.test.ts가 필수 정보 존재를 대조한다).

// 링크는 전부 target="_blank"로 연다 — 학교 웹메일(한림대 등)은 target 없는 링크를 자기 화면의 iframe에
// 띄우는데, 앱은 클릭재킹 방어로 프레임 안 표시를 막아(next.config.ts·proxy.ts) 「연결을 거부했습니다」가 뜬다
// (2026-10-12 실제 발생). 헤더를 풀지 말 것. tests/mail.test.ts가 세 메일의 모든 <a>를 핀한다.
const C = {
  ink: '#0E1526', soft: '#3A4256', mute: '#6E7994',
  line: '#E3E8F3', well: '#F7F9FE', blue: '#2F6BFF', blueWell: '#EDF2FF',
} as const

const FONT = `-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif`

/** 꼬리말 — 이 메일이 왜 이 주소로 왔는지. 메일마다 받는 주소의 출처가 다르다: 승인 안내는 교사가 신청서에 적은
 *  주소, 비밀번호 링크는 학급에 등록된 선생님 주소(관리자가 직접 발급한 학급은 신청이 없다), 신청 알림은 관리자 알림
 *  주소다. 모두 「신청하신 주소로」라고 적어 관리자 알림·직접 발급 학급의 메일이 틀린 말을 했다(2026-10-12 점검). */
const FOOTER = {
  applied: '이 메일은 신청하신 주소로 발송됐습니다.',
  admin: '이 메일은 관리자 알림 주소로 발송됐습니다.',
  account: '이 메일은 학급에 등록된 선생님 주소로 발송됐습니다.',
} as const

/** 메일 골격 — 이름표(누가 보낸 메일인지)를 위에 두고 본문을 감싼다. 교사가 받은 편지함에서
 *  다시 찾을 물건이라 제목만으로 판별되지 않을 때 이 띠가 단서가 된다. */
// word-break:keep-all — 없으면 한국어 문장이 낱말 중간에서 줄을 바꾼다(「할 수 / 있습니다」, 2026-12-15 시험 발송에서 발견).
// 주소처럼 끊을 곳이 없는 긴 글자는 그 요소에 break-all을 따로 준다.
const WRAP = (body: string, footer: string) => `<div style="font:15px/1.7 ${FONT};color:${C.ink};max-width:560px;word-break:keep-all">
  <p style="margin:0 0 20px;padding:0 0 14px;border-bottom:2px solid ${C.blue};
    font-size:13px;font-weight:800;letter-spacing:.02em;color:${C.blue}">읽기 선별검사</p>
  ${body}
  <hr style="border:0;border-top:1px solid ${C.line};margin:26px 0 12px">
  <p style="font-size:12px;color:${C.mute};margin:0;line-height:1.6">
    초등학교 읽기 선별검사 · ${footer}</p></div>`

/** 소제목 — 메일에서는 h3보다 이 형태가 클라이언트별 여백 차이가 적다. */
const H = (text: string) => `<p style="margin:24px 0 8px;font-size:13px;font-weight:800;
  color:${C.soft};letter-spacing:.02em">${text}</p>`

/** 파란 버튼 — 메일마다 같은 모양. 링크는 새 탭(위 주석) */
const BUTTON = (href: string, label: string) => `<a target="_blank" rel="noopener noreferrer" href="${escapeHtml(href)}"
  style="background:${C.blue};color:#fff;text-decoration:none;border-radius:9px;padding:12px 22px;
  display:inline-block;font-weight:700;font-size:15px">${label}</a>`

const UL = (items: string[]) => `<ul style="margin:0;padding:0 0 0 18px;font-size:14px;
  color:${C.soft};line-height:1.75">${items.map(i => `<li style="margin:0 0 4px">${i}</li>`).join('')}</ul>`

/** ① 새 신청이 들어왔을 때 관리자에게 */
export function applyNoticeMail(v: {
  schoolName: string; grade: number; classNo: number; teacherName: string; childCount: number; adminUrl: string
  /** 한 신청서의 반 수(기초학습 담당은 여럿) — 둘 이상이면 「외 N개 반」. 학생 수는 모든 반 합 */
  classCount?: number
  role?: 'homeroom' | 'basic'
}): Mail {
  const more = (v.classCount ?? 1) > 1 ? ` 외 ${(v.classCount ?? 1) - 1}개 반` : ''
  const where = `${v.schoolName} ${gradeClassLabel(v.grade, v.classNo)}${more}`
  return {
    to: '', // 호출부가 관리자 주소를 채운다
    subject: `[읽기 선별검사] 새 신청 — ${where} ${v.teacherName} 선생님 (${v.childCount}명)`,
    html: WRAP(`
      <h2 style="font-size:19px;margin:0 0 4px;font-weight:800">승인 대기 신청이 있습니다</h2>
      <p style="margin:0 0 18px;font-size:14px;color:${C.mute}">
        승인하면 선생님께 학급 코드가 자동으로 발송됩니다. 승인 전에는 코드가 전달되지 않습니다.</p>
      <table style="font-size:14px;border-collapse:collapse;background:${C.well};
        border:1px solid ${C.line};border-radius:10px;padding:4px">
        <tr><td style="padding:8px 16px 4px 14px;color:${C.mute};white-space:nowrap">학급</td>
            <td style="padding:8px 14px 4px 0"><b>${escapeHtml(where)}</b></td></tr>
        <tr><td style="padding:4px 16px 4px 14px;color:${C.mute};white-space:nowrap">${roleLabel(v.role)}</td>
            <td style="padding:4px 14px 4px 0">${escapeHtml(v.teacherName)} 선생님</td></tr>
        <tr><td style="padding:4px 16px 10px 14px;color:${C.mute};white-space:nowrap">등록 학생</td>
            <td style="padding:4px 14px 10px 0">${v.childCount}명</td></tr>
      </table>
      <p style="margin:20px 0 0"><a target="_blank" rel="noopener noreferrer" href="${escapeHtml(v.adminUrl)}"
        style="background:${C.blue};color:#fff;text-decoration:none;border-radius:9px;padding:12px 20px;
        display:inline-block;font-weight:700;font-size:14px">명단 확인하고 승인하기</a></p>
      <p style="font-size:13px;color:${C.mute};margin:14px 0 0">
        승인 화면에서 등록된 명단을 먼저 확인하실 수 있습니다.</p>`, FOOTER.admin),
  }
}

/** ② 승인 후 교사에게 — 학급 코드 전달.
 *  교사가 **보관하는 유일한 물건**이므로 검사를 시작할 수 있는 정보가 다 있어야 한다.
 *  코드 재발급 경로가 없어(관리자에게 문의하는 수밖에) 보관을 명시적으로 부탁한다.
 *
 *  문의처는 「담당자에게 문의」까지만 적는다(사용자 확정 2026-09-22) — 연락처 값을 앱에 두지
 *  않는다. 교사는 코드를 전달받은 경로(담당자)를 이미 알고 있다. 이 방침은 approvalNoticeText
 *  (lib/format.ts)·비밀번호 링크 메일(teacherLinkMail)·결과 페이지 만료 화면이 함께 따른다. */
export function approvedMail(v: ApprovalNotice & {
  /** [비밀번호 정하기] 링크(7일) — 아직 비밀번호를 정하지 않은 선생님에게만(체크리스트 3.21). 메일에만 싣고 평문·복사 문구에는 없다 */
  passwordUrl?: string
}): Mail {
  const one = v.classes.length === 1
  const first = v.classes[0]
  const where = one ? `${v.schoolName} ${gradeClassLabel(first.grade, first.classNo)}` : `${v.schoolName} ${v.classes.length}개 반`
  const teacherUrl = `${v.surveyUrl}/teacher`
  const many = v.writings.length > 1
  const codeBox = one ? `
      <div style="border:1.5px solid ${C.blue};background:${C.blueWell};border-radius:12px;
        padding:16px 18px;margin:0 0 20px">
        <p style="margin:0 0 6px;font-size:12px;font-weight:800;color:${C.blue};letter-spacing:.04em">학급 코드</p>
        <p style="margin:0;font-size:32px;font-weight:800;letter-spacing:.1em"
          translate="no">${escapeHtml(first.code)}</p>
        <p style="margin:6px 0 0;font-size:12.5px;color:${C.soft}">${escapeHtml(where)}</p>
      </div>` : `
      <div style="border:1.5px solid ${C.blue};background:${C.blueWell};border-radius:12px;
        padding:14px 18px;margin:0 0 20px">
        <p style="margin:0 0 8px;font-size:12px;font-weight:800;color:${C.blue};letter-spacing:.04em">학급 코드</p>
        <table style="border-collapse:collapse;font-size:15px">${v.classes.map(c => `
          <tr><td style="padding:3px 18px 3px 0;color:${C.soft}">${escapeHtml(gradeClassLabel(c.grade, c.classNo))}</td>
              <td style="padding:3px 0;font-size:20px;font-weight:800;letter-spacing:.08em" translate="no">${escapeHtml(c.code)}</td></tr>`).join('')}
        </table>
      </div>`
  return {
    to: '', // 호출부가 교사 주소를 채운다
    subject: one ? `[읽기 선별검사] ${where} 학급 코드 ${first.code}` : `[읽기 선별검사] ${where} 학급 코드`,
    html: WRAP(`
      <p style="margin:0 0 6px">${escapeHtml(v.teacherName)} 선생님, 안녕하십니까.</p>
      <p style="margin:0 0 20px">${escapeHtml(classesPhrase(v.schoolName, v.classes))}의 읽기 선별검사 신청을 확인했습니다.</p>
      ${codeBox}

      <p style="margin:0 0 4px;font-size:16px;font-weight:800">${v.passwordUrl ? '먼저 비밀번호를 정해 주시기 바랍니다' : '선생님 페이지에서 검사를 진행합니다'}</p>
      <p style="margin:0;font-size:14px;color:${C.soft}">${escapeHtml(loginLine({ withButton: !!v.passwordUrl }))}</p>
      <p style="margin:12px 0 0">${BUTTON(v.passwordUrl ?? teacherUrl, v.passwordUrl ? '비밀번호 정하기' : '선생님 페이지 열기')}</p>
      ${v.passwordUrl ? `<p style="margin:8px 0 0;font-size:13px;color:${C.mute}">이 버튼은 7일 동안 한 번만 쓸 수 있습니다.</p>` : ''}
      <p style="margin:4px 0 0;font-size:13px;color:${C.mute}">선생님 페이지 주소
        <a target="_blank" rel="noopener noreferrer" href="${escapeHtml(teacherUrl)}" style="color:${C.blue};word-break:break-all">${escapeHtml(teacherUrl)}</a></p>
      <p style="margin:4px 0 0;font-size:13px;color:${C.mute}">${escapeHtml(GUIDE_LEAD)}
        <a target="_blank" rel="noopener noreferrer" href="${escapeHtml(guideUrl(v.surveyUrl))}" style="color:${C.blue};word-break:break-all">${escapeHtml(guideUrl(v.surveyUrl))}</a></p>

      ${H('검사 진행(선생님 페이지)')}
      <table style="border-collapse:collapse;font-size:14px;line-height:1.6">${progressSteps(v.writings.map(w => w.kind)).map(([b, t], i) => `
        <tr><td style="padding:0 10px 10px 0;vertical-align:top"><span style="display:inline-block;width:22px;height:22px;border-radius:11px;
              background:${C.blue};color:#fff;font-size:12px;font-weight:800;text-align:center;line-height:22px">${i + 1}</span></td>
            <td style="padding:0 0 10px;color:${C.soft}"><b style="color:${C.ink}">${escapeHtml(b)}</b><br>${escapeHtml(t)}</td></tr>`).join('')}
      </table>
      <p style="margin:2px 0 0;font-size:13px;color:${C.mute}">${escapeHtml(directStartLine(v.surveyUrl))}</p>

      ${H('그 밖에')}
      ${UL(OTHER_LINES.map(escapeHtml))}

      <div style="margin:24px 0 0;padding:4px 16px 14px;background:${C.well};border:1px solid ${C.line};border-radius:10px">
      ${H(WRITING_PREVIEW_TITLE)}${v.writings.map(w => `
      <p style="margin:0 0 6px;font-size:13px;color:${C.soft};line-height:1.7">${escapeHtml(writingNoticeLead(w, { withGrade: many }))}</p>
      <ol style="margin:0 0 8px;padding:0 0 0 26px;font-size:14px;line-height:1.75">${
        w.items.map(t => `<li style="margin:0 0 2px">${escapeHtml(t)}</li>`).join('')}</ol>`).join('')}
      </div>`, FOOTER.applied),
  }
}

/** ③ 선생님 페이지 [비밀번호 정하기] 링크 — 로그인 화면의 「처음 오셨거나 비밀번호를 잊으셨나요?」(체크리스트 3.6·3.9).
 *  임시 비밀번호를 보내지 않고 선생님이 직접 정하게 한다 — 메일에 비밀번호가 남지 않는다(담당자 확인 2026-11-29).
 *  처음(setup)은 7일, 찾기(reset)는 30분, 한 번 쓰면 끝난다(사용자 확정 2026-11-29). 주소는 학급에 등록된 이메일로만 간다. */
export function teacherLinkMail(v: { url: string; purpose: 'setup' | 'reset' }): Mail {
  const setup = v.purpose === 'setup'
  return {
    to: '',
    subject: `[읽기 선별검사] 선생님 페이지 비밀번호 ${setup ? '정하기' : '다시 정하기'}`,
    html: WRAP(`
      <p style="margin:0 0 6px">선생님, 안녕하세요.</p>
      <p style="margin:0 0 20px">${setup
        ? '선생님 페이지에 들어갈 비밀번호를 정해 주세요. 아이디는 이 메일 주소예요.'
        : '선생님 페이지 비밀번호를 다시 정하실 수 있어요. 아이디는 이 메일 주소예요.'}</p>
      <p style="margin:0"><a target="_blank" rel="noopener noreferrer" href="${escapeHtml(v.url)}"
        style="background:${C.blue};color:#fff;text-decoration:none;border-radius:9px;padding:12px 20px;
        display:inline-block;font-weight:700;font-size:14px">비밀번호 정하기</a></p>
      <p style="margin:14px 0 0;font-size:13px;color:${C.mute};word-break:break-all">
        버튼이 열리지 않으면 이 주소를 복사해 주세요:<br>
        <a target="_blank" rel="noopener noreferrer" href="${escapeHtml(v.url)}" style="color:${C.blue}">${escapeHtml(v.url)}</a></p>
      <p style="margin:24px 0 0;padding:12px 14px;background:${C.well};border:1px solid ${C.line};
        border-radius:10px;font-size:13px;color:${C.soft};line-height:1.7">
        이 링크는 <b>${setup ? '7일' : '30분'}</b> 동안, 한 번만 쓸 수 있어요. 지나면 선생님 페이지 로그인 화면에서
        「처음 오셨거나 비밀번호를 잊으셨나요?」를 눌러 다시 받아 주세요.<br>
        직접 요청하지 않으셨다면 이 메일은 지워 주세요.</p>`, FOOTER.account),
  }
}

/** ④ 학급 명단 전원이 검사를 제출하고 쓰기 스캔본까지 모두 올라왔을 때 관리자에게(lib/class-notice, 학기마다 한 번). 담당자 질문 2026-12-15 「검사 완료가 됐을 때
 *  관리자가 바로 알 수 있는 방법」 — 기준은 학급(담당자 회신 같은 날 「기초학력 담당 교사는 여러 반이니 학급이 완료되는 기준」).
 *  자동 발송은 사용자 확정(2026-12-15). 스캔본까지 기다리는 것은 담당자 확정(2026-12-28) — 그래서 읽기, 쓰기를 모두
 *  채점할 수 있다고 적는다. */
export function classTestedMail(v: {
  schoolName: string; grade: number; classNo: number; teacherName: string; role?: 'homeroom' | 'basic'; childCount: number; adminUrl: string
}): Mail {
  // 메일 안에서는 「1-2」보다 「1학년 2반」이 바로 읽힌다(목록 좁은 칸용 gradeClassLabel을 쓰지 않는다)
  const where = `${v.schoolName} ${classLabel(v.grade, v.classNo)}`
  return {
    to: '', // 호출부가 관리자 주소를 채운다
    subject: `[읽기 선별검사] 검사 완료 — ${where} ${v.teacherName} 선생님 (${v.childCount}명)`,
    html: WRAP(`
      <h2 style="font-size:19px;margin:0 0 18px;font-weight:800">학급 검사가 모두 끝났습니다</h2>
      <table style="font-size:14px;border-collapse:collapse;background:${C.well};border:1px solid ${C.line};border-radius:10px">
        <tr><td style="padding:8px 16px 4px 14px;color:${C.mute};white-space:nowrap">학급</td>
            <td style="padding:8px 14px 4px 0"><b>${escapeHtml(where)}</b></td></tr>
        <tr><td style="padding:4px 16px 4px 14px;color:${C.mute};white-space:nowrap">${roleLabel(v.role)}</td>
            <td style="padding:4px 14px 4px 0">${escapeHtml(v.teacherName)} 선생님</td></tr>
        <tr><td style="padding:4px 16px 10px 14px;color:${C.mute};white-space:nowrap">제출</td>
            <td style="padding:4px 14px 10px 0">명단 ${v.childCount}명 모두(쓰기 스캔본 포함)</td></tr>
      </table>
      <p style="margin:18px 0 0;font-size:14px;color:${C.soft}">
        지금부터 읽기와 쓰기를 모두 채점하실 수 있습니다.<br>
        쓰기 스캔본은 「스캔본 채점」 탭에 있습니다.</p>
      <p style="margin:20px 0 0">${BUTTON(v.adminUrl, '관리자 페이지로 가기')}</p>`, FOOTER.admin),
  }
}

/** ⑤ 학급 명단 전원의 채점(읽기, 쓰기 세 과제)이 끝났을 때 그 학급 선생님에게(lib/class-notice, 학기마다 한 번). 담당자 질문
 *  2026-12-15 「채점이 완료됐을 때 선생님이 알 수 있는 방법」 — 자동 발송, 받는 사람은 사용자 확정(2026-12-15).
 *  말투는 승인 메일과 같은 「-다」체. */
export function scoredNoticeMail(v: { schoolName: string; grade: number; classNo: number; teacherUrl: string }): Mail {
  const where = `${v.schoolName} ${classLabel(v.grade, v.classNo)}`
  return {
    to: '',
    subject: `[읽기 선별검사] ${where} 결과지가 준비됐습니다`,
    html: WRAP(`
      <p style="margin:0 0 14px">선생님, 안녕하십니까.</p>
      <p style="margin:0 0 6px"><b>${escapeHtml(where)}</b> 검사의 채점이 모두 끝났습니다.</p>
      <p style="margin:0 0 22px">선생님 페이지에 로그인하시면 결과지를 받으실 수 있습니다.</p>
      <p style="margin:0">${BUTTON(v.teacherUrl, '선생님 페이지로 가기')}</p>`, FOOTER.account),
  }
}
