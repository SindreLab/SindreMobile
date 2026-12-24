import CryptoKit
import Foundation
import Security
import X509

enum LocalReceiptError: Error { case unavailable, invalid, cancelled }

/// 每个安装独立生成本机凭证；只公开证书。密钥通过 Keychain/Secure Enclave 签名，不导出私钥。
struct LocalDeviceIdentity {
  let certificate: SecCertificate
  let identity: SecIdentity
  static let tag = Data("dev.sindremobile.local-transfer.v1".utf8)
  private static let store = "dev.sindremobile.local-transfer.public.v1"
  private static let lock = NSLock()

  static func digest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  var der: Data { SecCertificateCopyData(certificate) as Data }
  var fingerprint: String { Self.digest(der) }
  var publicInfo: [String: String] {
    ["certificate": "-----BEGIN CERTIFICATE-----\n" + der.base64EncodedString(options: [.lineLength64Characters, .endLineWithLineFeed]) + "\n-----END CERTIFICATE-----",
     "fingerprint": fingerprint]
  }

  static func peer(_ pem: String, fingerprint: String) throws -> SecCertificate {
    let lines = pem.split(whereSeparator: \.isNewline)
    guard pem.utf8.count <= 16384, lines.count >= 3,
          lines.first == "-----BEGIN CERTIFICATE-----", lines.last == "-----END CERTIFICATE-----",
          let der = Data(base64Encoded: lines.dropFirst().dropLast().joined()),
          digest(der) == fingerprint.lowercased(), let result = SecCertificateCreateWithData(nil, der as CFData)
    else { throw LocalReceiptError.invalid }
    let cert = try Certificate(result)
    guard cert.notValidBefore <= Date(), cert.notValidAfter > Date() else { throw LocalReceiptError.invalid }
    return result
  }

  static func load() throws -> Self {
    lock.lock()
    defer { lock.unlock() }
    let keyQuery: [CFString: Any] = [kSecClass: kSecClassKey, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
                                     kSecAttrKeyClass: kSecAttrKeyClassPrivate, kSecAttrApplicationTag: tag]
    let certQuery: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: store, kSecAttrAccount: "identity"]
    var out: CFTypeRef?
    let code = SecItemCopyMatching(keyQuery.merging([kSecReturnRef: true]) { _, v in v } as CFDictionary, &out)
    let privateKey: SecKey
    if code == errSecSuccess, let value = out, CFGetTypeID(value) == SecKeyGetTypeID() {
      privateKey = value as! SecKey
    } else if code == errSecItemNotFound {
      var keyAttrs: [CFString: Any] = [kSecAttrApplicationTag: tag, kSecAttrIsPermanent: true]
      var attrs: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits: 256]
      if SecureEnclave.isAvailable {
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, nil) else { throw LocalReceiptError.unavailable }
        attrs[kSecAttrTokenID] = kSecAttrTokenIDSecureEnclave
        keyAttrs[kSecAttrAccessControl] = access
      } else { keyAttrs[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly }
      attrs[kSecPrivateKeyAttrs] = keyAttrs
      guard let generated = SecKeyCreateRandomKey(attrs as CFDictionary, nil) else { throw LocalReceiptError.unavailable }
      privateKey = generated
    } else { throw LocalReceiptError.unavailable }

    var stored: CFTypeRef?
    let found = SecItemCopyMatching(certQuery.merging([kSecReturnData:true]) { _,v in v } as CFDictionary, &stored)
    let cert: SecCertificate
    if found == errSecSuccess, let bytes = stored as? Data, let saved = SecCertificateCreateWithData(nil, bytes as CFData) {
      cert = saved
    } else if found == errSecItemNotFound {
      let key = try Certificate.PrivateKey(privateKey)
      let name = try DistinguishedName { CommonName("SindreMobile local device") }
      let now = Date()
      let x509 = try Certificate(version: .v3, serialNumber: .init(), publicKey: key.publicKey,
        notValidBefore: now.addingTimeInterval(-300), notValidAfter: now.addingTimeInterval(365 * 86400),
        issuer: name, subject: name, signatureAlgorithm: .ecdsaWithSHA256,
        extensions: try Certificate.Extensions { Critical(KeyUsage(digitalSignature: true)); try ExtendedKeyUsage([.clientAuth, .serverAuth]) },
        issuerPrivateKey: key)
      cert = try SecCertificate.makeWithCertificate(x509)
      let save = certQuery.merging([kSecValueData: SecCertificateCopyData(cert), kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { _,v in v }
      guard SecItemAdd(save as CFDictionary, nil) == errSecSuccess else { throw LocalReceiptError.unavailable }
    } else { throw LocalReceiptError.unavailable }
    // 证书过期后不能在对方没有重新核对时悄悄更换身份。
    let x509 = try Certificate(cert)
    guard x509.notValidBefore <= Date(), x509.notValidAfter > Date(),
          let id = SecIdentityCreate(nil, cert, privateKey) else { throw LocalReceiptError.unavailable }
    return Self(certificate: cert, identity: id)
  }
}
