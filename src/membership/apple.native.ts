import {requireOptionalNativeModule} from 'expo'
import {createApplePaymentPresenter as create} from './apple-store.ts'
import type {AppleStoreOptions,AppleStoreHost} from './apple-store.ts'
export type {AppleStoreOptions,AppleStoreHost,AppleEvidence,AppleTicket} from './apple-store.ts'
/** iOS 生成的原生宿主自动提供 StoreKit 2；Android 没有此模块时不启用此渠道。 */
export function createApplePaymentPresenter(options:AppleStoreOptions) {
  return create({...options,host:options.host===undefined?requireOptionalNativeModule<AppleStoreHost>('SindreAppleCheckout'):options.host})
}
