import Foundation
import ImageIO
import UniformTypeIdentifiers

/// The server takes JPEG, PNG, WebP and GIF; anything else (an iPhone's HEIC)
/// becomes a JPEG beside it. The server refuses HEIC because sharp's prebuilt
/// binaries may not decode it (spec, Risks).
public func toJpegIfNeeded(_ file: URL) throws -> URL {
  guard let source = CGImageSourceCreateWithURL(file as CFURL, nil), let type = CGImageSourceGetType(source) else {
    throw CocoaError(.fileReadCorruptFile, userInfo: [NSURLErrorKey: file])
  }
  if let type = UTType(type as String), [.jpeg, .png, .gif, .webP].contains(type) { return file }
  let jpeg = file.deletingPathExtension().appendingPathExtension("jpg")
  guard let destination = CGImageDestinationCreateWithURL(jpeg as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
  else { throw CocoaError(.fileWriteUnknown, userInfo: [NSURLErrorKey: jpeg]) }
  // From the source, not a decoded CGImage, so the orientation tag comes along:
  // without it a portrait photo arrives on its side.
  CGImageDestinationAddImageFromSource(
    destination, source, 0, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
  guard CGImageDestinationFinalize(destination) else { throw CocoaError(.fileWriteUnknown, userInfo: [NSURLErrorKey: jpeg]) }
  return jpeg
}
