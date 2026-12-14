#!/usr/bin/env bash
# scripts/guide-video/make.sh — 안내 영상을 다시 만든다(로컬 시험 스택이 떠 있어야 한다: scripts/local-stack/up.sh → app.sh start).
# 쓰는 법: scripts/guide-video/make.sh [apply] [teacher]   (기본 둘 다. teacher는 apply가 만든 가짜 계정을 쓴다)
# 녹화 프레임과 굽는 중의 파일은 작업 폴더(GUIDE_VIDEO_WORK, 기본 $TMPDIR/guide-video)에 두고 다 구운 MP4만 public/videos로 옮긴다.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
WORK="${GUIDE_VIDEO_WORK:-${TMPDIR:-/tmp}/guide-video}"
OUT="$REPO/public/videos"
LIMIT=$((20 * 1024 * 1024))  # 한 편 20MB 이하 — 넘으면 BITRATE를 낮춰 다시
names=("$@"); [ ${#names[@]} -eq 0 ] && names=(apply teacher)
mkdir -p "$OUT" "$WORK"
node "$HERE/record.mjs" check  # 로컬 시험 스택(가짜 문항)인지 한 번 확인 — 아니면 여기서 멈춘다(set -e)
for n in "${names[@]}"; do
  node "$HERE/record.mjs" "$n" "$WORK"
  swift "$HERE/encode.swift" "$WORK/$n/frames.json" "$WORK/$n.mp4"
  size=$(stat -f %z "$WORK/$n.mp4")
  if [ "$size" -gt "$LIMIT" ]; then echo "$n.mp4가 ${size}바이트로 20MB를 넘어요 — BITRATE=700000 $0 $n 처럼 낮춰 다시 만드세요" >&2; exit 1; fi
  cp "$WORK/$n.mp4" "$OUT/$n.mp4"
  swift "$HERE/thumb.swift" "$OUT/$n.mp4" 1.2 "$OUT/$n.jpg"
  ls -lh "$OUT/$n.mp4" "$OUT/$n.jpg"
done
