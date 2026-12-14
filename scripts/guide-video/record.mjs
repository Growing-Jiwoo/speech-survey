// scripts/guide-video/record.mjs — 로컬 시험 스택(http://localhost:3100)을 헤드리스 크롬으로 조작하며 화면을 녹화한다.
// 쓰는 법: node scripts/guide-video/record.mjs <apply|teacher> <작업 폴더>  → <작업 폴더>/<이름>/frames/*.jpg + frames.json
//         node scripts/guide-video/record.mjs check  → 사전 점검만(로컬 스택·빈 FORMS_KEY·앱이 같은 로컬 DB를 읽는지)
// 운영에 닿지 않는다(BASE는 로컬, 녹화 전에 preflight가 로컬 스택이 맞는지 확인한다). 화면에 보이는 localhost 주소와 바꿀 글자(scenes의 replace)는 녹화 표시에서만 바꾼다.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SCENES, preflight } from './scenes.mjs'

const CHROME = process.env.CHROME
  || `${os.homedir()}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
// 960×540 CSS 화소를 2배로 그려 1920×1080 — 1280 폭이면 신청서·선생님 페이지 글자가 영상에서 너무 작았다(2026-12-13 확인)
const W = 960, H = 540, DSF = 2
const sleep = ms => new Promise(r => setTimeout(r, ms))
// 자막 한 장이 떠 있는 최소 시간 — 1초에 7.5자 안쪽(글자당 0.13초 + 화면에서 자막으로 눈 옮길 0.7초, 짧아도 2.6초).
// 화면 동작을 보면서 읽으므로 넉넉히 둔다. 2026-12-14 점검에서 자막 40개 중 20개가 1초에 8.5자를 넘었다(가장 빠른 것 12자)
const readMs = text => Math.max(2600, 700 + text.replace(/\n/g, '').length * 130)
const REPLACE = [['http://localhost:3100', 'https://lidislab.com'], ['localhost:3100', 'lidislab.com']]

/** 모든 문서에 먼저 실리는 스크립트 — 자막 막대(__cap), 누른 자리 고리(__ring), 녹화 표시용 글자 바꾸기 */
function overlaySource(pairs) {
  return `(() => {
    const PAIRS = ${JSON.stringify(pairs)}
    const fix = n => { let v = n.nodeValue; if (!v) return; for (const [a, b] of PAIRS) if (v.includes(a)) v = v.split(a).join(b); if (v !== n.nodeValue) n.nodeValue = v }
    const walk = root => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) fix(n) }
    // 자막 글자 24px(영상에서 48px, 화면 높이의 4.4%) — 노트북에서 /guide의 작은 플레이어로 봐도 읽히게(21px였다가 2026-12-14 키움)
    const css = '#__cap{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);max-width:880px;width:max-content;padding:10px 24px;border-radius:14px;'
      + 'background:rgba(17,24,39,.95);color:#fff;font:700 24px/1.5 "Apple SD Gothic Neo",sans-serif;text-align:center;'
      + 'z-index:2147483647;pointer-events:none;white-space:pre-line}#__cap:empty{display:none}#__cap.__top{bottom:auto;top:16px}'
      + '.__ring{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:4px solid #ff4d4f;'
      + 'z-index:2147483647;pointer-events:none;animation:__ring .75s ease-out forwards}'
      + '@keyframes __ring{from{transform:scale(.4);opacity:1}to{transform:scale(1.35);opacity:0}}'
      + '#__mark{position:fixed;border:4px solid #ff4d4f;border-radius:14px;box-shadow:0 0 0 6px rgba(255,77,79,.18);'
      + 'z-index:2147483646;pointer-events:none;animation:__mark 1.1s ease-in-out infinite alternate}'
      + '@keyframes __mark{from{box-shadow:0 0 0 3px rgba(255,77,79,.10)}to{box-shadow:0 0 0 9px rgba(255,77,79,.28)}}'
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
    // 가리키는 것이 화면 아래 자막 자리에 걸리면 자막을 위로 올린다(맨 아래 버튼 — [신청하기] 등)
    window.__capTop = on => { mount(); document.getElementById('__cap').classList.toggle('__top', on) }
    window.__ring = (x, y) => { const r = document.createElement('div'); r.className = '__ring'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.append(r); setTimeout(() => r.remove(), 900) }
    // 누르지 않고 가리키기만 하는 빨간 테두리 — 인쇄·내려받기·올리기·데이터를 바꾸는 버튼은 누르지 않고 이것으로 보여 준다
    window.__mark = (x, y, w, h) => { mount(); let m = document.getElementById('__mark'); if (!m) { m = document.createElement('div'); m.id = '__mark'; document.body.append(m) }
      Object.assign(m.style, { left: (x - 8) + 'px', top: (y - 8) + 'px', width: (w + 16) + 'px', height: (h + 16) + 'px' }) }
    window.__unmark = () => document.getElementById('__mark')?.remove()
  })()`
}

// 화면 크기는 창 크기와 --force-device-scale-factor로 정한다. Emulation.setDeviceMetricsOverride로 바꾸면 스크린캐스트가
// 창(기본 800×600)만큼만 잘라 작은 프레임을 보낸다(2026-12-13 확인). 헤드리스 창은 틀 높이만큼 보이는 칸이 작아 재 보고 한 번 맞춘다
async function launch(winH = H) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-video-'))
  const port = 9500 + Math.floor(Math.random() * 300)
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run',
    '--hide-scrollbars', '--lang=ko-KR', '--force-color-profile=srgb', `--window-size=${W},${winH}`, `--force-device-scale-factor=${DSF}`,
    'about:blank'], { stdio: 'ignore' })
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
  // 크롬이 끝나기를 기다린 뒤 프로필을 지운다 — 끝나는 중에 쓰는 파일이 있어 바로 지우면 ENOTEMPTY가 난다
  const exited = new Promise(r => proc.once('exit', r))
  const close = async () => { ws.close(); proc.kill(); await exited; fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
  const { result } = await send('Runtime.evaluate', { expression: '[innerWidth, innerHeight, devicePixelRatio]', returnByValue: true })
  const [w, h, dpr] = result.value
  if (w === W && h === H && dpr === DSF) return { send, on, once, close }
  await close()
  if (winH !== H || w !== W || dpr !== DSF) throw new Error(`화면 크기를 맞추지 못했어요: ${w}×${h} @${dpr}`)
  return launch(H + (H - h))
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
  /** 요소를 화면 안(자막 막대 위)으로 부드럽게 굴려 오고 그 자리를 돌려준다. 이미 보이면 굴리지 않는다(드롭다운 목록 등).
   *  가리키는 것이 자막 자리에 걸리면 자막을 위로 올린다 */
  async function locate(el, { hush = false } = {}) {
    // 요소 하나 또는 배열(여러 요소를 한 테두리로 — 제목과 부제 등)
    const rect = `(() => { const e = ${el}; const l = (Array.isArray(e) ? e : [e]).filter(Boolean); if (!l.length) return null
      const bs = l.map(x => x.getBoundingClientRect()); const x = Math.min(...bs.map(b => b.left)), y = Math.min(...bs.map(b => b.top))
      return { x, y, w: Math.max(...bs.map(b => b.right)) - x, h: Math.max(...bs.map(b => b.bottom)) - y } })()`
    let b = await ev(rect)
    if (!b) return null
    const top = 50, bottom = H - 110
    if (b.y < top || b.y + b.h > bottom) {
      if (hush) await ev('window.__cap("")')  // 굴리는 동안 앞 자막이 다른 것을 가리키지 않게
      const dy = Math.round(b.y + b.h / 2 - (top + bottom) / 2)
      await ev(`window.scrollBy({ top: ${dy}, behavior: 'smooth' })`); await sleep(900)
      b = await ev(rect)
    }
    if (b) await ev(`window.__capTop(${b.y + b.h > H - 120})`)
    return b
  }
  async function point(el) {
    const b = await locate(el)
    return b && { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  }
  /** 누르지 않고 가리킨다 — 빨간 테두리를 두르고 자막을 띄운 뒤 거둔다 */
  async function mark(el, text, ms) {
    const b = await locate(el, { hush: true }); if (!b) throw new Error(`못 찾음: ${el}`)
    await ev(`window.__mark(${b.x}, ${b.y}, ${b.w}, ${b.h})`)
    if (text) await say(text, ms); else await sleep(ms ?? 1500)
    await ev('window.__unmark()')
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
  /** 자막을 띄우고 읽을 시간만큼 기다린다. 글자 수로 정한 최소 시간(readMs)보다 짧게는 두지 않는다 — 장면이 준 ms가 더 길 때만 그것을 쓴다 */
  async function say(text, ms) { await ev(`window.__cap(${JSON.stringify(text)})`); await sleep(Math.max(ms ?? 0, readMs(text))) }
  const hush = () => ev('window.__cap("")')
  async function scroll(dy) { await ev(`window.scrollBy({ top: ${dy}, behavior: 'smooth' })`); await sleep(800) }
  async function card(title, sub = '소리 없이 자막으로 안내해요', ms = 2800) {
    const html = '<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f4f6fa;'
      + 'font-family:\'Apple SD Gothic Neo\',sans-serif"><div style="text-align:center"><div style="font-size:22px;font-weight:700;color:#2f6bff">'
      + `KODYS 읽기 선별검사</div><div style="margin-top:14px;font-size:40px;font-weight:800;color:#1b2230">${title}</div>`
      + `<div style="margin-top:14px;font-size:20px;color:#6b7482">${sub}</div></div>`
    await goto('data:text/html;charset=utf-8,' + encodeURIComponent(html)); await sleep(ms)
  }
  return { ev, goto, waitFor, byText, click, clickText, type, setFiles, say, hush, scroll, card, mark, sleep, cdp }
}

const [,, name, workDir] = process.argv
// 크롬을 띄우기 전에 로컬 시험 스택(가짜 문항)인지 확인한다 — 아니면 멈춘다(scenes.mjs preflight). `record.mjs check`는 이 점검만 한다
const check = async () => { try { await preflight() } catch (e) { console.error(`사전 점검 실패 — ${e.message}`); process.exit(1) } }
if (name === 'check') { await check(); console.log('OK — 로컬 시험 스택(가짜 문항)이에요. 녹화해도 돼요'); process.exit(0) }
const scene = SCENES[name]
if (!scene || !workDir) { console.error('쓰는 법: node scripts/guide-video/record.mjs <apply|teacher> <작업 폴더>  (점검만: node scripts/guide-video/record.mjs check)'); process.exit(2) }
await check()
const cdp = await launch()
try {
  for (const m of ['Page.enable', 'Runtime.enable', 'DOM.enable', 'Network.enable']) await cdp.send(m)
  await cdp.send('Page.setBypassCSP', { enabled: true })
  await cdp.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: overlaySource([...REPLACE, ...(scene.replace ?? [])]) })
  const p = hands(cdp)
  await scene.prepare?.(p)
  const rec = recorder(cdp, path.join(workDir, name))
  await rec.start()
  await scene.run(p)
  const r = await rec.stop()
  console.log(`녹화 ${name}: 프레임 ${r.count}개, ${r.end.toFixed(1)}초`)
} finally { await cdp.close() }
