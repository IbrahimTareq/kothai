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

  private func makeHeic(named name: String) throws -> URL {
    let png = try makePng()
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

  private func makePng() throws -> URL {
    let context = CGContext(
      data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
    let url = dir.appending(path: "photo.png")
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, context.makeImage()!, nil)
    XCTAssertTrue(CGImageDestinationFinalize(dest))
    return url
  }
}
