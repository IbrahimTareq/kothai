import Foundation

/// The app group the app and the share extension share. Global, so read only
/// when first used: under `swift test` on the Mac there is no such container.
public let appGroup = "group.app.kothai.mobile"
public let groupRoot = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)!

/// The share extension sends every save on this background session, so a large
/// upload finishes after the sheet is gone. When it finishes with the sheet
/// closed, iOS wakes the app instead, which makes this same session to receive
/// the answers: the app once had no session with this identifier, so the entry
/// was never settled and its drain uploaded the 50 MB PDF a second time.
// @unchecked: `sender`, `onOutcome` and `finishEvents` are set before the session
// is first touched or from its own serial delegate queue, and `bodies` is
// touched only from that queue.
public final class BackgroundUploads: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  public static let identifier = "app.kothai.mobile.share"
  public static let shared = BackgroundUploads(root: groupRoot)
  // One per process: iOS refuses a second session with the same identifier,
  // and one extension process can serve several shares.
  public static let session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: identifier)
    // Background uploads from an extension need the container they share with the app.
    config.sharedContainerIdentifier = appGroup
    return URLSession(configuration: config, delegate: shared, delegateQueue: nil)
  }()

  // Set before the session is first touched, so answers for uploads a previous
  // process started (delivered to the first session made with this identifier)
  // still settle. The app, woken for those answers, has none: it is read from
  // the keychain then.
  public var sender: Sender?
  public var onOutcome: ((String, Outcome) -> Void)?
  /// The app's completion handler from iOS, called once every waiting answer is
  /// in: until then iOS keeps the app awake for them.
  public var finishEvents: (() -> Void)?
  private let outbox: Outbox
  private var bodies: [Int: Data] = [:]

  init(root: URL) {
    outbox = Outbox(root: root)
  }

  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    bodies[dataTask.taskIdentifier, default: Data()].append(data)
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let body = bodies.removeValue(forKey: task.taskIdentifier)
    guard let id = task.taskDescription else { return }
    try? FileManager.default.removeItem(at: outbox.marker(id))
    let outcome: Outcome =
      if error == nil, let response = task.response as? HTTPURLResponse {
        if let sender = sender ?? Credentials.read().map({ Sender(session: .shared, credentials: $0) }) {
          sender.outcome(status: response.statusCode, body: body)
        } else {
          // The key was cleared on this phone: the entry waits for signing in again.
          .signedOut
        }
      } else {
        .unreachable
      }
    outbox.settle(id, outcome)
    onOutcome?(id, outcome)
  }

  // Apple's contract: the handler is called on the main queue.
  public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    // Unchecked: iOS's handler is not marked Sendable, and it is only called once, on main.
    nonisolated(unsafe) let finish = finishEvents
    finishEvents = nil
    DispatchQueue.main.async { finish?() }
  }
}
