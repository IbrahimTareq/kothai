import Foundation
import Security

/// The server address and key, in the keychain group the app and the share
/// extension share.
public enum Credentials {
  public struct Value: Codable, Sendable {
    public let server: URL
    public let token: String
    public let keyName: String
    /// What removes the key from the server. Absent from a phone connected
    /// before the app could read the library.
    public let keyId: String?

    public init(server: URL, token: String, keyName: String, keyId: String? = nil) {
      self.server = server
      self.token = token
      self.keyName = keyName
      self.keyId = keyId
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

  /// Updates in place, adding only when there is nothing yet: a delete-then-add
  /// that failed halfway would leave the phone with no key at all.
  public static func write(_ value: Value) throws {
    let attributes: [CFString: Any] = [
      kSecValueData: try JSONEncoder().encode(value),
      // A background upload may finish while the phone is locked.
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock,
    ]
    var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
    }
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
