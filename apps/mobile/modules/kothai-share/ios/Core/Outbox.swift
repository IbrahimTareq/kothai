import Foundation

/// A Save as the outbox keeps it: a file's URL points at its copy in the outbox,
/// `<root>/outbox/<clientId>.payload`.
public typealias StoredSave = Save

public struct Entry: Codable, Sendable {
  /// Sent as X-Kothai-Client-Id: a resend after a timeout answers with the
  /// first item instead of saving it twice.
  public let clientId: String
  public let save: StoredSave
  public let createdAt: Date
  /// The address this phone was connected to when it was saved. Absent from an
  /// entry written before this was kept, which goes to whichever is connected.
  public let server: String?
}

public enum Outcome: Codable, Equatable, Sendable {
  case saved(id: String)
  case alreadySaved(id: String)
  /// A 4xx other than 401, with the server's message. The entry leaves the outbox.
  case refused(message: String)
  /// 401: the key was removed. The entry stays queued for after signing in again.
  case signedOut
  /// Network down, timeout, 429 or 5xx. The entry stays queued.
  case unreachable
}

/// Saves not yet answered, kept in the app group so the extension and the app
/// both see them: one JSON file per entry, beside its payload, in `<root>/outbox/`.
public final class Outbox {
  private let dir: URL
  private let sendingDir: URL
  private let recentFile: URL
  private let fm = FileManager.default
  /// Tests swap this to make the entry's write fail after its payload moved in.
  var writeEntry: (Data, URL) throws -> Void = { try $0.write(to: $1, options: .atomic) }

  public init(root: URL) {
    dir = root.appending(path: "outbox")
    sendingDir = root.appending(path: "sending")
    recentFile = root.appending(path: "recent.json")
  }

  public func add(_ save: Save, server: String?) throws -> Entry {
    try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let id = UUID().uuidString
    var stored = save
    if case let .file(file, name) = save {
      // Moved, not copied: a 50 MB PDF would otherwise sit in the group twice.
      let payload = payloadFile(id)
      try fm.moveItem(at: file, to: payload)
      stored = .file(payload, name: name)
    }
    let entry = Entry(clientId: id, save: stored, createdAt: Date(), server: server)
    do {
      try write(entry)
    } catch {
      // With no entry, nothing would ever send the moved payload: the share
      // would be lost. Put it back so the caller still has it.
      if case let .file(file, _) = save, case let .file(payload, _) = stored {
        try? fm.moveItem(at: payload, to: file)
      }
      throw error
    }
    return entry
  }

  /// Oldest first.
  public func pending() -> [Entry] {
    // There is no outbox folder until the first save.
    let files = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension == "json" }
      .compactMap { try? JSONDecoder().decode(Entry.self, from: Data(contentsOf: $0)) }
      .map { entry in
        // Always from this root, whatever the entry says: iOS does not promise
        // the group's path survives an app update, and entries written before
        // this carried their absolute path, which then failed "file missing"
        // and held up every save behind it.
        guard case let .file(_, name) = entry.save else { return entry }
        return Entry(clientId: entry.clientId, save: .file(payloadFile(entry.clientId), name: name), createdAt: entry.createdAt, server: entry.server)
      }
      .sorted { $0.createdAt < $1.createdAt }
  }

  /// Entries made for another server than this one. Never sent by themselves:
  /// disconnecting and connecting to another Kothai gave it the first one's saves.
  public func elsewhere(_ server: String) -> [Entry] {
    pending().filter { $0.server != nil && $0.server != server }
  }

  /// Makes them this server's: the same Kothai may have a new address, and only
  /// the person knows.
  public func adopt(_ server: String) throws {
    for e in elsewhere(server) {
      try write(Entry(clientId: e.clientId, save: e.save, createdAt: e.createdAt, server: server))
    }
  }

  private func write(_ entry: Entry) throws {
    var save = entry.save
    // Only the name is written; pending() finds the file from the root.
    if case let .file(payload, name) = save { save = .file(URL(string: payload.lastPathComponent)!, name: name) }
    let written = Entry(clientId: entry.clientId, save: save, createdAt: entry.createdAt, server: entry.server)
    try writeEntry(JSONEncoder().encode(written), entryFile(entry.clientId))
  }

  public func remove(_ id: String) {
    // The entry goes first: an entry whose payload is gone could never send, and
    // would hold up every save behind it. A stray payload only wastes space.
    try? fm.removeItem(at: entryFile(id))
    try? fm.removeItem(at: payloadFile(id))
  }

  /// Takes an answered entry out and records its outcome. Signed out and
  /// unreachable are not answers: the entry stays.
  public func settle(_ id: String, _ outcome: Outcome) {
    switch outcome {
    case .saved, .alreadySaved, .refused:
      remove(id)
      // The list is only what Home shows; failing to write it must not keep a
      // sent save queued, or it would be sent again.
      try? JSONEncoder().encode(Array(([outcome] + recent()).prefix(5)))
        .write(to: recentFile, options: .atomic)
    case .signedOut, .unreachable:
      break
    }
  }

  /// The last 5 answered saves, newest first.
  public func recent() -> [Outcome] {
    (try? JSONDecoder().decode([Outcome].self, from: Data(contentsOf: recentFile))) ?? []
  }

  /// Written when the share extension starts an entry's background upload and
  /// removed when it is answered; a link or note's body is the marker itself,
  /// since a background session uploads only from a file.
  public func marker(_ id: String) -> URL { sendingDir.appending(path: "\(id).json") }

  /// Entries a background upload is still carrying, which a drain must not send
  /// again: the app re-uploaded a 50 MB PDF the sheet was still sending. A
  /// marker over a day old is ignored: the extension can be killed and iOS never
  /// wake the app with the answer, and that entry must still go (its client id
  /// keeps a resend from saving twice).
  public func sending(now: Date = Date()) -> Set<String> {
    let markers = (try? fm.contentsOfDirectory(at: sendingDir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
    return Set(
      markers.filter {
        let written = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        return now.timeIntervalSince(written) < 24 * 60 * 60
      }.map { $0.deletingPathExtension().lastPathComponent })
  }

  private func entryFile(_ id: String) -> URL { dir.appending(path: "\(id).json") }
  private func payloadFile(_ id: String) -> URL { dir.appending(path: "\(id).payload") }
}
