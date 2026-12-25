import CryptoKit
import ExpoModulesCore
import Foundation
import Security

/** 私钥由 Secure Enclave 创建。既不从 Keychain 导出私钥，也不退回软件密钥。 */
public final class SindreDeviceVaultModule: Module {
  private static let lock = NSLock()
  private let algorithm: SecKeyAlgorithm = .eciesEncryptionCofactorX963SHA256AESGCM
  private let maxBytes = 8 * 1_024 * 1_024
  private enum Failure: Error { case invalid, unavailable }

  private func query(_ scope: String, _ id: String) throws -> [CFString: Any] {
    let valid = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
    for value in [scope, id] {
      guard (1...72).contains(value.utf8.count), value.unicodeScalars.allSatisfy(valid.contains) else { throw Failure.invalid }
    }
    return [kSecClass: kSecClassKey, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeyClass: kSecAttrKeyClassPrivate,
            kSecAttrApplicationTag: Data("sm.ownedfile.v1:\(scope):\(id)".utf8)]
  }
  private func find(_ q: [CFString: Any]) throws -> SecKey? {
    var attributes = q
    attributes[kSecReturnRef] = true
    attributes[kSecMatchLimit] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(attributes as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let item = value, CFGetTypeID(item) == SecKeyGetTypeID() else { throw Failure.unavailable }
    let key = item as! SecKey
    guard let attrs = SecKeyCopyAttributes(key) as? [CFString: Any],
          (attrs[kSecAttrTokenID] as? String) == kSecAttrTokenIDSecureEnclave as String,
          SecKeyIsAlgorithmSupported(key, .decrypt, algorithm) else { throw Failure.unavailable }
    return key
  }
  public func definition() -> ModuleDefinition {
    Name("SindreDeviceVault")
    AsyncFunction("keyStore") { () -> String? in SecureEnclave.isAvailable ? "ios-secure-enclave" : nil }
    AsyncFunction("hasKey") { (scope: String, id: String) -> Bool in try self.find(self.query(scope, id)) != nil }
    AsyncFunction("provision") { (scope: String, id: String) -> String in
      Self.lock.lock(); defer { Self.lock.unlock() }
      let q = try self.query(scope, id)
      guard SecureEnclave.isAvailable else { throw Failure.unavailable }
      if try self.find(q) != nil { return "exists" }
      var error: Unmanaged<CFError>?
      guard let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, &error)
        else { _ = error?.takeRetainedValue(); throw Failure.unavailable }
      let attributes: [CFString: Any] = [
        kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits: 256,
        kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs: [kSecAttrIsPermanent: true, kSecAttrApplicationTag: q[kSecAttrApplicationTag]!,
                              kSecAttrAccessControl: acl] as [CFString: Any]]
      guard let newKey = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
        _ = error?.takeRetainedValue(); throw Failure.unavailable
      }
      guard SecKeyIsAlgorithmSupported(newKey, .decrypt, self.algorithm) else {
        SecItemDelete(q as CFDictionary); throw Failure.unavailable
      }
      return "created"
    }
    AsyncFunction("remove") { (scope: String, id: String) -> Bool in
      Self.lock.lock(); defer { Self.lock.unlock() }
      let status = SecItemDelete(try self.query(scope, id) as CFDictionary)
      if status == errSecItemNotFound { return false }
      guard status == errSecSuccess else { throw Failure.unavailable }
      return true
    }
    AsyncFunction("seal") { (scope: String, id: String, bytes: Data) -> Data in
      guard bytes.count <= self.maxBytes, let key = try self.find(self.query(scope, id)),
            let pub = SecKeyCopyPublicKey(key), SecKeyIsAlgorithmSupported(pub, .encrypt, self.algorithm) else { throw Failure.unavailable }
      // Apple's hybrid authenticated encryption; the marker also permits a zero-byte app file.
      let plaintext = Data([1]) + bytes
      var error: Unmanaged<CFError>?
      guard let sealed = SecKeyCreateEncryptedData(pub, self.algorithm, plaintext as CFData, &error) else {
        _ = error?.takeRetainedValue(); throw Failure.unavailable
      }
      return sealed as Data
    }
    AsyncFunction("open") { (scope: String, id: String, bytes: Data) -> Data in
      guard !bytes.isEmpty, bytes.count <= self.maxBytes + 512, let key = try self.find(self.query(scope, id)) else { throw Failure.unavailable }
      var error: Unmanaged<CFError>?
      guard let plain = SecKeyCreateDecryptedData(key, self.algorithm, bytes as CFData, &error) else {
        _ = error?.takeRetainedValue(); throw Failure.unavailable
      }
      let content = plain as Data
      guard content.first == 1, content.count - 1 <= self.maxBytes else { throw Failure.invalid }
      return Data(content.dropFirst())
    }
  }
}
