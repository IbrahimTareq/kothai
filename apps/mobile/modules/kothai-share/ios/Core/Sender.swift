import Foundation

/// Builds the request for an entry and reads its answer. The share extension
/// sends fresh shares on its own background session through `request(for:)` and
/// `outcome(status:body:)`, since background sessions take no async calls;
/// `drain` sends what is still queued on an ordinary session.
public struct Sender: Sendable {
  private let session: URLSession
  private let credentials: Credentials.Value

  public init(session: URLSession, credentials: Credentials.Value) {
    self.session = session
    self.credentials = credentials
  }

  /// A file's body is `bodyFile`, for `uploadTask(with:fromFile:)`: a 50 MB PDF
  /// loaded as Data would push the extension past its memory limit.
  public func request(for entry: Entry) -> (URLRequest, bodyFile: URL?) {
    var request = URLRequest(url: credentials.server.appending(path: "api/v1/items"))
    request.httpMethod = "POST"
    request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
    request.setValue(entry.clientId, forHTTPHeaderField: "X-Kothai-Client-Id")
    switch entry.save {
    case let .file(payload, name):
      request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
      request.setValue(encodeURIComponent(name), forHTTPHeaderField: "X-Kothai-Filename")
      return (request, payload)
    case let .link(url):
      json(["url": url.absoluteString], into: &request)
    case let .note(text):
      json(["text": text], into: &request)
    }
    return (request, nil)
  }

  public func outcome(status: Int, body: Data?) -> Outcome {
    switch status {
    case 200..<300:
      // Not Kothai's answer (a proxy's page): keep it queued. The resend carries
      // the same client id, so it cannot save twice.
      guard let answer = body.flatMap({ try? JSONDecoder().decode(Answer.self, from: $0) }) else { return .unreachable }
      return answer.alreadySaved ? .alreadySaved(id: answer.id) : .saved(id: answer.id)
    case 401:
      return .signedOut
    case 429:
      return .unreachable
    case 400..<500:
      // Only Kothai's own refusal drops a save. A 4xx without it comes from
      // something in front of the server (a proxy mid-restart, a wrong path) and
      // would otherwise delete every queued save.
      guard let refusal = body.flatMap({ try? JSONDecoder().decode(Refusal.self, from: $0) }) else { return .unreachable }
      return .refused(message: refusal.error)
    default:
      return .unreachable
    }
  }

  /// Sends queued entries oldest first. Stops at the first save that does not
  /// get an answer: after a 401 every other one would be a 401 too, and offline
  /// or rate-limited each would only wait out its own failure. Entries the share
  /// extension is still uploading are left to it, and those made for another
  /// server wait.
  public func drain(_ outbox: Outbox) async -> [Outcome] {
    var outcomes: [Outcome] = []
    let skipped = outbox.sending().union(outbox.elsewhere(credentials.server.absoluteString).map(\.clientId))
    for entry in outbox.pending() where !skipped.contains(entry.clientId) {
      let outcome = await send(entry)
      outcomes.append(outcome)
      outbox.settle(entry.clientId, outcome)
      if outcome == .signedOut || outcome == .unreachable { break }
    }
    return outcomes
  }

  /// One entry, without settling it: the app's note box sends its own note
  /// at once rather than behind every older save.
  public func send(_ entry: Entry) async -> Outcome {
    let (request, bodyFile) = request(for: entry)
    do {
      let (data, response) =
        if let bodyFile {
          try await session.upload(for: request, fromFile: bodyFile)
        } else {
          try await session.data(for: request)
        }
      return outcome(status: (response as! HTTPURLResponse).statusCode, body: data)
    } catch {
      return .unreachable
    }
  }

  private func json(_ body: [String: String], into request: inout URLRequest) {
    // application/json, not text/plain: the server's CSRF check refuses a
    // cross-site-sendable content type.
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try! JSONEncoder().encode(body)
  }
}

private struct Answer: Decodable {
  let id: String
  let alreadySaved: Bool
}

private struct Refusal: Decodable {
  let error: String
}

// The server reads the header with decodeURIComponent; HTTP headers carry ASCII only.
private func encodeURIComponent(_ s: String) -> String {
  var allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
  allowed.insert(charactersIn: "-_.!~*'()")
  return s.addingPercentEncoding(withAllowedCharacters: allowed)!
}
