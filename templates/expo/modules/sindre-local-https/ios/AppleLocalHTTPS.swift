import Foundation
import Network
import Security
import Darwin

/// 只枚举本机已分配的私网地址，不扫描网络，不假定 en0 是 Wi-Fi。
enum ReceiptLAN {
  static func isLoopback(_ name: String) -> Bool { name == "127.0.0.1" || name == "::1" }
  static func isPrivate(_ name: String) -> Bool {
    var v4 = in_addr(), v6 = in6_addr()
    if inet_pton(AF_INET, name, &v4) == 1 { return withUnsafeBytes(of: &v4) { b in
      b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)
    } }
    return inet_pton(AF_INET6, name, &v6) == 1 && withUnsafeBytes(of: &v6) { ($0[0] & 0xfe) == 0xfc }
  }

  static func addresses(_ path: NWPath) -> [String: NWInterface] {
    guard path.status == .satisfied, !path.usesInterfaceType(.other),
          !path.usesInterfaceType(.cellular) else { return [:] }
    var head: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&head) == 0, let first = head else { return [:] }
    defer { freeifaddrs(first) }
    let suitable = path.availableInterfaces.filter { ($0.type == .wifi || $0.type == .wiredEthernet) && path.usesInterfaceType($0.type) }
    var addresses: [String: NWInterface] = [:]
    for node in sequence(first: first, next: { $0.pointee.ifa_next }) {
      let entry = node.pointee
      guard let addr = entry.ifa_addr, entry.ifa_flags & UInt32(IFF_UP) != 0,
            addr.pointee.sa_family == UInt8(AF_INET) || addr.pointee.sa_family == UInt8(AF_INET6),
            let interface = suitable.first(where: { Int($0.index) == Int(if_nametoindex(entry.ifa_name)) }) else { continue }
      var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0 {
        let name = String(cString: buf)
        if isPrivate(name) { addresses[name] = interface }
      }
    }
    return addresses
  }

  static func preferred(_ path: NWPath) -> String? {
    let all = Array(addresses(path).keys), v4 = all.filter { !$0.contains(":") }
    return v4.count == 1 ? v4[0] : all.count == 1 ? all[0] : nil
  }

  /// 系统不给出活动路径时有界返回，不在后台唤起授权。
  static func pathOnce(on queue: DispatchQueue, then: @escaping (NWPath?) -> Void) {
    let monitor = NWPathMonitor()
    var finished = false
    func finish(_ path: NWPath?) {
      guard !finished else { return }; finished = true
      monitor.pathUpdateHandler = nil; monitor.cancel(); then(path)
    }
    monitor.pathUpdateHandler = { finish($0) }
    monitor.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 4) { finish(nil) }
  }
}

/// 每一条连接均由系统 TLS 验证指定对端、精确匹配叶证书。入站证书从握手中读取，绝不信任 HTTP 声明。
final class AppleLocalHTTPS {
  let queue: DispatchQueue
  let address: String
  let local: LocalDeviceIdentity
  let peer: SecCertificate
  private let cache: URL
  private let emit: ([String: Any]) -> Void
  private let ended: () -> Void
  private var listener: NWListener?
  private var monitor: NWPathMonitor?
  private var active: [String: ReceiptHTTPConnection] = [:]
  private var closed = false
  private var settle: ((Result<UInt16, Error>) -> Void)?

  init(queue: DispatchQueue, address: String, local: LocalDeviceIdentity, peer: SecCertificate, cache: URL,
       emit: @escaping ([String: Any]) -> Void, ended: @escaping () -> Void) {
    self.queue = queue; self.address = address; self.local = local; self.peer = peer
    self.cache = cache; self.emit = emit; self.ended = ended
  }

  func listen(port: UInt16, timeout: Int, complete: @escaping (Result<UInt16, Error>) -> Void) {
    settle = complete
    do {
      guard port == 0 || port >= 1024, 1000...1800000 ~= timeout,
            address.utf8.count <= 64, ReceiptLAN.isLoopback(address) || ReceiptLAN.isPrivate(address),
            local.der != (SecCertificateCopyData(peer) as Data) else { throw LocalReceiptError.invalid }
      if ReceiptLAN.isLoopback(address) { try begin(port, interface: nil) }
      else {
        let network = NWPathMonitor(); monitor = network
        network.pathUpdateHandler = { [weak self] path in
          guard let self, !closed else { return }
          guard let interface = ReceiptLAN.addresses(path)[address] else { close(); return }
          if listener == nil {
            do { try begin(port, interface: interface) } catch { close() }
          }
        }
        network.start(queue: queue)
      }
      queue.asyncAfter(deadline: .now() + .seconds(10)) { [weak self] in if self?.settle != nil { self?.close() } }
      queue.asyncAfter(deadline: .now() + .milliseconds(timeout)) { [weak self] in self?.close() }
    } catch { close() }
  }

  private func begin(_ port: UInt16, interface: NWInterface?) throws {
    guard !closed, let id = sec_identity_create(local.identity) else { throw LocalReceiptError.unavailable }
    let tls = NWProtocolTLS.Options(), options = tls.securityProtocolOptions, peerDER = SecCertificateCopyData(peer) as Data
    sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
    sec_protocol_options_set_local_identity(options, id)
    sec_protocol_options_set_peer_authentication_required(options, true)
    let selected = peer
    sec_protocol_options_set_verify_block(options, { _, value, finish in
      let trust = sec_trust_copy_ref(value).takeRetainedValue()
      guard SecTrustSetPolicies(trust, SecPolicyCreateSSL(false, nil)) == errSecSuccess,
            SecTrustSetAnchorCertificates(trust, [selected] as CFArray) == errSecSuccess,
            SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
            SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
            SecTrustEvaluateWithError(trust, nil),
            let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
            (SecCertificateCopyData(leaf) as Data) == peerDER else { finish(false); return }
      finish(true)
    }, queue)
    let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
    let chosenPort: NWEndpoint.Port = port == 0 ? .any : NWEndpoint.Port(rawValue: port)!
    parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(address), port: chosenPort)
    if let interface { parameters.requiredInterface = interface }
    parameters.includePeerToPeer = false
    let server = try NWListener(using: parameters, on: chosenPort)
    listener = server
    server.stateUpdateHandler = { [weak self, weak server] state in
      guard let self, !closed else { return }
      switch state {
      case .ready:
        guard let p = server?.port?.rawValue, p != 0 else { close(); return }
        let done = settle; settle = nil; done?(.success(p))
      case .failed(_), .cancelled: close()
      default: break
      }
    }
    server.newConnectionHandler = { [weak self] connection in
      guard let self, !closed, active.count < 8 else { connection.cancel(); return }
      let id = UUID().uuidString
      let c = ReceiptHTTPConnection(connection, queue: queue, id: id, peer: peerDER, directory: cache, emit: emit,
        done: { [weak self] in self?.active.removeValue(forKey: id) })
      active[id] = c; c.start()
    }
    server.start(queue: queue)
  }

  func authorize(_ id: String, length: Int) { active[id]?.authorize(length) }
  func reply(_ id: String, status: Int, json: String) { active[id]?.reply(status: status, body: json) }
  func close() {
    guard !closed else { return }; closed = true
    monitor?.cancel(); monitor = nil; listener?.cancel(); listener = nil
    let rest = Array(active.values); active.removeAll()
    for c in rest { c.close() }
    let completion = settle; settle = nil; completion?(.failure(LocalReceiptError.unavailable)); ended()
  }
}
