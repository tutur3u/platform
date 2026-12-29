// Reads the text in every frame of screen recordings with macOS's own text
// recognition and prints which of the given words it saw.
//
//   read-recordings <word,word> <recording.mp4>...
import AVFoundation
import AppKit
import CoreML
import Vision

let words = CommandLine.arguments[1].lowercased().split(separator: ",").map(String.init)
let files = Array(CommandLine.arguments.dropFirst(2))

/// A way to run the recognition. A virtual Mac cannot use every one of them.
struct Reader {
  let name: String
  let level: VNRequestTextRecognitionLevel
  let processorOnly: Bool

  func text(in image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = level
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["en-US"]
    if processorOnly {
      for (stage, devices) in try request.supportedComputeStageDevices {
        for case .cpu(let processor) in devices {
          request.setComputeDevice(.cpu(processor), for: stage)
        }
      }
    }
    try VNImageRequestHandler(cgImage: image).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
      .joined(separator: "\n").lowercased()
  }
}

/// An image in plain memory. Vision prepares a video frame with a graphics
/// device, which a virtual Mac does not have.
func picture(_ width: Int, _ height: Int, _ bytesPerRow: Int = 0, _ data: UnsafeMutableRawPointer? = nil)
  -> CGContext
{
  CGContext(
    data: data, width: width, height: height, bitsPerComponent: 8, bytesPerRow: bytesPerRow,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
}

/// The words in the size and grey of the app's smallest list text.
func sample() -> CGImage {
  let context = picture(1080, 2400)
  context.setFillColor(CGColor(gray: 1, alpha: 1))
  context.fill(CGRect(x: 0, y: 0, width: 1080, height: 2400))
  NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
  for (index, word) in words.enumerated() {
    (word.capitalized + " team" as NSString).draw(
      at: NSPoint(x: 40, y: 2000 - index * 300),
      withAttributes: [
        .font: NSFont.systemFont(ofSize: 32), .foregroundColor: NSColor(white: 0.4, alpha: 1),
      ])
  }
  return context.makeImage()!
}

/// The first way that reads every word in the sample.
func chooseReader() -> Reader {
  let image = sample()
  for reader in [
    Reader(name: "accurate", level: .accurate, processorOnly: false),
    Reader(name: "accurate, processor only", level: .accurate, processorOnly: true),
    Reader(name: "fast, processor only", level: .fast, processorOnly: true),
    Reader(name: "fast", level: .fast, processorOnly: false),
  ] {
    var outcome: String
    do {
      let text = try reader.text(in: image)
      if words.allSatisfy(text.contains) {
        FileHandle.standardError.write(Data("Text recognition: \(reader.name)\n".utf8))
        return reader
      }
      outcome = "read only \"\(text)\""
    } catch {
      outcome = "\(error)"
    }
    FileHandle.standardError.write(Data("Not usable here: \(reader.name): \(outcome)\n".utf8))
  }
  fatalError("This Mac cannot read text in images")
}

let reader = chooseReader()
let lock = NSLock()
var result: [String: [String: Any]] = [:]

DispatchQueue.concurrentPerform(iterations: files.count) { index in
  let file = files[index]
  let url = URL(fileURLWithPath: file)
  let asset = AVURLAsset(url: url)
  let (track, ready) = (UnsafeMutablePointer<AVAssetTrack?>.allocate(capacity: 1), DispatchSemaphore(value: 0))
  track.initialize(to: nil)
  asset.loadTracks(withMediaType: .video) { tracks, _ in
    track.pointee = tracks?.first
    ready.signal()
  }
  ready.wait()
  guard let video = track.pointee, let recording = try? AVAssetReader(asset: asset) else {
    fatalError("\(file) is not a recording")
  }
  let output = AVAssetReaderTrackOutput(
    track: video,
    outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  recording.add(output)
  recording.startReading()
  var frames = 0
  var different = 0
  var seen = Set<String>()
  var previous = Data()
  while let sample = output.copyNextSampleBuffer() {
    autoreleasepool {
      guard let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
      frames += 1
      CVPixelBufferLockBaseAddress(buffer, .readOnly)
      defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
      let (start, row, height) = (
        CVPixelBufferGetBaseAddress(buffer)!, CVPixelBufferGetBytesPerRow(buffer),
        CVPixelBufferGetHeight(buffer)
      )
      let pixels = Data(bytes: start, count: row * height)
      if pixels == previous { return }
      previous = pixels
      different += 1
      let image = picture(CVPixelBufferGetWidth(buffer), height, row, start).makeImage()!
      do {
        let text = try reader.text(in: image)
        for word in words where text.contains(word) { seen.insert(word) }
      } catch {
        fatalError("Text recognition failed: \(error)")
      }
    }
  }
  guard recording.status == .completed, frames > 0 else { fatalError("\(file) could not be read") }
  lock.lock()
  defer { lock.unlock() }
  result[url.deletingPathExtension().lastPathComponent] = [
    "frames": frames, "different": different, "words": seen.sorted(),
  ]
}
print(String(data: try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]), encoding: .utf8)!)
