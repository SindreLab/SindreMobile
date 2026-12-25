import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { taroCamera } from '../src/hardware/camera/taro.ts'
import { createWeChatScanPage } from '../src/hardware/camera/wechat-scan.ts'

const device = () => taroCamera('weapp', {
  canIUse: () => true,
  scanCode: () => { throw new Error('must not open repeated system scan windows') },
}).camera

test('公开连续扫码只使用前台宿主；按码制分发、去重与背压，等待消费完成才结算', async () => {
  const frames = [], accepted = [], cam = device()
  let resume
  const gate = new Promise(resolve => { resume = resolve })
  const page = createWeChatScanPage(f => frames.push(f), () => true)
  try {
    assert.equal((await cam.scanContinuous(() => {})).reason, 'unsupported')
    page.activate()
    assert.equal(frames.length, 0)
    const out = cam.scanContinuous(async code => { accepted.push(code); if (code === 'first') await gate })
    await tick()
    const f = frames.at(-1)
    assert.equal(f.kind, 'qr')
    for (const type of ['EAN_13','PDF_417','WX_CODE','not-a-code']) page.controller.decode(f,type,'ignored')
    page.controller.decode(f, 'QR_CODE', 'first')
    page.controller.decode(f, 'QR_CODE', 'busy')
    await tick()
    assert.deepEqual(accepted, ['first'])
    assert.equal((await cam.scanQRCode()).reason, 'unavailable')
    resume(); await tick()
    page.controller.decode(f,'QR_CODE','first')
    page.controller.decode(f,'QR_CODE','second')
    page.controller.finish(f)
    assert.deepEqual(await out, {ok:true, value:{count:2}})
    assert.deepEqual(accepted,['first','second']); assert.equal(frames.at(-1),null)
    const more = cam.scanContinuous(code => { accepted.push(code) }, {kind:'barcode'})
    await tick()
    const g=frames.at(-1)
    page.controller.decode(f,'QR_CODE','stale')
    page.controller.decode(g,'QR_CODE','wrong')
    page.controller.decode(g,'EAN_13','ean')
    await tick(); page.controller.finish(g)
    assert.deepEqual(await more,{ok:true,value:{count:1}}); assert.equal(accepted.at(-1),'ean')
  } finally { page.dispose() }
})

test('切页/销毁只退出所属会话，权限错误与取消分类准确，不同页面不互相解绑', async () => {
  const a=[], b=[], cam=device(), first=createWeChatScanPage(f=>a.push(f),()=>true), second=createWeChatScanPage(f=>b.push(f),()=>true)
  try {
    first.activate(); const hidden=cam.scanContinuous(()=>{}); await tick(); first.hide()
    assert.equal((await hidden).reason,'cancelled')
    first.activate(); second.activate()
    const denied=cam.scanContinuous(()=>{}); await tick()
    assert.equal(first.controller===second.controller,false); const frame=b.at(-1)
    first.dispose(); second.controller.failed(frame,'permission_denied')
    assert.equal((await denied).reason,'permission_denied')
    const end=new AbortController(), stopped=cam.scanContinuous(()=>{ assert.fail('sent after abort') }, {signal:end.signal})
    await tick(); const previous=b.at(-1); end.abort(); second.controller.decode(previous,'QR_CODE','late')
    assert.equal((await stopped).reason,'cancelled')
    const exceptional=cam.scanContinuous(()=>{throw Error('consumer failed')}); await tick()
    second.controller.decode(b.at(-1),'QR_CODE','one')
    assert.equal((await exceptional).reason,'execution_failed')
    second.hide(); assert.equal((await cam.scanContinuous(()=>{})).reason,'unsupported')
  } finally { first.dispose(); second.dispose() }
})

test('低版本组件真实返回不支持，不开相机，也不复用另一个隐藏页面', async () => {
  const page=createWeChatScanPage(()=>assert.fail('lower SDK must not mount camera'),()=>false)
  try { page.activate(); assert.equal((await device().scanContinuous(()=>{})).reason,'unsupported') } finally { page.dispose() }
})
