import ExpoModulesCore

public class LeftoversSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    keepNoCopies(caches: .cachesDirectory)
    return true
  }
}
