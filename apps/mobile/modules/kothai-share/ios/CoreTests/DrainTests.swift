import XCTest
@testable import KothaiCore

/// Answers each request with the next reply in `replies`, and keeps what was sent.
final class Stub: URLProtocol {
  enum Reply { case status(Int, Data), fail(URLError.Code) }
  nonisolated(unsafe) static var replies: [Reply] = []
  nonisolated(unsafe) static var sent: [URLRequest] = []

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}

  override func startLoading() {
    Stub.sent.append(request)
    switch Stub.replies.removeFirst() {
    case let .status(code, body):
      let response = HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: body)
      client?.urlProtocolDidFinishLoading(self)
    case let .fail(code):
      client?.urlProtocol(self, didFailWithError: URLError(code))
    }
  }
}

final class DrainTests: XCTestCase {
  var dir: URL!
  var outbox: Outbox!
  var sender: Sender!

  override func setUp() {
    dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    outbox = Outbox(root: dir)
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [Stub.self]
    sender = Sender(
      session: URLSession(configuration: config),
      credentials: .init(server: URL(string: "https://kothai.example/")!, token: "tok_123", keyName: "iPhone")
    )
    Stub.replies = []
    Stub.sent = []
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  func testDrainResendsWithTheSameClientIdAndRemovesOn2xx() async throws {
    let entry = try outbox.add(.note("milk, eggs"))

    Stub.replies = [.fail(.notConnectedToInternet)]
    let first = await sender.drain(outbox)
    XCTAssertEqual(first, [.unreachable])
    XCTAssertEqual(outbox.pending().map(\.clientId), [entry.clientId])

    Stub.replies = [.status(200, Data(#"{"id":"it_1","alreadySaved":false}"#.utf8))]
    let second = await sender.drain(outbox)
    XCTAssertEqual(second, [.saved(id: "it_1")])
    XCTAssertEqual(Stub.sent.map { $0.value(forHTTPHeaderField: "X-Kothai-Client-Id") }, [entry.clientId, entry.clientId])
    XCTAssertEqual(outbox.pending().count, 0)
    XCTAssertEqual(outbox.recent(), [.saved(id: "it_1")])
  }

  func testTimeoutAndCannotConnectAreUnreachable() async throws {
    _ = try outbox.add(.note("one"))
    for code in [URLError.timedOut, .cannotConnectToHost] {
      Stub.replies = [.fail(code)]
      let outcomes = await sender.drain(outbox)
      XCTAssertEqual(outcomes, [.unreachable], "\(code)")
      XCTAssertEqual(outbox.pending().count, 1)
    }
    XCTAssertEqual(URLError.cannotConnectToHost.rawValue, -1004)
  }

  func test401IsPermanentEntryKeptAndDrainStops() async throws {
    _ = try outbox.add(.note("one"))
    _ = try outbox.add(.link(URL(string: "https://a.example/")!))
    Stub.replies = [.status(401, refusal("auth_required", "Sign in")), .status(401, refusal("auth_required", "Sign in"))]

    let outcomes = await sender.drain(outbox)
    XCTAssertEqual(outcomes, [.signedOut])
    XCTAssertEqual(Stub.sent.count, 1)
    XCTAssertEqual(outbox.pending().count, 2)
    XCTAssertEqual(outbox.recent(), [])
  }

  func testARefusedEntryLeavesTheOutbox() async throws {
    let file = dir.appending(path: "shared.tiff")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try Data("II*".utf8).write(to: file)
    let entry = try outbox.add(.file(file, name: "shared.tiff"))
    guard case let .file(payload, _) = entry.save else { return XCTFail("not a file") }
    Stub.replies = [.status(415, refusal("unsupported_file", "Kothai saves JPEG, PNG, WebP, GIF and PDF."))]

    let outcomes = await sender.drain(outbox)
    XCTAssertEqual(outcomes, [.refused(message: "Kothai saves JPEG, PNG, WebP, GIF and PDF.")])
    XCTAssertEqual(outbox.pending().count, 0)
    XCTAssertFalse(FileManager.default.fileExists(atPath: payload.path))
    XCTAssertEqual(outbox.recent(), [.refused(message: "Kothai saves JPEG, PNG, WebP, GIF and PDF.")])
  }

  func testAFailedAddKeepsTheShare() throws {
    let file = dir.appending(path: "scan.pdf")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try Data("%PDF-1.4".utf8).write(to: file)
    outbox.writeEntry = { _, _ in throw CocoaError(.fileWriteOutOfSpace) }

    XCTAssertThrowsError(try outbox.add(.file(file, name: "scan.pdf")))
    XCTAssertEqual(try Data(contentsOf: file), Data("%PDF-1.4".utf8))
    XCTAssertEqual(outbox.pending().count, 0)
  }

  // iOS does not promise the app group's path survives an app update: an entry
  // holding its old absolute path failed "file missing" and blocked the drain.
  func testAFileSendsAfterTheOutboxMoves() async throws {
    let file = dir.appending(path: "scan.pdf")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try Data("%PDF-1.4".utf8).write(to: file)
    let entry = try outbox.add(.file(file, name: "scan.pdf"))
    let moved = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: moved) }
    try FileManager.default.moveItem(at: dir, to: moved)
    // The stub answers without reading the body, so the file sent is checked here.
    let queued = try XCTUnwrap(Outbox(root: moved).pending().first)
    let bodyFile = try XCTUnwrap(sender.request(for: queued).bodyFile)
    XCTAssertEqual(try Data(contentsOf: bodyFile), Data("%PDF-1.4".utf8))
    Stub.replies = [.status(200, Data(#"{"id":"it_1","alreadySaved":false}"#.utf8))]

    let outcomes = await sender.drain(Outbox(root: moved))
    XCTAssertEqual(outcomes, [.saved(id: "it_1")])
    XCTAssertEqual(Stub.sent.map { $0.value(forHTTPHeaderField: "X-Kothai-Client-Id") }, [entry.clientId])
    XCTAssertEqual(Outbox(root: moved).pending().count, 0)
  }

  func testRecentKeepsTheLastFiveNewestFirst() throws {
    for n in 1...7 {
      let entry = try outbox.add(.note("\(n)"))
      outbox.settle(entry.clientId, .saved(id: "it_\(n)"))
    }
    XCTAssertEqual(outbox.recent(), (3...7).reversed().map { .saved(id: "it_\($0)") })
  }
}
