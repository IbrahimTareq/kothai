import Network
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Core/ holds symlinks to modules/kothai-share/ios/Core: the extension compiles
// the same sources the app's module does, so there is no module to import. One
// symlink per file: Xcode copied a symlinked folder as a resource and compiled
// none of it.

private let appGroup = "group.app.kothai.mobile"
private let groupRoot = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)!

/// Saves from inside the share sheet and never opens Kothai: opening the app
/// from an extension is what the iOS 26 share-extension reports are about
/// (the prototype's findings §3: `git show 60dde1e:apps/mobile/FINDINGS.md`),
/// and a save should not pull the user out of what they were reading.
final class ShareViewController: UIViewController {
  private let card = Card()
  private var answers: [String: Outcome] = [:]

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    let host = UIHostingController(rootView: CardView(card: card) { [weak self] in self?.close() })
    host.view.backgroundColor = .clear
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    Task { await run() }
  }

  private func run() async {
    guard let credentials = Credentials.read() else {
      card.show("Open Kothai to connect it to your server", done: true)
      return
    }
    let network = NWPathMonitor()
    network.start(queue: .main)
    defer { network.cancel() }
    let outbox = Outbox(root: groupRoot)
    // Only request(for:) and outcome(status:body:) are used: every save goes out
    // on the background session, whose answers arrive through Uploads.
    let sender = Sender(session: .shared, credentials: credentials)
    Uploads.shared.sender = sender
    Uploads.shared.onOutcome = { id, outcome in
      DispatchQueue.main.async { self.answers[id] = outcome }
    }

    // Older saves go out first, on the same background session, listed before
    // this share's entries exist so none is sent twice. One a previous share
    // started may still be uploading (a 50 MB PDF): sending it again would upload
    // it twice and its two answers would each be settled, so live tasks are skipped.
    let live = Set(await Uploads.session.allTasks.compactMap(\.taskDescription))
    for entry in outbox.pending() where !live.contains(entry.clientId) { start(entry, sender) }

    let inbox = groupRoot.appending(path: "inbox/\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: inbox) }
    let shared = await load(into: inbox)
    let saves = classify(text: shared.text, url: shared.url, files: shared.files)
    guard !saves.isEmpty else {
      return finish(shared.unread > 0 ? unreadLine(shared.unread) : "Nothing here Kothai can save")
    }

    let entries: [Entry]
    do {
      entries = try saves.map(outbox.add)
    } catch {
      return finish("Couldn't keep this on your phone: \(error.localizedDescription)")
    }
    for entry in entries { start(entry, sender) }

    let ids = Set(entries.map(\.clientId))
    await until(.seconds(4)) { ids.isSubset(of: self.answers.keys) }
    var offline = network.currentPath.status != .satisfied
    if !ids.isSubset(of: answers.keys), !offline { offline = !(await serverAnswers(credentials.server)) }
    // Read after the probe: an answer can land during its 2 s, and that save
    // must not then read as still sending.
    let waiting = !ids.isSubset(of: answers.keys)
    let summary = message(entries.compactMap { answers[$0.clientId] }, waiting: waiting, offline: offline)
    finish(shared.unread > 0 ? "\(summary)\n\(unreadLine(shared.unread))" : summary)
  }

  private func start(_ entry: Entry, _ sender: Sender) {
    var (request, bodyFile) = sender.request(for: entry)
    if bodyFile == nil {
      // A background session uploads only from a file, so a link or note's
      // JSON is written out; the delegate deletes it once answered.
      let file = Uploads.sending.appending(path: "\(entry.clientId).json")
      do {
        try FileManager.default.createDirectory(at: Uploads.sending, withIntermediateDirectories: true)
        try request.httpBody!.write(to: file)
      } catch {
        // It is in the outbox already: the app's next drain sends it.
        answers[entry.clientId] = .unreachable
        return
      }
      request.httpBody = nil
      bodyFile = file
    }
    let task = Uploads.session.uploadTask(with: request, fromFile: bodyFile!)
    task.taskDescription = entry.clientId
    task.resume()
  }

  private func finish(_ message: String) {
    card.show(message, done: false)
    Task {
      try? await Task.sleep(for: .seconds(1.2))
      close()
    }
  }

  private func close() {
    extensionContext?.completeRequest(returningItems: nil)
  }

  /// Images and PDFs are copied as files, one at a time, never read into
  /// memory: a share extension is killed past ~120 MB, and a PDF can be 50.
  /// `unread` counts what could not be read, so "3 photos" never reads as
  /// "Saved 2" with no word about the third.
  private func load(into inbox: URL) async -> (text: String?, url: URL?, files: [URL], unread: Int) {
    var text: String?
    var url: URL?
    var files: [URL] = []
    var unread = 0
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    for provider in providers {
      if let type = provider.registeredContentTypes.first(where: { $0.conforms(to: .pdf) || $0.conforms(to: .image) }) {
        guard let file = try? await copy(provider, type, into: inbox) else {
          unread += 1
          continue
        }
        // Off the main thread: the one moment an image is decoded.
        files.append(await Task.detached { (try? toJpegIfNeeded(file)) ?? file }.value)
      } else if url == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
        // Some apps hand a URL over as its string or as bytes, not as a URL.
        let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
        url = item as? URL ?? string(item).flatMap { URL(string: $0) }
        if url == nil { unread += 1 }
      } else if text == nil, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
        // Notes and others hand text over as UTF-8 Data rather than a String.
        text = string(try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier))
        if text == nil { unread += 1 }
      }
    }
    return (text, url, files, unread)
  }

  private func copy(_ provider: NSItemProvider, _ type: UTType, into inbox: URL) async throws -> URL {
    try await withCheckedThrowingContinuation { continuation in
      _ = provider.loadFileRepresentation(for: type, openInPlace: false) { file, _, error in
        // The file is deleted when this handler returns, so it is copied here.
        continuation.resume(
          with: Result {
            guard let file else { throw error! }
            // A folder each: three photos can all be called image.jpg.
            let dir = inbox.appending(path: UUID().uuidString)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            // classify() goes by extension, and some apps hand over a bare name.
            var name = file.lastPathComponent
            if file.pathExtension.isEmpty, let ext = type.preferredFilenameExtension { name += ".\(ext)" }
            let copy = dir.appending(path: name)
            try FileManager.default.copyItem(at: file, to: copy)
            return copy
          })
      }
    }
  }
}

private func string(_ item: NSSecureCoding?) -> String? {
  item as? String ?? (item as? Data).flatMap { String(data: $0, encoding: .utf8) }
}

private func unreadLine(_ count: Int) -> String {
  count == 1 ? "1 item couldn't be read" : "\(count) items couldn't be read"
}

/// Whether the server answers at all. A background session does not fail on a
/// refused connection either (server down, network up): it retries until the
/// server is back, so "nothing answered in 4 s" alone cannot tell a stopped
/// server from a big upload still going. Info is open and needs no key.
private func serverAnswers(_ server: URL) async -> Bool {
  let config = URLSessionConfiguration.ephemeral
  config.timeoutIntervalForRequest = 2
  let session = URLSession(configuration: config)
  // A session holds its delegate and connections until invalidated.
  defer { session.finishTasksAndInvalidate() }
  return (try? await session.data(from: server.appending(path: "api/v1/info"))) != nil
}

/// Polls rather than wiring a continuation to each answer: the sheet only ever
/// waits a few seconds.
@MainActor
private func until(_ limit: Duration, _ done: () -> Bool) async {
  let deadline = ContinuousClock.now + limit
  while !done(), ContinuousClock.now < deadline {
    try? await Task.sleep(for: .milliseconds(100))
  }
}

private func message(_ outcomes: [Outcome], waiting: Bool, offline: Bool) -> String {
  for outcome in outcomes {
    if case let .refused(text) = outcome { return text }
  }
  if outcomes.contains(.signedOut) { return "Sign in again in the Kothai app" }
  // Offline or server down, a background session does not fail: it waits for
  // connectivity or retries, so nothing answers. The save is in the outbox.
  if outcomes.contains(.unreachable) || (waiting && offline) {
    return "Saved on this phone, will send when Kothai can reach your server"
  }
  // A big PDF still uploading: the background session carries on after the
  // sheet closes, but nothing has answered yet, so "Saved" would be a guess.
  if waiting { return "Sending… you can close this" }
  if outcomes.contains(where: { if case .alreadySaved = $0 { true } else { false } }) { return "Already saved" }
  return outcomes.count == 1 ? "Saved" : "Saved \(outcomes.count)"
}

/// Every save goes out on a background session, so a large upload finishes
/// after the sheet is gone.
private final class Uploads: NSObject, URLSessionDataDelegate {
  static let shared = Uploads()
  static let sending = groupRoot.appending(path: "sending")
  // One per process: iOS refuses a second session with the same identifier,
  // and one extension process can serve several shares.
  static let session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: "app.kothai.mobile.share")
    // Background uploads from an extension need the container they share with the app.
    config.sharedContainerIdentifier = appGroup
    return URLSession(configuration: config, delegate: shared, delegateQueue: nil)
  }()

  // Set before the session is first touched, so answers for uploads a previous
  // process started (delivered to the first session made with this identifier)
  // still settle.
  var sender: Sender!
  var onOutcome: ((String, Outcome) -> Void)?
  // The session's own serial delegate queue is the only one to touch this.
  private var bodies: [Int: Data] = [:]

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    bodies[dataTask.taskIdentifier, default: Data()].append(data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let body = bodies.removeValue(forKey: task.taskIdentifier)
    guard let id = task.taskDescription else { return }
    try? FileManager.default.removeItem(at: Self.sending.appending(path: "\(id).json"))
    let outcome =
      if error == nil, let response = task.response as? HTTPURLResponse {
        sender.outcome(status: response.statusCode, body: body)
      } else {
        Outcome.unreachable
      }
    Outbox(root: groupRoot).settle(id, outcome)
    onOutcome?(id, outcome)
  }
}

private final class Card: ObservableObject {
  @Published var message = "Saving…"
  @Published var done = false

  func show(_ message: String, done: Bool) {
    self.message = message
    self.done = done
  }
}

private struct CardView: View {
  @ObservedObject var card: Card
  let close: () -> Void

  var body: some View {
    VStack(spacing: 16) {
      Text(card.message)
        .font(.headline)
        .multilineTextAlignment(.center)
      if card.done {
        Button("Done", action: close)
          .buttonStyle(.borderedProminent)
      }
    }
    .padding(24)
    .frame(maxWidth: 320)
    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20))
    .shadow(radius: 12)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
