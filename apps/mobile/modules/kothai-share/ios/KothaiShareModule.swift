import ExpoModulesCore
import Foundation
import QuickLook

// The share extension's own folder (targets/share/ShareViewController.swift):
// the app and the extension must read and write one outbox.
private let groupRoot = FileManager.default.containerURL(
  forSecurityApplicationGroupIdentifier: "group.app.kothai.mobile")!

/// Core, as the app's screens need it. Saves go out on an ordinary session,
/// which cannot see the extension's background uploads: an entry the extension
/// is still uploading may be sent again from here. That is safe because both
/// carry one client id, which the server answers with the first item.
public class KothaiShareModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KothaiShare")

    AsyncFunction("setCredentials") { (server: String, token: String, keyName: String, keyId: String) in
      guard let url = URL(string: server) else { throw URLError(.badURL) }
      try Credentials.write(.init(server: url, token: token, keyName: keyName, keyId: keyId))
    }

    AsyncFunction("clearCredentials") {
      Credentials.clear()
    }

    AsyncFunction("connected") { () -> [String: String]? in
      Credentials.read().map {
        ["server": $0.server.absoluteString, "token": $0.token, "keyName": $0.keyName, "keyId": $0.keyId ?? ""]
      }
    }

    AsyncFunction("save") { (text: String) async throws -> [String: String] in
      guard let save = classify(text: text, url: nil, files: []).first else { throw CocoaError(.coderInvalidValue) }
      return try await send(save)
    }

    AsyncFunction("saveFile") { (uri: URL, name: String, _: String) async throws -> [String: String] in
      // The outbox moves its file, and the picker's copy is not ours to move.
      let dir = groupRoot.appending(path: "inbox/\(UUID().uuidString)")
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      defer { try? FileManager.default.removeItem(at: dir) }
      let copy = dir.appending(path: (name as NSString).lastPathComponent)
      try FileManager.default.copyItem(at: uri, to: copy)
      let file = try toJpegIfNeeded(copy)
      return try await send(.file(file, name: file.lastPathComponent))
    }

    AsyncFunction("pending") {
      Outbox(root: groupRoot).pending().count
    }

    AsyncFunction("drain") { () async -> [[String: String]] in
      guard let credentials = Credentials.read() else { return [] }
      return await Sender(session: .shared, credentials: credentials).drain(Outbox(root: groupRoot)).map(describe)
    }

    AsyncFunction("recent") {
      Outbox(root: groupRoot).recent().map(describe)
    }

    // A PDF needs the key, so Safari cannot fetch it: the app downloads it and
    // Quick Look shows the copy.
    AsyncFunction("openFile") { (path: URL) -> Bool in
      guard let top = appContext?.utilities?.currentViewController() else { return false }
      let preview = QLPreviewController()
      let source = OneFile(path)
      preview.dataSource = source
      // The controller holds its source weakly.
      objc_setAssociatedObject(preview, &OneFile.key, source, .OBJC_ASSOCIATION_RETAIN)
      top.present(preview, animated: true)
      return true
    }.runOnQueue(.main)
  }
}

private final class OneFile: NSObject, QLPreviewControllerDataSource {
  static var key = 0
  let url: URL
  init(_ url: URL) { self.url = url }
  func numberOfPreviewItems(in _: QLPreviewController) -> Int { 1 }
  func previewController(_: QLPreviewController, previewItemAt _: Int) -> QLPreviewItem { url as NSURL }
}

private func send(_ save: Save) async throws -> [String: String] {
  let outbox = Outbox(root: groupRoot)
  let entry = try outbox.add(save)
  // Queued either way: it goes with the next drain once signed in again.
  guard let credentials = Credentials.read() else { return describe(.signedOut) }
  let outcome = await Sender(session: .shared, credentials: credentials).send(entry)
  outbox.settle(entry.clientId, outcome)
  return describe(outcome)
}

/// The shape index.ts declares as Outcome.
private func describe(_ outcome: Outcome) -> [String: String] {
  switch outcome {
  case let .saved(id): ["kind": "saved", "id": id]
  case let .alreadySaved(id): ["kind": "alreadySaved", "id": id]
  case let .refused(message): ["kind": "refused", "message": message]
  case .signedOut: ["kind": "signedOut"]
  case .unreachable: ["kind": "unreachable"]
  }
}
