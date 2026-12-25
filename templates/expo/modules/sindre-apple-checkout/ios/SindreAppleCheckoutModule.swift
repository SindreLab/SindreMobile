import ExpoModulesCore
import Foundation
import StoreKit

private actor ProductShelf {
  private var items: [String: (product: Product, deadline: TimeInterval)] = [:]
  func put(_ product: Product) throws -> String {
    let now=ProcessInfo.processInfo.systemUptime
    items=items.filter { $0.value.deadline > now }
    guard items.count < 32 else { throw NSError(domain:"SindreStoreBusy",code:1) }
    let handle=UUID().uuidString
    items[handle]=(product,now+90)
    return handle
  }
  func take(_ handle: String) -> Product? {
    guard let entry=items.removeValue(forKey:handle), entry.deadline>ProcessInfo.processInfo.systemUptime else { return nil }
    return entry.product
  }
  func discard(_ handle: String) { items.removeValue(forKey:handle) }
}
public final class SindreAppleCheckoutModule: Module {
  private let shelf = ProductShelf()
  private enum Failure: Error { case invalid, unavailable, changed, notVerified }
  private var listener: Task<Void, Never>?
  private func proof(_ result: VerificationResult<StoreKit.Transaction>, token: UUID, product: String? = nil) -> [String: String]? {
    guard case let .verified(transaction) = result, transaction.appAccountToken == token,
          product == nil || transaction.productID == product else { return nil }
    return ["state": "verified", "transactionId": String(transaction.id),
            "productId": transaction.productID, "accountToken": token.uuidString,
            "signedTransaction": result.jwsRepresentation]
  }
  private func typeName(_ t: Product.ProductType) -> String? {
    switch t {
    case .consumable: return "consumable"
    case .nonConsumable: return "non-consumable"
    case .autoRenewable: return "auto-renewable"
    case .nonRenewable: return "non-renewable"
    default: return nil
    }
  }
  public func definition() -> ModuleDefinition {
    Name("SindreAppleCheckout")
    Events("onSindreStoreUpdates")
    OnStartObserving {
      guard self.listener == nil else { return }
      self.listener = Task { [weak self] in
        for await _ in StoreKit.Transaction.updates {
          guard !Task.isCancelled else { break }
          self?.sendEvent("onSindreStoreUpdates", [:])
        }
      }
    }
    OnStopObserving { self.listener?.cancel(); self.listener = nil }
    OnDestroy { self.listener?.cancel(); self.listener = nil }
    AsyncFunction("available") { () -> Bool in AppStore.canMakePayments }
    AsyncFunction("prepare") { (id: String, kind: String, amount: String, currency: String) async throws -> String in
      guard AppStore.canMakePayments, let price = Decimal(string: amount, locale: Locale(identifier: "en_US_POSIX")) else { throw Failure.invalid }
      let products = try await Product.products(for: [id])
      guard let item = products.first(where: { $0.id == id }), self.typeName(item.type) == kind,
            item.price == price, item.priceFormatStyle.currencyCode == currency else { throw Failure.changed }
      return try await self.shelf.put(item)
    }
    AsyncFunction("discard") { (handle: String) async in await self.shelf.discard(handle) }
    AsyncFunction("purchase") { (handle: String, rawToken: String) async throws -> [String: String] in
      guard let token = UUID(uuidString: rawToken), let item = await self.shelf.take(handle), AppStore.canMakePayments else { throw Failure.invalid }
      // StoreKit displays the actual system confirmation. Only the merchant can grant access.
      switch try await item.purchase(options: [.appAccountToken(token)]) {
      case .success(let result):
        guard let p = self.proof(result, token: token, product: item.id) else { throw Failure.notVerified }
        return p
      case .pending: return ["state":"pending"]
      case .userCancelled: return ["state":"cancelled"]
      @unknown default: throw Failure.unavailable
      }
    }
    AsyncFunction("unfinished") { (raw: String) async throws -> [String: Any] in
      guard let token = UUID(uuidString: raw) else { throw Failure.invalid }
      var batch: [[String: String]] = []
      for await result in StoreKit.Transaction.unfinished {
        guard let p = self.proof(result, token: token) else { continue }
        if batch.count >= 25 { return ["transactions":batch, "hasMore":true] }
        batch.append(p)
      }
      return ["transactions":batch, "hasMore":false]
    }
    AsyncFunction("finish") { (tx: String, sku: String, raw: String) async throws -> Bool in
      guard let token = UUID(uuidString: raw), let requested = UInt64(tx) else { throw Failure.invalid }
      for await result in StoreKit.Transaction.unfinished {
        if case let .verified(t) = result, t.id == requested && t.productID == sku && t.appAccountToken == token {
          await t.finish()
          return true
        }
      }
      return false
    }
  }
}
