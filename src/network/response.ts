/** HTTP 状态单独判定；Taro 的请求成功回调并不等于 HTTP 2xx。 */
export class HttpError extends Error {
  readonly status: number
  constructor(status: number) {
    super('请求失败（HTTP ' + status + '）')
    this.name = 'HttpError'
    this.status = status
  }
}
export function unwrap<T>(response: { statusCode: number; data: T }): T {
  if (!(response.statusCode >= 200 && response.statusCode < 300)) throw new HttpError(response.statusCode)
  return response.data
}

/** 跨端使用同一个可打印标识；本库不会自动生成新键或推断服务端是否支持去重。 */
export function validOperationKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key)
}
