import {CheckoutNotPresented,beforePresentation} from './checkout-guard.ts'
import type { PaymentPresenter } from './index'
export type WechatPaymentTicket = Readonly<{
  reference: string
  timeStamp: string
  nonceStr: string
  package: string
  signType: 'RSA'
  paySign: string
}>
export interface WechatPaymentHost {
  requestPayment(input: {
    timeStamp: string
    nonceStr: string
    package: string
    signType: 'RSA'
    paySign: string
    success: () => void
    fail: () => void
  }): void
}
/** 用户已看过报价并确认后，才交给微信小程序官方收银台；服务端已签参数不记录、不代签。 */
export function createWechatPaymentPresenter(options: {
  getTicket: (reference: string, signal?: AbortSignal) => Promise<WechatPaymentTicket>
  host?: WechatPaymentHost
  responseTimeoutMs?: number
}): PaymentPresenter {
  const timeout = options.responseTimeoutMs ?? 120_000
  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 600_000)
    throw Error('收银回调超时配置无效。')
  return {
    channel: 'wechat-pay',
    isAvailable() {
      const h = options.host ?? (globalThis as typeof globalThis & { wx?: WechatPaymentHost }).wx
      return typeof h?.requestPayment === 'function'
    },
    async present(reference, signal) {
      const h = options.host ?? (globalThis as typeof globalThis & { wx?: WechatPaymentHost }).wx
      if (!h || typeof h.requestPayment !== 'function')
        throw new CheckoutNotPresented('仅在已接入商户的微信小程序中提供该渠道。')
      if (signal?.aborted) throw new CheckoutNotPresented('操作已取消。')
      const p = await beforePresentation(()=>options.getTicket(reference, signal))
      if (signal?.aborted) throw new CheckoutNotPresented('操作已取消。')
      if (
        !p ||
        p.reference !== reference ||
        p.signType !== 'RSA' ||
        !/^\d{10}$/.test(p.timeStamp) ||
        !/^[^\s\u0000-\u001f]{1,32}$/.test(p.nonceStr) ||
        !/^prepay_id=[A-Za-z0-9_\-=]{1,115}$/.test(p.package) ||
        !/^[A-Za-z0-9+/=]{1,512}$/.test(p.paySign)
      )
        throw new CheckoutNotPresented('收银参数无效，不会弹出支付。')
      await new Promise<void>((resolve, reject) => {
        let done = false
        const cleanup = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', fail)
        }
        const success = () => {
          if (!done) {
            done = true
            cleanup()
            resolve()
          }
        }
        const fail = () => {
          if (!done) {
            done = true
            cleanup()
            reject(Error('微信收银台未确认；请查询服务端订单。'))
          }
        }
        const timer = setTimeout(fail, timeout)
        signal?.addEventListener('abort', fail, { once: true })
        if (signal?.aborted) {
          done=true;cleanup();reject(new CheckoutNotPresented('操作已取消。'));return
        }
        try {
          h.requestPayment({
            timeStamp: p.timeStamp,
            nonceStr: p.nonceStr,
            package: p.package,
            signType: p.signType,
            paySign: p.paySign,
            success,
            fail,
          })
        } catch {
          fail()
        }
      })
      // 此处只表示微信界面回调。最终 paid/refunded 必须由业务服务端校验并返回。
    },
  }
}
