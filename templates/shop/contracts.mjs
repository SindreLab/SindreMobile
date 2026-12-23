import assert from 'node:assert/strict'
import test from 'node:test'

/** 应用工程与仓库执行相同的可编辑领域合同，不请求后端。 */
export function contracts(m) {
  test('搜索同时尊重类别、大小写、空白和无结果', () => {
    assert.equal(m.search('  RIDGE  ')[0].name,'山脊方格本')
    assert.equal(m.search('96 页','卡片').length,0)
    assert.equal(m.search('','笔记本').length,2)
  })
  test('数量更新不改旧状态，不产生重复商品，删除仅按选定编号', () => {
    const old = [{id:'ridge',qty:1},{id:'dune',qty:2}]
    const fresh = m.setQuantity(old,'ridge',3)
    assert.deepEqual(old,[{id:'ridge',qty:1},{id:'dune',qty:2}])
    assert.equal(fresh.length,2);assert.equal(m.count(fresh),5)
    assert.deepEqual(m.setQuantity(fresh,'dune',0),[{id:'ridge',qty:3}])
    for (const qty of [-1,0.1,10,NaN,Infinity]) assert.throws(()=>m.setQuantity(old,'ridge',qty))
    assert.throws(()=>m.setQuantity(old,'absent',1))
  })
  test('使用整数分且恢复时只保留编号数量，不读入金额/权益', () => {
    const q = m.unpack({version:1,lines:[{id:'dune',qty:3,cents:1,paid:true}],member:true})
    assert.deepEqual(m.pack(q),{version:1,lines:[{id:'dune',qty:3}]})
    assert.equal(m.total(q),7350);assert.equal(m.money(7350),'¥73.50')
    assert.deepEqual(m.unpack(undefined),[])
  })
  test('草稿版本、项目及重复行验证失败，不把损坏数据解释为空成功', () => {
    for (const bad of [null,{}, {version:2,lines:[]}, {version:1,lines:1},
      {version:1,lines:[{id:'bad',qty:1}]},{version:1,lines:[{id:'ridge',qty:0}]},
      {version:1,lines:[{id:'ridge',qty:1},{id:'ridge',qty:2}]}])
      assert.throws(()=>m.unpack(bad))
  })
  test('切换样例身份不是付款，不改变价格或授予真实权益', () => {
    assert.notDeepEqual(m.memberSamples.guest.benefits,m.memberSamples.member.benefits)
    assert.equal(m.total([{id:'ridge',qty:1}]),3800)
    assert.deepEqual(Object.keys(m.memberSamples).sort(),['guest','member'])
  })
}
