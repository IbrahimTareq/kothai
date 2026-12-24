import Foundation

/// iOS keeps the answers the app fetches in a cache on disk, titles, notes and
/// chats among them, and Disconnect did not clear it. Nothing reads them back, so
/// none are kept, which also covers an answer that lands after a clean-up.
/// Before the first request: a session keeps the cache it was made with.
func keepNoCopies(caches: URL) {
  // What an older version kept, and photos whose save was cut short. Only as the
  // app starts: later, a photo in there may still be waiting its turn.
  URLCache.shared.removeAllCachedResponses()
  URLCache.shared = URLCache(memoryCapacity: 0, diskCapacity: 0)
  try? FileManager.default.removeItem(at: caches.appending(path: "ImagePicker"))
}
