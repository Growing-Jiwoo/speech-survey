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
