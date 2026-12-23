import XCTest
@testable import KothaiCore

/// What the share extension starts, the app may finish: iOS wakes the app to
/// deliver a big upload's answer after the sheet has closed.
final class BackgroundUploadsTests: XCTestCase {
  var dir: URL!
  var outbox: Outbox!

  override func setUp() {
    dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    outbox = Outbox(root: dir)
    Stub.replies = []
    Stub.sent = []
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  /// Runs one request for `entry` through `uploads` as its session's delegate,
  /// as a background session would, and waits for it to settle.
  private func complete(_ entry: Entry, _ uploads: BackgroundUploads, reply: Stub.Reply) async throws -> Outcome {
    let marker = outbox.marker(entry.clientId)
    try FileManager.default.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data().write(to: marker)
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [Stub.self]
    let session = URLSession(configuration: config, delegate: uploads, delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    Stub.replies = [reply]
    let settled = expectation(description: "settled")
    nonisolated(unsafe) var outcome: Outcome?
    uploads.onOutcome = { _, answer in
      outcome = answer
      settled.fulfill()
    }
    let task = session.dataTask(with: URLRequest(url: URL(string: "https://kothai.example/api/v1/items")!))
    task.taskDescription = entry.clientId
    task.resume()
    await fulfillment(of: [settled], timeout: 5)
    return try XCTUnwrap(outcome)
  }

  func testACompletedBackgroundTaskSettlesItsEntryOnce() async throws {
    let entry = try outbox.add(.note("milk"))
    let uploads = BackgroundUploads(root: dir)
    uploads.sender = Sender(
      session: .shared,
      credentials: .init(server: URL(string: "https://kothai.example/")!, token: "tok_123", keyName: "iPhone")
    )

    let outcome = try await complete(entry, uploads, reply: .status(201, Data(#"{"id":"it_1","alreadySaved":false}"#.utf8)))
    XCTAssertEqual(outcome, .saved(id: "it_1"))
    XCTAssertEqual(outbox.pending().count, 0)
    XCTAssertEqual(outbox.recent(), [.saved(id: "it_1")])
    XCTAssertFalse(FileManager.default.fileExists(atPath: outbox.marker(entry.clientId).path))
  }

  // The app has no Sender of its own when iOS wakes it: it reads the keychain,
  // which under `swift test` holds nothing.
  func testWithNoSenderAndNoCredentialsTheEntryStaysQueued() async throws {
    let entry = try outbox.add(.note("milk"))
    let uploads = BackgroundUploads(root: dir)

    let outcome = try await complete(entry, uploads, reply: .status(201, Data(#"{"id":"it_1","alreadySaved":false}"#.utf8)))
    XCTAssertEqual(outcome, .signedOut)
    XCTAssertEqual(outbox.pending().map(\.clientId), [entry.clientId])
  }
}
