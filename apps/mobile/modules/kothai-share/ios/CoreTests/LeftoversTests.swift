import XCTest
@testable import KothaiCore

final class LeftoversTests: XCTestCase {
  func testNoCopyIsKeptAndTheOldOnesGo() throws {
    let caches = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    let picked = caches.appending(path: "ImagePicker")
    try FileManager.default.createDirectory(at: picked, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: caches) }
    let request = URLRequest(url: URL(string: "https://kothai.example/api/v1/items")!)
    let reply = CachedURLResponse(
      response: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!,
      data: Data("a private title".utf8)
    )
    let before = URLCache(memoryCapacity: 1 << 20, diskCapacity: 1 << 20, directory: caches.appending(path: "replies"))
    URLCache.shared = before
    before.storeCachedResponse(reply, for: request)
    XCTAssertNotNil(before.cachedResponse(for: request))

    keepNoCopies(caches: caches)

    XCTAssertNil(before.cachedResponse(for: request))
    XCTAssertFalse(FileManager.default.fileExists(atPath: picked.path))
    // What Expo's fetch builds its session from.
    let cache = try XCTUnwrap(URLSessionConfiguration.default.urlCache)
    cache.storeCachedResponse(reply, for: request)
    XCTAssertNil(cache.cachedResponse(for: request))
  }
}
