import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The server takes JPEG, PNG, WebP and GIF; any other image (an iPhone's HEIC)
/// becomes a JPEG beside it. The server refuses HEIC because sharp's prebuilt
/// binaries may not decode it (spec, Risks). Anything that is not an image, a
/// PDF included, comes back unchanged: ImageIO opens a PDF as an image and
/// would otherwise try to flatten it.
public func toJpegIfNeeded(_ file: URL) throws -> URL {
  guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
    let type = CGImageSourceGetType(source).flatMap({ UTType($0 as String) }),
    type.conforms(to: .image), ![.jpeg, .png, .gif, .webP].contains(type)
  else { return file }
  // HEIC data in a file named x.jpg would map to its own path, and the write
  // would destroy the photo being read. The plain name is kept otherwise, since
  // it is what the card is saved as.
  let stem = file.deletingPathExtension().lastPathComponent
  var jpeg = file.deletingLastPathComponent().appending(path: "\(stem).jpg")
  if FileManager.default.fileExists(atPath: jpeg.path) {
    jpeg = file.deletingLastPathComponent().appending(path: "\(stem)-\(UUID().uuidString.prefix(8)).jpg")
  }
  guard let destination = CGImageDestinationCreateWithURL(jpeg as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
  else { throw CocoaError(.fileWriteUnknown, userInfo: [NSURLErrorKey: jpeg]) }
  // From the source, not a decoded CGImage, so the orientation tag comes along:
  // without it a portrait photo arrives on its side.
  CGImageDestinationAddImageFromSource(
    destination, source, 0, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
  guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown, userInfo: [NSURLErrorKey: jpeg]) }
  return jpeg
}
