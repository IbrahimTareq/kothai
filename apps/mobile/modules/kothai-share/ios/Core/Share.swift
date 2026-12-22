import Foundation
import UniformTypeIdentifiers

/// One thing to save: each becomes its own card and its own request.
public enum Save: Codable, Equatable, Sendable {
  case link(URL)
  case note(String)
  /// A file already in the app group; `name` is what it was shared as.
  case file(URL, name: String)
}

/// What a share becomes. Text whose trimmed whole is one http(s) URL is a link;
/// any other text is a note; every image or PDF is its own file.
public func classify(text: String?, url: URL?, files: [URL]) -> [Save] {
  var saves: [Save] = []
  // Safari hands over the page's URL and, beside it, its title or the same URL
  // as text. Saving both would make two cards for one share, so a web URL wins
  // (the prototype's rule: webUrl ?? text).
  if let url, let link = webLink(url.absoluteString) {
    saves.append(.link(link))
  } else if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
    saves.append(webLink(text).map(Save.link) ?? .note(text))
  }
  for file in files {
    guard let type = UTType(filenameExtension: file.pathExtension),
      type.conforms(to: .image) || type.conforms(to: .pdf)
    else { continue }
    saves.append(.file(file, name: file.lastPathComponent))
  }
  return saves
}

// Only http(s): another app can share a javascript:, data: or file: URL, and it
// would otherwise be saved as a link (apps/mobile/share.ts). Whitespace is
// checked by hand because URL(string:) now percent-encodes spaces, which would
// turn "see https://a.com" into one URL.
private func webLink(_ s: String) -> URL? {
  guard !s.contains(where: \.isWhitespace), let url = URL(string: s),
    let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
    url.host()?.isEmpty == false
  else { return nil }
  return url
}
