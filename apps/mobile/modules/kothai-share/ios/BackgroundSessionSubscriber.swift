import ExpoModulesCore

/// A share's upload that finishes after the sheet closed is delivered to the
/// app: iOS wakes it with the session's identifier. Making that session here
/// is what receives the answers and settles the outbox; with no session the
/// entry stayed queued and the drain uploaded it again.
public class BackgroundSessionSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    // Expo waits for every subscriber's handler before calling iOS's own.
    guard identifier == BackgroundUploads.identifier else { return completionHandler() }
    BackgroundUploads.shared.finishEvents = completionHandler
    _ = BackgroundUploads.session
  }
}
