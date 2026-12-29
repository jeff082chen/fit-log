// Input: one size-limited JPEG on stdin. Never write image or recognized text to disk.
import Foundation
import Vision

let data = FileHandle.standardInput.readDataToEndOfFile()
let request = VNRecognizeTextRequest()
request.recognitionLanguages = ["zh-Hant", "en-US"]
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
do {
    try VNImageRequestHandler(data: data).perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    FileHandle.standardOutput.write(try JSONEncoder().encode(lines))
} catch {
    exit(1)
}