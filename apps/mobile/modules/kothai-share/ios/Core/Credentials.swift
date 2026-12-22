import Foundation
import Security

/// The server address and save key, in the keychain group the app and the share
/// extension share.
public enum Credentials {
  public struct Value: Codable, Sendable {
    public let server: URL
    public let token: String
    public let keyName: String

    public init(server: URL, token: String, keyName: String) {
      self.server = server
      self.token = token
      self.keyName = keyName
    }
  }

  public static func read() -> Value? {
    var q = query
    q[kSecReturnData] = true
    q[kSecMatchLimit] = kSecMatchLimitOne
    var data: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &data) == errSecSuccess, let data = data as? Data else { return nil }
    return try? JSONDecoder().decode(Value.self, from: data)
  }

  public static func write(_ value: Value) throws {
    clear()
    var q = query
    q[kSecValueData] = try JSONEncoder().encode(value)
    // A background upload may finish while the phone is locked.
    q[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlock
    let status = SecItemAdd(q as CFDictionary, nil)
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }

  public static func clear() {
    SecItemDelete(query as CFDictionary)
  }

  private static var query: [CFString: Any] {
    var q: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "app.kothai.mobile",
      kSecAttrAccount: "credentials",
    ]
    // Info.plist names the group; under `swift test` there is no entitlement,
    // and asking for a group would fail every call.
    if let group = Bundle.main.object(forInfoDictionaryKey: "KothaiKeychainGroup") as? String {
      q[kSecAttrAccessGroup] = group
    }
    return q
  }
}
