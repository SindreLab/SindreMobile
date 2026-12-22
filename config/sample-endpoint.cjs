// 该地址会进入产物，只能是不含凭据的公开 HTTPS 地址。
module.exports = function getSampleEndpoint(value) {
  let endpoint
  try {
    endpoint = new URL(value || 'https://api.github.com/repos/SindreYang/SindreMobile/commits?per_page=3')
  } catch {
    throw Error('SINDRE_FEED_URL 必须为公开 HTTPS 地址')
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password)
    throw Error('SINDRE_FEED_URL 必须为不含账号密码的公开 HTTPS 地址')
  return endpoint.href
}
