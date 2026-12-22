/** 上传或下载的单文件引用。微信临时路径和浏览器 Blob 均不会被本库持久化。 */
export type MobileFile = { name: string; size?: number } & (
  | { blob: Blob; path?: never }
  | { path: string; blob?: never }
)
