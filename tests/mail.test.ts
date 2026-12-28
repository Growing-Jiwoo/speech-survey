// 메일 발송 — Resend HTTP API를 fetch로 부르므로 fetch를 스텁해 경계에서 검증한다.
// 특히 MAIL_TO_OVERRIDE는 "실수로 진짜 교사에게 나가는 것"을 막는 안전장치라 회귀 핀을 둔다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { approvedMail, applyNoticeMail, classTestedMail, scoredNoticeMail, teacherLinkMail, escapeHtml, sendMail } from '@/lib/mail'
import { approvalNoticeText, type ApprovalNotice, type WritingNotice } from '@/lib/format'
import { formFor, writingPrompts } from '@/lib/forms'

// 받아쓰기 문항 — 테스트는 키가 없어 가짜 양식 문항이다(실제 낱말을 테스트에 적지 않는다, tests/README)
const W = (grade: number) => { const f = formFor(grade, 2); return { semester: 2 as const, kind: f.writing.kind, items: writingPrompts(f) } }
/** 한 반짜리 값을 승인 안내 모양(ApprovalNotice)으로 — 대부분의 테스트는 담임 한 반이다 */
type One = { teacherName: string; schoolName: string; grade: number; classNo: number; code: string; surveyUrl: string; writing: WritingNotice }
const A = (v: One): ApprovalNotice => ({ teacherName: v.teacherName, schoolName: v.schoolName,
  classes: [{ grade: v.grade, classNo: v.classNo, code: v.code }], surveyUrl: v.surveyUrl, writings: [v.writing] })

const okResponse = (id = 'msg_1') =>
  new Response(JSON.stringify({ id }), { status: 200, headers: { 'Content-Type': 'application/json' } })

const bodyOf = (fetchMock: ReturnType<typeof vi.fn>) =>
  JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test_key')
  vi.stubEnv('MAIL_FROM', 'onboarding@resend.dev')
  vi.stubEnv('MAIL_TO_OVERRIDE', '')
  vi.stubEnv('MAIL_REPLY_TO', '')
  fetchMock = vi.fn().mockResolvedValue(okResponse())
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

const mail = { to: 'teacher@school.kr', subject: '제목', html: '<p>본문</p>' }

describe('sendMail', () => {
  it('Resend에 인증 헤더와 함께 POST한다', async () => {
    const r = await sendMail(mail)
    expect(r).toEqual({ ok: true, id: 'msg_1' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key')
    expect(bodyOf(fetchMock)).toMatchObject({ from: 'onboarding@resend.dev', to: ['teacher@school.kr'] })
  })

  it('실패해도 던지지 않고 결과형으로 돌려준다 — 메일 실패가 신청·승인을 막으면 안 된다', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: '한도 초과' }), { status: 429 }))
    await expect(sendMail(mail)).resolves.toEqual({ ok: false, error: '한도 초과' })
  })

  it('네트워크가 끊겨도 결과형으로 돌려준다', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    await expect(sendMail(mail)).resolves.toEqual({ ok: false, error: 'network down' })
  })

  it('응답에 id가 없으면 실패로 본다', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))
    const r = await sendMail(mail)
    expect(r.ok).toBe(false)
  })
})

describe('MAIL_TO_OVERRIDE — 실수 발송 방지', () => {
  it('[REGRESSION] 설정되면 수신자를 그 주소로 강제한다', async () => {
    vi.stubEnv('MAIL_TO_OVERRIDE', 'dev@me.test')
    await sendMail(mail)
    expect(bodyOf(fetchMock).to).toEqual(['dev@me.test'])
  })

  it('원래 수신자를 본문에 적어 수신자 결정 로직을 눈으로 확인할 수 있게 한다', async () => {
    vi.stubEnv('MAIL_TO_OVERRIDE', 'dev@me.test')
    await sendMail(mail)
    const sent = bodyOf(fetchMock)
    expect(sent.html).toContain('teacher@school.kr')
    expect(sent.subject).toBe('[테스트] 제목')
  })

  it('비어 있으면 실제 수신자로 나간다 — 도메인 인증 후 이 줄만 비우면 된다', async () => {
    vi.stubEnv('MAIL_TO_OVERRIDE', '   ')
    await sendMail(mail)
    expect(bodyOf(fetchMock).to).toEqual(['teacher@school.kr'])
  })
})

describe('MAIL_REPLY_TO — 답장 받을 곳', () => {
  it('설정되면 Reply-To로 싣는다 — noreply로 가서 반송되지 않게', async () => {
    vi.stubEnv('MAIL_REPLY_TO', ' coordinator@school.test ')
    await sendMail(mail)
    expect(bodyOf(fetchMock).reply_to).toBe('coordinator@school.test')
  })

  it('없거나 비어 있으면 필드를 싣지 않는다', async () => {
    vi.stubEnv('MAIL_REPLY_TO', '')
    await sendMail(mail)
    expect(bodyOf(fetchMock)).not.toHaveProperty('reply_to')
  })

  it('[REGRESSION] 테스트 발송(override)에는 싣지 않는다 — 시험 메일 답장이 담당자에게 가면 안 된다', async () => {
    vi.stubEnv('MAIL_REPLY_TO', 'coordinator@school.test')
    vi.stubEnv('MAIL_TO_OVERRIDE', 'dev@me.test')
    await sendMail(mail)
    expect(bodyOf(fetchMock)).not.toHaveProperty('reply_to')
  })
})

describe('문구', () => {
  it('승인 메일에 학급 코드가 제목과 본문 모두에 들어간다', () => {
    const m = approvedMail(A({ teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }))
    expect(m.subject).toContain('K7M2P9')
    expect(m.html).toContain('K7M2P9')
  })

  it('신청 알림에 학급과 등록 인원이 들어간다', () => {
    const m = applyNoticeMail({ schoolName: '예시초', grade: 1, classNo: 2,
      teacherName: '김담임', childCount: 12, adminUrl: 'https://x.test/admin/codes' })
    expect(m.html).toContain('12명')
    expect(m.subject).toContain('예시초')
  })

  it('[REGRESSION] 학교명·교사명은 이스케이프한다 — 그대로 본문에 들어가는 값이다', () => {
    const m = approvedMail(A({ teacherName: '<script>x</script>', schoolName: '예시초', grade: 1, classNo: 3, code: 'ABC123', surveyUrl: 'https://x.test', writing: W(1) }))
    expect(m.html).not.toContain('<script>')
    expect(m.html).toContain('&lt;script&gt;')
  })

  it('escapeHtml은 따옴표까지 처리한다', () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  })

  it('[REGRESSION] adminUrl에 큰따옴표가 있어도 href 속성을 벗어나지 못한다 — ' +
    '요청 Host 헤더에서 만든 URL이라 신뢰할 수 없다', () => {
    const m = applyNoticeMail({
      schoolName: '예시초', grade: 1, classNo: 2, teacherName: '김담임', childCount: 1,
      adminUrl: 'https://evil.test/"><script>x</script>',
    })
    expect(m.html).not.toContain('"><script>')
    expect(m.html).toContain('href="https://evil.test/&quot;&gt;&lt;script&gt;x&lt;/script&gt;"')
  })

  it('[REGRESSION] 받아쓰기 문항도 이스케이프한다 — 양식 데이터가 메일 HTML에 그대로 들어간다', () => {
    const m = approvedMail(A({ teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'ABC123', surveyUrl: 'https://x.test',
      writing: { semester: 2, kind: 'word', items: ['<b>x</b>'] } }))
    expect(m.html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(m.html).not.toContain('<b>x</b>')
  })

  it('[REGRESSION] surveyUrl도 같은 이유로 이스케이프한다 — 교사에게 나가는 메일이다', () => {
    const m = approvedMail(A({
      teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'ABC123',
      surveyUrl: 'https://evil.test/"><script>x</script>', writing: W(1),
    }))
    expect(m.html).not.toContain('"><script>')
  })
})

// 승인 안내는 메일(HTML)과 관리자 복사용 평문 두 갈래로 나간다. **문장**은 담당자 확정본이 오면
// 통째로 바뀔 예정이라 핀하지 않고(그 시점에 거짓 실패만 낸다), 어느 쪽에서든 빠지면 교사가
// 검사를 시작할 수 없는 **필수 정보의 존재**만 고정한다.
describe('승인 안내 두 채널(approvedMail ↔ approvalNoticeText)', () => {
  it('두 채널이 같은 정보를 담는다 — 교사명·학교·학급·코드·검사 주소', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    const html = approvedMail(A(v)).html
    const text = approvalNoticeText(A(v))
    for (const s of [v.teacherName, v.schoolName, '1-3', v.code, v.surveyUrl, '결과지 받기']) {
      expect(html).toContain(s)
      expect(text).toContain(s)
    }
  })

  // 승인 안내는 코드 전달이 목적이라 짧게 유지한다 — 소요 시간·준비물·보호자 동의 조건은
  // 신청 화면에서 교사가 이미 읽고 체크한 것이므로 두 채널 모두 담지 않는다(사용자 확정
  // 2026-08-22). 한쪽에만 되살아나면 채널에 따라 안내가 갈리므로 **둘 다 없음**을 핀한다.
  it('[REGRESSION] 두 채널 모두 검사 안내를 중복해 담지 않는다', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).not.toContain('15~20분')
      expect(out).not.toContain('헤드셋')
    }
  })

  // 담당자 확정(인계 확인 사항 PDF 2026-10-12판 회신 3번, 2026-10-22 사용자 전달) — 「승인 메일에서 '-요', '-다'체가 섞여있어서,
  // '-다'체로 일괄 수정되면 좋겠습니다」. 받아쓰기 문항(2학년은 「…요」 문장)은 검사지 원문이라 빼고 본다.
  it('두 채널 모두 「-다」체다 — 「-요」로 끝나는 안내 문장이 없다', () => {
    for (const grade of [1, 2]) {
      const v = { teacherName: '김담임', schoolName: '예시초', grade, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: { semester: 2 as const, kind: grade === 1 ? 'word' as const : 'sentence' as const, items: [] } }
      for (const out of [approvedMail(A(v)).html.replace(/<[^>]+>/g, ' '), approvalNoticeText(A(v))]) {
        expect(out).not.toMatch(/요[.(\s]|요$/m)
        expect(out).not.toContain('세요')
      }
    }
  })

  it('[REGRESSION] 반이 0인 단일학급도 두 채널이 같게 표기한다 — 「단일학급 학급」으로 겹치지 않는다(2026-10-22)', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 2, classNo: 0, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(2) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).toContain('예시초 2학년 단일학급의 읽기 선별검사 신청을 확인했습니다.')
      expect(out).not.toContain('단일학급 학급')
    }
    expect(approvalNoticeText(A({ ...v, classNo: 3 }))).toContain('예시초 2-3 학급의 읽기 선별검사 신청을 확인했습니다.')
  })

  it('[REGRESSION] 낱말·문장은 학년이 아니라 양식의 쓰기 과제로 고른다 — 3학년은 2학년 양식(문장 쓰기)이다', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 3, classNo: 1, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(3) }
    expect(v.writing.kind).toBe('sentence')
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).toContain('받아쓰기는 아래 문장으로 진행해')
      expect(out).toContain('화면에 나오는 문장을')
      expect(out).not.toContain('화면에 나오는 낱말을')
    }
  })

  // 2026-12-04 개편 — 선생님 페이지 「검사 진행」과 같은 번호, 같은 버튼 이름의 4단계. 메일에서 본 순서가 페이지에 그대로 보이게
  it('두 채널 모두 「검사 진행」 4단계를 선생님 페이지 버튼 순서대로 담고, 선생님 페이지 주소와 아이디를 알린다', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).toContain('검사 진행(선생님 페이지)')
      let at = -1
      for (const b of ['[기록지 인쇄]', '[검사 실시]', '[스캔본 올리기]', '[결과지 받기]']) { const i = out.indexOf(b); expect(i).toBeGreaterThan(at); at = i }
      expect(out).toContain('https://x.test/teacher')
      expect(out).toContain('아이디는 신청하신 이메일입니다')
      expect(out).toContain('[학생 추가]')
      expect(out).toContain('접속해 학급 코드를 입력하면 검사를 시작할 수 있습니다')
    }
  })
  it('두 채널 모두 선생님 페이지 사용법 영상 주소를 싣는다 — 담당자 제안(2026-12-13 사용자 전달)', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
      expect(out).toContain('선생님 페이지 사용법 영상:')
      expect(out).toContain('https://x.test/guide#teacher')
    }
  })

  // 담당자 요청(2026-10-20 — 스캔본으로 하면 문항을 미리 알아야 한다, 코드 전달 때 문항을 알려 달라)대로 진행 순서 뒤에 문항을 싣는다
  it('두 채널 모두 받아쓰기 문항을 4단계 뒤(맨 아래)에 칸 번호 순서로 담는다 — 1학년은 낱말·2학년은 문장', () => {
    for (const [grade, what] of [[1, '낱말'], [2, '문장']] as const) {
      const v = { teacherName: '김담임', schoolName: '예시초', grade, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(grade) }
      const items = v.writing.items
      expect(items.length).toBeGreaterThan(0)
      for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) {
        expect(out).toContain('받아쓰기 문항(미리 보기)')
        // 참고 자료는 할 일(4단계) 뒤에 — 문항이 중간에 끼면 할 일이 묻힌다(2026-12-04)
        expect(out.indexOf('받아쓰기 문항(미리 보기)')).toBeGreaterThan(out.indexOf('[결과지 받기]'))
        expect(out).not.toContain('스캔본으로 올리기」를 고르면')
        // 조사는 받침에 맞춘다 — 「낱말로」·「문장으로」(「문장로」로 나가던 것, 2026-10-22)
        expect(out).toContain(`받아쓰기는 아래 ${what === '낱말' ? '낱말로' : '문장으로'} 진행해 주시기 바랍니다(2학기 검사지`)
        expect(out).toContain(`화면에 나오는 ${what}을 기록지 칸 번호대로 불러 줍니다`)
        expect(out).not.toContain('결과지 화면')
        // 문항이 빠짐없이, 기록지 칸 번호 순서대로
        let at = -1
        for (const t of items) { const i = out.indexOf(t, at + 1); expect(i).toBeGreaterThan(at); at = i }
      }
      const text = approvalNoticeText(A(v))
      items.forEach((t, i) => expect(text).toContain(`${i + 1}. ${t}`))
    }
  })

  // 평문은 카톡·문자로도 간다 — 「이 메일 주소로」는 가리킬 메일이 없다(2026-10-12 점검)
  it('[REGRESSION] 받는 주소를 「이 메일 주소」라고 부르지 않는다 — 평문 채널에는 메일이 없다', () => {
    const v = { teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) }
    for (const out of [approvedMail(A(v)).html, approvalNoticeText(A(v))]) expect(out).not.toContain('이 메일 주소로')
  })
})

describe('꼬리말 — 메일마다 받는 주소의 출처가 다르다', () => {
  // 셋 다 「신청하신 주소로」라고 적어, 관리자 알림과 직접 발급 학급의 결과지 메일이 틀린 말을 했다(2026-10-12 점검)
  it('[REGRESSION] 승인 안내만 「신청하신 주소」, 비밀번호 링크는 학급에 등록된 선생님 주소, 신청 알림은 관리자 알림 주소', () => {
    const approved = approvedMail(A({ teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) })).html
    const results = teacherLinkMail({ url: 'https://x.test/teacher/password?t=abc', purpose: 'setup' }).html
    const notice = applyNoticeMail({ schoolName: '예시초', grade: 1, classNo: 2, teacherName: '김담임', childCount: 1, adminUrl: 'https://x.test/admin/codes' }).html
    expect(approved).toContain('이 메일은 신청하신 주소로 발송됐습니다.')
    expect(results).toContain('이 메일은 학급에 등록된 선생님 주소로 발송됐습니다.')
    expect(notice).toContain('이 메일은 관리자 알림 주소로 발송됐습니다.')
    for (const html of [results, notice]) expect(html).not.toContain('신청하신 주소')
  })
})

describe('승인 메일의 [비밀번호 정하기]와 여러 반', () => {
  const one = A({ teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) })
  it('링크가 있으면 메일에만 버튼(7일)을 싣는다 — 평문에는 없다', () => {
    const url = 'https://x.test/teacher/password?t=' + 'B'.repeat(43)
    const html = approvedMail({ ...one, passwordUrl: url }).html
    expect(html).toContain(`href="${url}"`)
    expect(html).toContain('비밀번호 정하기</a>')
    expect(html).toContain('7일')
    expect(approvedMail(one).html).not.toContain('/teacher/password')
    // 버튼이 있으면 문장도 그 버튼을 가리키고(두 길을 함께 안내하지 않게), 없으면 로그인 화면의 「처음 오셨거나…」
    expect(html).toContain('아래 버튼으로 비밀번호를 정하시면')
    expect(html).not.toContain('처음이시면 로그인 화면의')
    expect(html).not.toContain('선생님 페이지 열기</a>')
    // 이미 정한 선생님은 같은 자리에 [선생님 페이지 열기] — 할 일 하나를 맨 위에
    expect(approvedMail(one).html).toContain('처음이시면 로그인 화면의')
    expect(approvedMail(one).html).toContain('선생님 페이지 열기</a>')
    expect(approvalNoticeText(one)).not.toContain('/teacher/password')
  })
  it('여러 반이면 제목에 반 수, 본문에 반별 코드를 싣는다', () => {
    const m = approvedMail({ ...one, classes: [{ grade: 1, classNo: 2, code: 'AAA222' }, { grade: 2, classNo: 1, code: 'BBB333' }],
      writings: [W(1), W(2)] })
    expect(m.subject).toContain('예시초 2개 반')
    expect(m.html).toContain('AAA222'); expect(m.html).toContain('BBB333')
    expect(m.html).toContain('1학년 반의 받아쓰기'); expect(m.html).toContain('2학년 반의 받아쓰기')
  })
})

describe('teacherLinkMail — 선생님 페이지 비밀번호 링크', () => {
  const url = 'https://x.test/teacher/password?t=' + 'A'.repeat(43)
  it('처음은 「정하기」·7일, 찾기는 「다시 정하기」·30분, 아이디가 이 메일 주소라고 말한다', () => {
    const setup = teacherLinkMail({ url, purpose: 'setup' })
    const reset = teacherLinkMail({ url, purpose: 'reset' })
    expect(setup.subject).toContain('비밀번호 정하기'); expect(setup.html).toContain('<b>7일</b>')
    expect(reset.subject).toContain('비밀번호 다시 정하기'); expect(reset.html).toContain('<b>30분</b>')
    for (const m of [setup, reset]) {
      expect(m.html).toContain(`href="${url}"`)
      expect(m.html).toContain('아이디는 이 메일 주소')
      expect(m.html).toContain('처음 오셨거나 비밀번호를 잊으셨나요?')
    }
  })
  it('메일에 비밀번호를 싣지 않는다 — 링크에서 선생님이 직접 정한다(담당자 확인 2026-11-29)', () => {
    expect(teacherLinkMail({ url, purpose: 'setup' }).html).not.toMatch(/임시 비밀번호/)
  })
  it('[REGRESSION] url에 큰따옴표가 있어도 href 속성을 벗어나지 못한다', () => {
    const html = teacherLinkMail({ url: 'https://x.test/"><script>1</script>', purpose: 'setup' }).html
    expect(html).not.toContain('"><script>')
  })
})

describe('메일 속 링크는 새 탭으로 연다', () => {
  // 학교 웹메일(한림대 등)은 target 없는 링크를 자기 화면 안의 iframe에 띄우는데, 앱은 클릭재킹 방어로
  // 프레임 안 표시를 막는다(X-Frame-Options DENY · frame-ancestors 'none') → 「연결을 거부했습니다」.
  // 실제로 밟았다(2026-10-12, 관리자 알림 메일). 헤더를 풀지 말고 링크를 새 탭으로 연다.
  const all = [
    applyNoticeMail({ schoolName: '예시초', grade: 1, classNo: 2, teacherName: '김담임', childCount: 1, adminUrl: 'https://x.test/admin/codes' }),
    approvedMail(A({ teacherName: '김담임', schoolName: '예시초', grade: 1, classNo: 3, code: 'K7M2P9', surveyUrl: 'https://x.test', writing: W(1) })),
    teacherLinkMail({ url: 'https://x.test/teacher/password?t=abc', purpose: 'reset' }),
    classTestedMail({ schoolName: '예시초', grade: 1, classNo: 2, teacherName: '김담임', childCount: 3, adminUrl: 'https://x.test/admin' }),
    scoredNoticeMail({ schoolName: '예시초', grade: 1, classNo: 2, teacherUrl: 'https://x.test/teacher' }),
  ]
  it('[REGRESSION] 모든 메일의 모든 <a>에 target="_blank" rel="noopener noreferrer"', () => {
    for (const m of all) {
      const anchors = m.html.match(/<a\s[^>]*>/g) ?? []
      expect(anchors.length).toBeGreaterThan(0)
      for (const a of anchors) {
        expect(a).toContain('target="_blank"')
        expect(a).toContain('rel="noopener noreferrer"')
      }
    }
  })
})

describe('완료 알림 메일(2026-12-15)', () => {
  it('학급 검사 완료 — 학급, 선생님 역할, 인원, 관리자 링크를 싣고 이름을 이스케이프한다', () => {
    const m = classTestedMail({ schoolName: '예<시>초', grade: 1, classNo: 2, teacherName: '김담임', role: 'basic', childCount: 24, adminUrl: 'https://x.test/admin' })
    expect(m.subject).toContain('24명')
    expect(m.html).toContain('예&lt;시&gt;초')
    expect(m.html).toContain('기초학습 담당')
    expect(m.html).toContain('쓰기 스캔본 포함')
    expect(m.html).toContain('https://x.test/admin')
    expect(m.html).toContain('관리자 알림 주소')
  })
  it('결과지 준비 — 「-다」체, 선생님 페이지 링크, 선생님 주소 꼬리말', () => {
    const m = scoredNoticeMail({ schoolName: '예시초', grade: 2, classNo: 1, teacherUrl: 'https://x.test/teacher' })
    expect(m.html).toContain('안녕하십니까')
    expect(m.html).toContain('https://x.test/teacher')
    expect(m.html).toContain('학급에 등록된 선생님 주소')
  })
})
