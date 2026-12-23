// 只供应明确列出的 SDK、模型和源码，响应在本机回环。不会访问摄像头或用户文件。
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sdk = dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision')))
if (!process.env.SINDRE_AI_TEST_MODEL) throw Error('请提供 SINDRE_AI_TEST_MODEL，见 docs/AI_CLASSIFIER.md。')
const model = await readFile(process.env.SINDRE_AI_TEST_MODEL)
assert.equal(model.length, 5434517)
assert.equal(createHash('sha256').update(model).digest('hex'), 'bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16')
const { exports: entries } = JSON.parse(await readFile(join(root,'package.json'),'utf8'))
const map = { imports: {
  'sindremobile/ai': entries['./ai'],
  'sindremobile/ai/mediapipe-web': entries['./ai/mediapipe-web'],
  '@mediapipe/tasks-vision': '/official/vision_bundle.mjs',
} }
const hits = []
const allowedSource = new Set(['/src/ai/mediapipe-web.ts','/src/ai/index.ts','/src/platform/capability.ts'])
const server = createServer(async (req,res) => {
  try {
    const requestURL = new URL(req.url,'http://localhost')
    const path = requestURL.pathname
    hits.push(path)
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return }
    if (path === '/') {
      const policy = requestURL.searchParams.has('no-policy') ? '' :
        '<meta http-equiv="Content-Security-Policy" content="connect-src &#39;self&#39;">'
      res.writeHead(200,{'content-type':'text/html'}); res.end('<!doctype html><meta charset="utf-8">'+policy+'<script type="importmap">'+JSON.stringify(map)+'</script>'); return
    }
    if (path === '/models/efficientnet_lite0_int8.tflite') {
      res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store'}); res.end(model); return
    }
    if (allowedSource.has(path)) {
      const src = await readFile(join(root,path),'utf8')
      res.writeHead(200,{'content-type':'text/javascript'}); res.end(stripTypeScriptTypes(src)); return
    }
    if (path === '/official/vision_bundle.mjs' || /^\/mediapipe\/wasm\/vision_wasm(?:_module)?_internal\.(wasm|js)$/.test(path)) {
      const file = path === '/official/vision_bundle.mjs' ? join(sdk,'vision_bundle.mjs') : join(sdk,'wasm',path.split('/').pop())
      const binary = await readFile(file)
      res.writeHead(200,{'content-type':file.endsWith('.wasm')?'application/wasm':'text/javascript'}); res.end(binary); return
    }
    res.writeHead(404); res.end()
  } catch { if (!res.headersSent) res.writeHead(500); res.end() }
})
await new Promise((ok,fail) => { server.once('error',fail); server.listen(0,'127.0.0.1',ok) })
const origin = 'http://127.0.0.1:'+server.address().port
let browser
try {
  browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    headless:true, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const ctx = await browser.newContext({serviceWorkers:'block'})
  const offOrigin = [], errors = []
  await ctx.route('**/*', route => {
    const url = route.request().url()
    if (new URL(url).origin !== origin) { offOrigin.push(new URL(url).origin); return route.abort() }
    return route.continue()
  })
  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    window.captureCalls = 0
    window.deniedSDKMetrics = 0
    document.addEventListener('securitypolicyviolation', event => {
      if (event.effectiveDirective === 'connect-src' && event.blockedURI.startsWith('https://odml.pa.googleapis.com/'))
        window.deniedSDKMetrics++
    })
    if (navigator.mediaDevices) Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value() {
      window.captureCalls++; throw Error('测试不允许访问相机。')
    }})
  })
  await page.goto(origin+'/?no-policy')
  const gate = await page.evaluate(async () => {
    const {createMediaPipeAI} = await import('sindremobile/ai/mediapipe-web')
    let loads=0
    const ans=await createMediaPipeAI(async () => { loads++; throw Error('Must not load') }).models.preload()
    return {ans,loads}
  })
  assert.equal(gate.ans.reason,'unavailable'); assert.equal(gate.loads,0)
  assert.equal(hits.filter(p=>p.endsWith('.tflite')).length,0)
  await page.goto(origin)
  const metrics = await page.evaluate(async () => {
    const {createMediaPipeAI} = await import('sindremobile/ai/mediapipe-web')
    let loads = 0
    const api = createMediaPipeAI(async () => { loads++; return import('@mediapipe/tasks-vision') })
    const must = r => { if (!r.ok) throw Error(r.reason+': '+r.message); return r.value }
    const start = performance.now()
    const warm = await Promise.all([api.models.preload(),api.models.preload()])
    warm.forEach(must)
    const warmMs = performance.now() - start
    const make = pattern => {
      const canvas = document.createElement('canvas'); canvas.width=224; canvas.height=224
      const c=canvas.getContext('2d')
      c.fillStyle=pattern?'#fefefe':'#095096'; c.fillRect(0,0,224,224)
      if (pattern) for(let j=0;j<14;j++) for(let i=0;i<14;i++) if((i+j)%2===0) {
        c.fillStyle='#12221a'; c.fillRect(i*16,j*16,16,16)
      }
      return canvas
    }
    const inputs=[make(false),make(true)]
    const t=performance.now()
    const a=must(await api.vision.classify(inputs[0]))
    const b=must(await api.vision.classify(inputs[1]))
    const a2=must(await api.vision.classify(inputs[0]))
    const inferMs=performance.now()-t
    const models=api.models.getAll(), countBeforeClear=loads
    must(await api.models.clearCache())
    const idle=api.models.getAll()[0].state
    const beforeRefetch=performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.endsWith('.tflite')).length
    // 独立调用同版官方实现，用同一张合成图比对每个分类头，不以预测到某个特定物品作为准确率依据。
    const sdk=await import('@mediapipe/tasks-vision')
    const files=await sdk.FilesetResolver.forVisionTasks('/mediapipe/wasm')
    const thenModel=await fetch('/models/efficientnet_lite0_int8.tflite').then(r=>r.arrayBuffer())
    const ref=await sdk.ImageClassifier.createFromOptions(files,{baseOptions:{modelAssetBuffer:new Uint8Array(thenModel),delegate:'CPU'},runningMode:'IMAGE',maxResults:3})
    let ra,rb
    try { ra=ref.classify(inputs[0]).classifications; rb=ref.classify(inputs[1]).classifications } finally { ref.close() }
    return { a,b,a2,ra,rb,models,idle,loads:countBeforeClear,beforeRefetch, warmMs, inferMs, captureCalls:window.captureCalls }
  })
  const {a,b,a2,ra,rb} = metrics
  assert.ok(a.length>0 && a[0].categories.length===3)
  for (const heads of [a,b]) for (const h of heads) {
    assert.ok(h.categories.every(c=>Number.isFinite(c.score)&&c.score>=0&&c.score<=1 && typeof c.categoryName==='string'))
    assert.ok(h.categories.every((c,i,v)=>!i || v[i-1].score>=c.score))
  }
  assert.deepEqual(a,a2); assert.deepEqual(a,ra); assert.deepEqual(b,rb); assert.notDeepEqual(a,b)
  assert.equal(metrics.loads,1); assert.equal(metrics.beforeRefetch,1)
  assert.equal(metrics.models[0].state,'ready'); assert.equal(metrics.idle,'idle')
  assert.equal(metrics.captureCalls,0); assert.deepEqual(offOrigin,[]); assert.deepEqual(errors,[])
  assert.equal(hits.filter(p=>p.endsWith('.tflite')).length,2) // 一次 SDK 预热、一次独立官方对照
  console.log(JSON.stringify({test:'verified-local-mediapipe-classifier',browser:browser.version(),sdk:'1.5.0',
    model:'efficientnet-lite0-int8-v1', input:'two synthetic 224x224 canvas patterns', classesPerImage:a[0].categories.length,
    sameAsOfficial:true, repeatStable:true, differentInputsDiffer:true, userModelReads:1, sdkLoads:metrics.loads,
    cameraPrompts:metrics.captureCalls, offOriginRequests:offOrigin.length,
    blockedSDKDiagnostics:await page.evaluate(()=>window.deniedSDKMetrics), missingPolicyBlocksBeforeIO:true,
    warmMs:Math.round(metrics.warmMs),threeInferencesMs:Math.round(metrics.inferMs), physicalDevice:false}))
} finally { if (browser) await browser.close(); await new Promise(ok=>server.close(ok)) }
