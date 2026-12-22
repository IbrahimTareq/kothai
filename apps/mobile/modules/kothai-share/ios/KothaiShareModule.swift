import ExpoModulesCore
import Foundation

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

    AsyncFunction("setCredentials") { (server: String, token: String, keyName: String) in
      guard let url = URL(string: server) else { throw URLError(.badURL) }
      try Credentials.write(.init(server: url, token: token, keyName: keyName))
    }

    AsyncFunction("clearCredentials") {
      Credentials.clear()
    }

    AsyncFunction("connected") { () -> [String: String]? in
      Credentials.read().map { ["server": $0.server.absoluteString, "keyName": $0.keyName] }
    }

    AsyncFunction("saveNote") { (text: String) async throws -> [String: String] in
      let outbox = Outbox(root: groupRoot)
      let entry = try outbox.add(.note(text))
      // Queued either way: it goes with the next drain once signed in again.
      guard let credentials = Credentials.read() else { return describe(.signedOut) }
      let outcome = await Sender(session: .shared, credentials: credentials).send(entry)
      outbox.settle(entry.clientId, outcome)
      return describe(outcome)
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
  }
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
