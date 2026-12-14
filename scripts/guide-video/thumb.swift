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
let (img, _) = try await gen.image(at: CMTime(seconds: sec, preferredTimescale: 600))
guard let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[3]) as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
guard CGImageDestinationFinalize(dest) else { print("쓰기 실패"); exit(1) }
print("ok \(a[3])")
