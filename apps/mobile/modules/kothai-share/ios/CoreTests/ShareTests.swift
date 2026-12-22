import XCTest
@testable import KothaiCore

final class ShareTests: XCTestCase {
  func testALoneUrlInTextIsALink() {
    XCTAssertEqual(
      classify(text: "  https://example.com/a?b=1 \n", url: nil, files: []),
      [.link(URL(string: "https://example.com/a?b=1")!)]
    )
  }

  func testProseWithALinkIsANote() {
    XCTAssertEqual(
      classify(text: "Look at this: https://example.com/a", url: nil, files: []),
      [.note("Look at this: https://example.com/a")]
    )
  }

  func testJavascriptIsNeverALink() {
    XCTAssertEqual(classify(text: nil, url: URL(string: "javascript:alert(1)"), files: []), [])
    XCTAssertEqual(classify(text: nil, url: URL(string: "data:text/html,hi"), files: []), [])
    XCTAssertEqual(classify(text: nil, url: URL(fileURLWithPath: "/tmp/a.html"), files: []), [])
    XCTAssertEqual(classify(text: "javascript:alert(1)", url: nil, files: []), [.note("javascript:alert(1)")])
  }

  func testThreeImagesAreThreeSaves() {
    let files = ["IMG_1.jpg", "IMG_2.jpg", "IMG_3.png"].map { URL(fileURLWithPath: "/group/\($0)") }
    XCTAssertEqual(
      classify(text: nil, url: nil, files: files),
      files.map { .file($0, name: $0.lastPathComponent) }
    )
  }

  func testAPdfIsAFileNamedAsShared() {
    let pdf = URL(fileURLWithPath: "/group/Quarterly Report.pdf")
    XCTAssertEqual(classify(text: nil, url: nil, files: [pdf]), [.file(pdf, name: "Quarterly Report.pdf")])
  }
}
