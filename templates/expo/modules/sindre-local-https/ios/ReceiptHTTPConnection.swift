import Foundation
import CFNetwork
import CryptoKit
import Network
import Security

/// 一条 TLS 连接仅服务一个标准请求；正文按 64 KiB 背压落盘，JS 桥只看元数据。
final class ReceiptHTTPConnection {
  private let net: NWConnection
  private let queue: DispatchQueue
  private let id: String
  private let expectedPeer: Data
  private let dir: URL
  private let emit: ([String: Any]) -> Void
  private let done: () -> Void
  private var state = Phase.header
  private enum Phase { case header, meta, decision, permission, receiving, stored, replying, closed }
  private var head = Data(), rest = Data(), length = 0, written = 0, lastProgress = 0
  private var method = "", target = "", peer = ""
  private var file: URL?, handle: FileHandle?, hash = SHA256(), committed = false
  private var deadline: DispatchWorkItem?
  init(_ connection: NWConnection, queue: DispatchQueue, id: String, peer: Data, directory: URL,
       emit: @escaping ([String: Any]) -> Void, done: @escaping () -> Void) {
    net = connection; self.queue = queue; self.id = id; expectedPeer = peer; dir = directory
    self.emit = emit; self.done = done
  }

  func start() {
    limit(12)
    net.stateUpdateHandler = { [weak self] value in
      guard let self, state != .closed else { return }
      switch value {
      case .ready:
        guard let metadata = net.metadata(definition: NWProtocolTLS.definition) as? NWProtocolTLS.Metadata else { close(); return }
        var seen: Data?
        _ = sec_protocol_metadata_access_peer_certificate_chain(metadata.securityProtocolMetadata) { item in
          if seen == nil { seen = SecCertificateCopyData(sec_certificate_copy_ref(item).takeRetainedValue()) as Data }
        }
        guard let actual = seen, actual == expectedPeer else { close(); return }
        peer = LocalDeviceIdentity.digest(actual); receiveHead()
      case .failed(_), .cancelled: close()
      default: break
      }
    }
    net.start(queue: queue)
  }
  private func limit(_ seconds: Int) {
    deadline?.cancel()
    let timer = DispatchWorkItem { [weak self] in self?.close() }; deadline = timer
    queue.asyncAfter(deadline: .now() + .seconds(seconds), execute: timer)
  }
  private func receiveHead() {
    net.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, ended, err in
      guard let self, state == .header else { return }
      guard err == nil, let data, !data.isEmpty else { close(); return }
      head.append(data)
      if let cut = head.range(of: Data([13,10,13,10])) {
        guard cut.upperBound <= 16384 else { reply(status:431); return }
        rest = Data(head[cut.upperBound...]); let only = Data(head[..<cut.upperBound]); head.removeAll()
        do { try parse(only) } catch { reply(status:400) }
      } else if ended || head.count >= 16384 { reply(status:400) } else { receiveHead() }
    }
  }

  private func parse(_ header: Data) throws {
    let parser = CFHTTPMessageCreateEmpty(nil, true).takeRetainedValue()
    let accepted = header.withUnsafeBytes { raw -> Bool in
      guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return false }
      return CFHTTPMessageAppendBytes(parser, base, raw.count)
    }
    guard accepted, CFHTTPMessageIsHeaderComplete(parser),
          let text = String(data:header,encoding:.ascii) else { throw LocalReceiptError.invalid }
    let lines = text.components(separatedBy:"\r\n")
    let first = (lines.first ?? "").split(separator:" ",omittingEmptySubsequences:false)
    guard first.count == 3, (first[0]=="GET" || first[0]=="POST"),
          (first[2]=="HTTP/1.1" || first[2]=="HTTP/1.0"),
          first[1].hasPrefix("/api/localsend/v2/"), first[1].utf8.count <= 4096,
          !first[1].contains("#"), !first[1].contains("\\") else { throw LocalReceiptError.invalid }
    var lengths: [String] = []
    for line in lines.dropFirst() where !line.isEmpty {
      guard line.first != " ", line.first != "\t", let colon = line.firstIndex(of:":") else { throw LocalReceiptError.invalid }
      let name = String(line[..<colon]).lowercased()
      guard !name.isEmpty, name == name.trimmingCharacters(in:.whitespaces), name != "transfer-encoding", name != "expect" else { throw LocalReceiptError.invalid }
      if name == "content-length" { lengths.append(String(line[line.index(after:colon)...]).trimmingCharacters(in:.whitespaces)) }
    }
    let raw = lengths.first ?? "0"
    guard lengths.count <= 1, !raw.isEmpty, raw.count <= 10, raw.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }),
          let size = Int(raw), size <= 1_073_741_824, rest.count <= size else { throw LocalReceiptError.invalid }
    length = size; method = String(first[0]); target = String(first[1])
    let upload = target.split(separator:"?",maxSplits:1)[0] == "/api/localsend/v2/upload"
    if upload {
      guard method == "POST", lengths.count == 1, length > 0 else { throw LocalReceiptError.invalid }
      state = .permission; limit(60); notify(nil)
    } else {
      guard length <= 16384, method != "GET" || length == 0 else { throw LocalReceiptError.invalid }
      state = .meta; receiveMeta()
    }
  }

  private func receiveMeta() {
    if rest.count == length {
      guard length == 0 || String(data:rest,encoding:.utf8) != nil else { reply(status:400); return }
      state = .decision; limit(65); notify(length == 0 ? nil : String(data:rest,encoding:.utf8)); rest.removeAll(); return
    }
    net.receive(minimumIncompleteLength:1,maximumLength:length-rest.count) { [weak self] data,_,_,err in
      guard let self, state == .meta else { return }
      guard err == nil, let data,!data.isEmpty else { close(); return }
      rest.append(data); receiveMeta()
    }
  }
  private func notify(_ body: String?) {
    var values: [String:Any] = ["kind":"request","id":id,"method":method,"path":target,"peer":peer]
    if let body { values["json"] = body }; emit(values)
  }

  func authorize(_ count: Int) {
    guard state == .permission else { return }; guard count == length else { reply(status:400); return }
    do {
      try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
      let new = dir.appendingPathComponent(UUID().uuidString,isDirectory:false)
      var attrs: [FileAttributeKey:Any] = [.posixPermissions:0o600]
      #if os(iOS)
      attrs[.protectionKey] = FileProtectionType.complete
      #endif
      guard FileManager.default.createFile(atPath:new.path,contents:nil,attributes:attrs) else { throw LocalReceiptError.unavailable }
      file = new; handle = try FileHandle(forWritingTo:new); state = .receiving
      let buffered = rest; rest.removeAll(); try consume(buffered)
    } catch { reply(status:500) }
  }

  private func consume(_ data: Data) throws {
    guard let h = handle, written + data.count <= length else { throw LocalReceiptError.invalid }
    if !data.isEmpty { try h.write(contentsOf:data); hash.update(data:data); written += data.count }
    if written == length {
      try h.close(); handle = nil; state = .stored; limit(25)
      guard let file else { throw LocalReceiptError.invalid }
      let sha = hash.finalize().map { String(format:"%02x",$0) }.joined()
      emit(["kind":"stored","id":id,"size":written,"digest":sha,"uri":file.absoluteString]); return
    }
    if written - lastProgress >= 524288 { lastProgress = written; emit(["kind":"progress","id":id,"size":written]) }
    limit(20); net.receive(minimumIncompleteLength:1, maximumLength:min(65536,length-written)) { [weak self] chunk,_,_,err in
      guard let self, state == .receiving else { return }
      guard err == nil, let chunk, !chunk.isEmpty else { close(); return }
      do { try consume(chunk) } catch { reply(status:500) }
    }
  }

  func reply(status: Int, body: String = "") {
    guard state != .closed, state != .replying, (200...599).contains(status), body.utf8.count <= 16384 else { return }
    committed = state == .stored && (200...299).contains(status)
    state = .replying; limit(5)
    let phrases = [200:"OK", 204:"No Content", 400:"Bad Request", 403:"Forbidden", 404:"Not Found", 409:"Conflict", 422:"Unprocessable Content", 431:"Request Header Fields Too Large", 500:"Internal Server Error", 503:"Service Unavailable"]
    let data = status == 204 ? Data() : Data(body.utf8)
    var packed = Data("HTTP/1.1 \(status) \(phrases[status] ?? "Status")\r\nConnection: close\r\nContent-Type: application/json\r\n".utf8)
    if status != 204 { packed.append(Data("Content-Length: \(data.count)\r\n".utf8)) }
    packed.append(Data("\r\n".utf8)); packed.append(data)
    net.send(content:packed,completion:.contentProcessed { [weak self] _ in self?.close() })
  }

  func close() {
    guard state != .closed else { return }; state = .closed; deadline?.cancel()
    try? handle?.close(); handle = nil
    if !committed, let file { try? FileManager.default.removeItem(at:file) }
    net.stateUpdateHandler = nil; net.cancel(); emit(["kind":"ended","id":id]); done()
  }
}
