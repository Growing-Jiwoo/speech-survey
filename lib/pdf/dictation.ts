// lib/pdf/dictation.ts — 선생님 페이지 「받아쓰기 문항」 PDF(A4). 제목 · 안내 한 줄 · 번호 붙은 문항.
// 결과보고서와 달리 담당자 양식이 없는 참고 자료라 서식은 단순하게 둔다(사용자 확정 2026-12-08 — 담당자 회신 아님).
// 안내 한 줄은 승인 메일과 같은 말(lib/format `writingNoticeLead`) — 문항이 두 곳에서 다른 말로 설명되지 않게.
// 글꼴은 결과보고서와 같은 나눔고딕(OFL, assets/fonts) — 서버리스 번들 포함은 next.config `outputFileTracingIncludes`.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { DictationSet } from '@/lib/dictation'
import { dictationSetLabel, writingNoticeLead } from '@/lib/format'

const A4 = { w: 595.28, h: 841.89 }
const MARGIN = 56
const WIDTH = A4.w - MARGIN * 2
const INK = rgb(0.1, 0.12, 0.16)
const SOFT = rgb(0.38, 0.42, 0.48)
const SIZE = { title: 20, lead: 11, item: 15 }
const ITEM_GAP = 12
const NUM_W = 30

/** 폭에 맞춰 줄을 나눈다 — 띄어쓰기에서 나누고, 한 낱말이 폭보다 길면 글자에서 나눈다 */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (fits(next)) { line = next; continue }
    if (line) lines.push(line)
    line = ''
    for (const ch of word) {
      if (fits(line + ch)) line += ch
      else { lines.push(line); line = ch }
    }
  }
  if (line) lines.push(line)
  return lines
}

export async function renderDictation(set: DictationSet): Promise<Uint8Array> {
  const dir = path.join(process.cwd(), 'assets', 'fonts')
  const [regularBytes, boldBytes] = await Promise.all([
    readFile(path.join(dir, 'NanumGothic.ttf')), readFile(path.join(dir, 'NanumGothicBold.ttf')),
  ])
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(`받아쓰기 문항 — ${dictationSetLabel(set)}`)
  doc.setProducer('kids-speech-survey'); doc.setCreator('kids-speech-survey')
  const regular = await doc.embedFont(regularBytes, { subset: true, customName: 'NanumGothic' })
  const bold = await doc.embedFont(boldBytes, { subset: true, customName: 'NanumGothicBold' })

  let page: PDFPage = doc.addPage([A4.w, A4.h])
  let y = A4.h - MARGIN
  const lineH = (size: number) => size * 1.5

  page.drawText(`받아쓰기 문항 · ${dictationSetLabel(set)}`, { x: MARGIN, y: y - SIZE.title, size: SIZE.title, font: bold, color: INK })
  y -= lineH(SIZE.title) + 8
  for (const l of wrapText(writingNoticeLead(set), regular, SIZE.lead, WIDTH)) {
    page.drawText(l, { x: MARGIN, y: y - SIZE.lead, size: SIZE.lead, font: regular, color: SOFT })
    y -= lineH(SIZE.lead)
  }
  y -= 18

  set.items.forEach((item, i) => {
    const lines = wrapText(item, regular, SIZE.item, WIDTH - NUM_W)
    const need = lines.length * lineH(SIZE.item)
    if (y - need < MARGIN) { page = doc.addPage([A4.w, A4.h]); y = A4.h - MARGIN }
    page.drawText(`${i + 1}.`, { x: MARGIN, y: y - SIZE.item, size: SIZE.item, font: bold, color: INK })
    for (const l of lines) {
      page.drawText(l, { x: MARGIN + NUM_W, y: y - SIZE.item, size: SIZE.item, font: regular, color: INK })
      y -= lineH(SIZE.item)
    }
    y -= ITEM_GAP
  })
  return doc.save()
}
