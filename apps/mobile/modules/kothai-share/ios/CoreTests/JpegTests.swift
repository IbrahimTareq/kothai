import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import KothaiCore

final class JpegTests: XCTestCase {
  var dir: URL!

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try FileManager.default.removeItem(at: dir)
  }

  func testHeicConvertsToJpeg() throws {
    let jpeg = try toJpegIfNeeded(try makeHeic(named: "photo.heic"))
    XCTAssertEqual(Array(try Data(contentsOf: jpeg).prefix(3)), [0xFF, 0xD8, 0xFF])
  }

  func testNeverWritesOverItsInput() throws {
    let heic = try makeHeic(named: "x.jpg")
    let before = try Data(contentsOf: heic)
    let jpeg = try toJpegIfNeeded(heic)
    XCTAssertNotEqual(jpeg, heic)
    XCTAssertEqual(Array(try Data(contentsOf: jpeg).prefix(3)), [0xFF, 0xD8, 0xFF])
    XCTAssertEqual(try Data(contentsOf: heic), before)
  }

  func testAPdfIsReturnedUnchanged() throws {
    let pdf = dir.appending(path: "scan.pdf")
    let bytes = Data("%PDF-1.4\n%%EOF\n".utf8)
    try bytes.write(to: pdf)
    XCTAssertEqual(try toJpegIfNeeded(pdf), pdf)
    XCTAssertEqual(try Data(contentsOf: pdf), bytes)
  }

  // A 24 MP photo decoded whole is ~98 MB, most of the share extension's ~120 MB.
  func testALargePhotoIsBoundedTo4096() throws {
    let jpeg = try toJpegIfNeeded(try makeHeic(named: "big.heic", from: try makePng(width: 5000, height: 4000)))
    let size = try pixelSize(jpeg)
    XCTAssertEqual(size.width, 4096)
    XCTAssertEqual(size.height, 3277, accuracy: 1)
  }

  func testARotatedPhotoComesOutUpright() throws {
    // Stored 40 wide by 20 tall, tagged "rotate 90° clockwise": seen as 20 by 40.
    let heic = dir.appending(path: "portrait.heic")
    let dest = CGImageDestinationCreateWithURL(heic as CFURL, UTType.heic.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(
      dest, try image(width: 40, height: 20), [kCGImagePropertyOrientation: 6] as CFDictionary)
    XCTAssertTrue(CGImageDestinationFinalize(dest))

    let jpeg = try toJpegIfNeeded(heic)
    let size = try pixelSize(jpeg)
    XCTAssertEqual(size.width, 20)
    XCTAssertEqual(size.height, 40)
    XCTAssertEqual(try properties(jpeg)[kCGImagePropertyOrientation] as? Int ?? 1, 1)
  }

  private func makeHeic(named name: String, from png: URL? = nil) throws -> URL {
    let png = try png ?? makePng()
    let heic = dir.appending(path: name)
    let sips = Process()
    sips.executableURL = URL(fileURLWithPath: "/usr/bin/sips")
    sips.arguments = ["-s", "format", "heic", png.path, "--out", heic.path]
    sips.standardOutput = FileHandle.nullDevice
    sips.standardError = FileHandle.nullDevice
    try sips.run()
    sips.waitUntilExit()
    XCTAssertEqual(sips.terminationStatus, 0)
    return heic
  }

  func testAPngIsReturnedUnchanged() throws {
    let png = try makePng()
    let before = try Data(contentsOf: png)
    XCTAssertEqual(try toJpegIfNeeded(png), png)
    XCTAssertEqual(try Data(contentsOf: png), before)
  }

  private func makePng(width: Int = 8, height: Int = 8) throws -> URL {
    let url = dir.appending(path: "photo.png")
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, try image(width: width, height: height), nil)
    XCTAssertTrue(CGImageDestinationFinalize(dest))
    return url
  }

  private func image(width: Int, height: Int) throws -> CGImage {
    let context = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    return try XCTUnwrap(context.makeImage())
  }

  private func properties(_ url: URL) throws -> [CFString: Any] {
    let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
    return try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
  }

  private func pixelSize(_ url: URL) throws -> (width: Int, height: Int) {
    let p = try properties(url)
    return (try XCTUnwrap(p[kCGImagePropertyPixelWidth] as? Int), try XCTUnwrap(p[kCGImagePropertyPixelHeight] as? Int))
  }
}
