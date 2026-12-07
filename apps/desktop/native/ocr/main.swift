import Foundation
import ImageIO
import Vision

struct OcrHit: Encodable {
  let text: String
  let x: Int
  let y: Int
  let w: Int
  let h: Int
  let confidence: Double
}

func fail(_ message: String) -> Never {
  if let data = (message + "\n").data(using: .utf8) {
    FileHandle.standardError.write(data)
  }
  exit(1)
}

let inputData: Data
if CommandLine.arguments.count > 1 && CommandLine.arguments[1] != "-" {
  let url = URL(fileURLWithPath: CommandLine.arguments[1])
  guard let data = try? Data(contentsOf: url) else {
    fail("Could not read image file: \(CommandLine.arguments[1])")
  }
  inputData = data
} else {
  inputData = FileHandle.standardInput.readDataToEndOfFile()
}

guard !inputData.isEmpty else {
  print("[]")
  exit(0)
}

guard let source = CGImageSourceCreateWithData(inputData as CFData, nil),
      let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
  fail("Could not decode image data")
}

let imgWidth = Double(cgImage.width)
let imgHeight = Double(cgImage.height)

var hits: [OcrHit] = []
var requestError: Error?

let request = VNRecognizeTextRequest { req, err in
  if let err = err {
    requestError = err
    return
  }
  guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
  for obs in observations {
    guard let candidate = obs.topCandidates(1).first else { continue }
    let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { continue }
    // Vision boundingBox uses normalized [0..1] coordinates with bottom-left origin.
    // Convert to screenshot pixel coordinates with top-left origin to match cua-driver click(x, y).
    let box = obs.boundingBox
    let cx = Int(((box.origin.x + box.size.width * 0.5) * imgWidth).rounded())
    let cy = Int(((1.0 - (box.origin.y + box.size.height * 0.5)) * imgHeight).rounded())
    let w = max(1, Int((box.size.width * imgWidth).rounded()))
    let h = max(1, Int((box.size.height * imgHeight).rounded()))
    let conf = (Double(candidate.confidence) * 100.0).rounded() / 100.0
    hits.append(OcrHit(text: text, x: cx, y: cy, w: w, h: h, confidence: conf))
  }
}

request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
if #available(macOS 13.0, *) {
  request.automaticallyDetectsLanguage = true
}

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
  try handler.perform([request])
} catch {
  fail("Vision OCR failed: \(error.localizedDescription)")
}

if let err = requestError {
  fail("Vision OCR error: \(err.localizedDescription)")
}

// Natural screen reading order: group into ~12px horizontal rows, then left-to-right.
hits.sort { a, b in
  let rowA = a.y / 12
  let rowB = b.y / 12
  if rowA != rowB { return rowA < rowB }
  return a.x < b.x
}

let encoder = JSONEncoder()
guard let json = try? encoder.encode(hits), let output = String(data: json, encoding: .utf8) else {
  fail("Failed to encode OCR JSON")
}
print(output)
