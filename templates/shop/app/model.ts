/** 可编辑的模板领域数据。金额用分；不存支付标记、登录令牌或可用于鉴权的权益。 */
export type Product = { id: string; name: string; group: string; desc: string; spec: string; cents: number }
export const products: readonly Product[] = [
  { id: 'ridge', name: '山脊方格本', group: '笔记本', desc: '灰杉色布纹封面，摊开是一整幅浅灰方格。适合随手写下坐标、天气和路线。', spec: 'A5 · 96 页 · 再生纸', cents: 3800 },
  { id: 'dune', name: '沙丘索引卡', group: '卡片', desc: '赤陶色索引卡按主题分组。把一张计划拆成几行，夹进下一页。', spec: 'A7 · 30 张 · 棉纸', cents: 2450 },
  { id: 'tide', name: '潮线口袋本', group: '笔记本', desc: '雾蓝色骑马钉小册，空白纸页留给途中的速写。', spec: 'A6 · 48 页 · 无线格', cents: 1600 },
]
export type Line = { id: string; qty: number }
export const MAX_QTY = 9
export const draftKey = 'example.fieldpress.draft.v1'
export const findItem = (id: string) => products.find(item => item.id === id)
export const money = (cents: number) => '¥' + (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100))
export const count = (lines: readonly Line[]) => lines.reduce((sum, line) => sum + line.qty, 0)
export const total = (lines: readonly Line[]) => lines.reduce((sum, line) => sum + (findItem(line.id)?.cents ?? 0) * line.qty, 0)
export function search(query: string, group = '全部') {
  const key = query.trim().toLowerCase()
  return products.filter(p => (group === '全部' || group === p.group) &&
    [p.name, p.spec, p.id].some(value => value.toLowerCase().includes(key)))
}
/** 增减数量时复制清单；零表示移除，不接受未知货品或越界数量。 */
export function setQuantity(lines: readonly Line[], id: string, qty: number): Line[] {
  if (!findItem(id) || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY) throw new Error('数量需为 0–9 件。')
  if (qty === 0) return lines.filter(line => line.id !== id)
  return lines.some(line => line.id === id)
    ? lines.map(line => line.id === id ? { id, qty } : line)
    : [...lines, { id, qty }]
}
export function pack(lines: readonly Line[]) {
  return { version: 1, lines: lines.map(({ id, qty }) => ({ id, qty })) }
}
/** 版本不对或损坏时失败，不把空清单覆盖回去，也不采信客户端金额或权益。 */
export function unpack(raw: unknown): Line[] {
  if (raw === undefined) return []
  const bad = () => { throw new Error('旧草稿格式不符，未覆盖。') }
  if (!raw || typeof raw !== 'object' || !('version' in raw) || raw.version !== 1 ||
      !('lines' in raw) || !Array.isArray(raw.lines) || raw.lines.length > products.length) return bad()
  const seen = new Set<string>()
  return raw.lines.map(row => {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !findItem(row.id) ||
        seen.has(row.id) || !Number.isInteger(row.qty) || row.qty < 1 || row.qty > MAX_QTY) return bad()
    seen.add(row.id)
    return { id: row.id, qty: row.qty }
  })
}

/** 只读演示档案，切换预览不会注册、订阅或发放权益。生产端读取已认证服务返回的状态。 */
export const memberSamples = {
  guest: { name: '访客', code: 'GUEST', title: '尚无会员权益', note: '这里展示未登录状态。无需账号也能选物、保存本地清单。', benefits: ['浏览本期选物', '保存本机草稿'] },
  member: { name: '纸友', code: 'SAMPLE · 0048', title: '纸友会员 · 示例', note: '固定的合成档案，仅用于界面预览；不会开启或延长真实权益。', benefits: ['浏览本期选物', '保存本机草稿', '预览会员纸样目录'] },
} as const
