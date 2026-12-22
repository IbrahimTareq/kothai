import XCTest
@testable import KothaiCore

final class SenderTests: XCTestCase {
  var dir: URL!
  var outbox: Outbox!
  let sender = Sender(
    session: .shared,
    credentials: .init(server: URL(string: "https://kothai.example/")!, token: "tok_123", keyName: "iPhone")
  )

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    outbox = Outbox(root: dir)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: dir)
  }

  func testFileBodyIsStreamedFromDiskNeverLoaded() throws {
    let entry = try outbox.add(.file(try shared("scan.pdf"), name: "scan.pdf"))
    let (request, bodyFile) = sender.request(for: entry)
    XCTAssertNil(request.httpBody)
    XCTAssertNil(request.httpBodyStream)
    let file = try XCTUnwrap(bodyFile)
    XCTAssertEqual(try Data(contentsOf: file), Data("%PDF-1.4".utf8))
  }

  func testRequestCarriesBearerClientIdFilename() throws {
    let name = "Ünïcode report.pdf"
    let entry = try outbox.add(.file(try shared(name), name: name))
    let (request, _) = sender.request(for: entry)
    XCTAssertEqual(request.url, URL(string: "https://kothai.example/api/v1/items"))
    XCTAssertEqual(request.httpMethod, "POST")
    XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer tok_123")
    XCTAssertEqual(request.value(forHTTPHeaderField: "X-Kothai-Client-Id"), entry.clientId)
    XCTAssertNotNil(UUID(uuidString: entry.clientId))
    XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/octet-stream")
    XCTAssertEqual(request.value(forHTTPHeaderField: "X-Kothai-Filename"), "%C3%9Cn%C3%AFcode%20report.pdf")
  }

  func testLinksAndNotesAreJson() throws {
    let link = sender.request(for: try outbox.add(.link(URL(string: "https://a.example/x")!)))
    XCTAssertNil(link.bodyFile)
    XCTAssertEqual(link.0.value(forHTTPHeaderField: "Content-Type"), "application/json")
    XCTAssertEqual(try json(link.0.httpBody), ["url": "https://a.example/x"])

    let note = sender.request(for: try outbox.add(.note("milk, eggs")))
    XCTAssertEqual(note.0.value(forHTTPHeaderField: "Content-Type"), "application/json")
    XCTAssertEqual(try json(note.0.httpBody), ["text": "milk, eggs"])
  }

  func testOutcomeSaved() {
    XCTAssertEqual(sender.outcome(status: 200, body: Data(#"{"id":"it_1","alreadySaved":false}"#.utf8)), .saved(id: "it_1"))
  }

  func testOutcomeAlreadySaved() {
    XCTAssertEqual(sender.outcome(status: 200, body: Data(#"{"id":"it_1","alreadySaved":true}"#.utf8)), .alreadySaved(id: "it_1"))
  }

  func testOutcome401IsSignedOut() {
    XCTAssertEqual(sender.outcome(status: 401, body: refusal("auth_required", "Sign in")), .signedOut)
  }

  func testOutcome413And415AreRefusedWithTheServersMessage() {
    XCTAssertEqual(
      sender.outcome(status: 413, body: refusal("too_large", "Images can be up to 25 MB.")),
      .refused(message: "Images can be up to 25 MB.")
    )
    XCTAssertEqual(
      sender.outcome(status: 415, body: refusal("unsupported_file", "Kothai saves JPEG, PNG, WebP, GIF and PDF.")),
      .refused(message: "Kothai saves JPEG, PNG, WebP, GIF and PDF.")
    )
  }

  func testOutcome500And429AreUnreachable() {
    XCTAssertEqual(sender.outcome(status: 500, body: refusal("internal", "Something broke")), .unreachable)
    XCTAssertEqual(sender.outcome(status: 503, body: nil), .unreachable)
    XCTAssertEqual(sender.outcome(status: 429, body: refusal("rate_limited", "Slow down")), .unreachable)
  }

  func testA4xxThatIsNotKothaisAnswerStaysQueued() {
    XCTAssertEqual(sender.outcome(status: 404, body: Data("<html>Not Found</html>".utf8)), .unreachable)
  }

  private func shared(_ name: String) throws -> URL {
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let url = dir.appending(path: name)
    try Data("%PDF-1.4".utf8).write(to: url)
    return url
  }

  private func json(_ body: Data?) throws -> [String: String] {
    try JSONDecoder().decode([String: String].self, from: XCTUnwrap(body))
  }
}

func refusal(_ code: String, _ error: String) -> Data {
  try! JSONEncoder().encode(["code": code, "error": error])
}
