/** 仅在用户手势下打开一个系统文件选择器。不读取其他文件，不创建持久 URL。 */
export async function chooseBrowserFile(accept = ''): Promise<File> {
  const error = (name: string) => Object.assign(new Error(name), {name})
  if (typeof document === 'undefined' || !document.body) throw error('NotSupportedError')
  const input = document.createElement('input')
  input.type = 'file'
  if (!('oncancel' in input)) throw error('NotSupportedError')
  if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive === false) throw error('UnavailableError')
  input.accept = accept
  input.hidden = true
  return new Promise<File>((resolve, reject) => {
    const clear = () => { input.onchange = input.oncancel = null; input.remove() }
    input.oncancel = () => { clear(); reject(error('AbortError')) }
    input.onchange = () => {
      const file = input.files?.[0]
      clear()
      if (file) resolve(file); else reject(error('AbortError'))
    }
    try {
      document.body.append(input)
      if (typeof input.showPicker === 'function') input.showPicker()
      else input.click()
    } catch (e) { clear(); reject(e) }
  })
}
