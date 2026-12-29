// Reads the text in every frame of screen recordings with macOS's own text
// recognition and prints which of the given words it saw.
//
//   swift read-recordings.swift <word,word> <recording.mp4>...
import AVFoundation
import CoreML
import Vision

let words = CommandLine.arguments[1].lowercased().split(separator: ",").map(String.init)
let files = Array(CommandLine.arguments.dropFirst(2))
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
  guard let video = track.pointee, let reader = try? AVAssetReader(asset: asset) else {
    fatalError("\(file) is not a recording")
  }
  let output = AVAssetReaderTrackOutput(
    track: video,
    outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  reader.add(output)
  reader.startReading()
  var frames = 0
  var different = 0
  var seen = Set<String>()
  var previous = Data()
  while let sample = output.copyNextSampleBuffer() {
    autoreleasepool {
      guard let image = CMSampleBufferGetImageBuffer(sample) else { return }
      frames += 1
      CVPixelBufferLockBaseAddress(image, .readOnly)
      let pixels = Data(
        bytes: CVPixelBufferGetBaseAddress(image)!, count: CVPixelBufferGetDataSize(image))
      CVPixelBufferUnlockBaseAddress(image, .readOnly)
      if pixels == previous { return }
      previous = pixels
      different += 1
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.usesLanguageCorrection = false
      request.recognitionLanguages = ["en-US"]
      do {
        // A virtual Mac's graphics device cannot run the recognition.
        for (stage, devices) in try request.supportedComputeStageDevices {
          for case .cpu(let processor) in devices {
            request.setComputeDevice(.cpu(processor), for: stage)
          }
        }
        try VNImageRequestHandler(cvPixelBuffer: image).perform([request])
      } catch {
        fatalError("Text recognition failed: \(error)")
      }
      let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        .joined(separator: "\n").lowercased()
      for word in words where text.contains(word) { seen.insert(word) }
    }
  }
  guard reader.status == .completed, frames > 0 else { fatalError("\(file) could not be read") }
  lock.lock()
  defer { lock.unlock() }
  result[url.deletingPathExtension().lastPathComponent] = [
    "frames": frames, "different": different, "words": seen.sorted(),
  ]
}
print(String(data: try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]), encoding: .utf8)!)
