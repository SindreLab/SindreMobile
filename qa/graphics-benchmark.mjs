import assert from 'node:assert/strict'
import { statSync } from 'node:fs'

/** 只接受调用者指定的本地 STL。浏览器拦截本地示例资源，不拷贝到公开目录，不记录路径/顶点/截图。 */
export async function benchmarkSTL(browser, origin, file) {
  const runs=[], errors=[]
  for(let run=0;run<3;run++) {
    const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2})
    try {
      const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page)
      page.on('pageerror',e=>errors.push(e.name))
      await page.route('**/*',async route=>{
        const url=route.request().url()
        if(url===origin+'/part.stl')return route.fulfill({path:file,contentType:'application/octet-stream'})
        if(!url.startsWith(origin+'/'))return route.abort()
        return route.continue()
      })
      // 仅基准页插桩：计算发生实际绘制的帧，不把需求渲染的静止页面计成 60 FPS。
      await page.addInitScript(()=>{
        const state=window.__smPerf={start:null,at:[]}
        document.addEventListener('click',e=>{
          if(e.target.closest?.('button')?.textContent.includes('查看三维'))state.start=performance.now()
        },true)
        for(const name of ['drawArrays','drawElements']) {
          const original=WebGL2RenderingContext.prototype[name]
          WebGL2RenderingContext.prototype[name]=function(...args) {
            const result=original.apply(this,args)
            if(args[0]===this.TRIANGLES)state.at.push(performance.now())
            return result
          }
        }
      })
      await page.goto(origin);await page.getByRole('button',{name:'查看三维'}).waitFor()
      const before=await cdp.send('Runtime.getHeapUsage')
      await page.getByRole('button',{name:'查看三维'}).click()
      const status=page.getByRole('status').filter({hasText:'个三角面'})
      await status.waitFor({timeout:90000})
      const triangles=Number((await status.innerText()).match(/(\d+)\s*个三角面/)[1])
      const after=await cdp.send('Runtime.getHeapUsage')
      const measured=await page.evaluate(async()=>{
        const c=document.querySelector('.sm-model-stage canvas'),data=window.__smPerf
        if(!c||data.start===null||!data.at.length)throw Error('未捕获用户点击或首次绘制')
        const firstDrawMs=data.at[0]-data.start
        const frame=()=>new Promise(r=>requestAnimationFrame(r))
        await frame();await frame()
        data.at.length=0
        for(let i=0;i<91;i++){
          c.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));await frame()
        }
        await frame()
        const times=data.at.slice()
        if(times.length<80)throw Error('未记录到足够的实际旋转绘制')
        const gaps=times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b)
        const gl=c.getContext('webgl2'),ext=gl?.getExtension('WEBGL_debug_renderer_info')
        return {firstDrawMs,submittedFrames:times.length,
          activeFps:(times.length-1)*1000/(times.at(-1)-times[0]),
          p95FrameMs:gaps[Math.ceil(gaps.length*.95)-1],renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'未提供'}
      })
      runs.push({triangles,...measured,jsHeapBeforeBytes:before.usedSize,jsHeapLoadedBytes:after.usedSize,
        backingBeforeBytes:before.backingStorageSize??null,backingLoadedBytes:after.backingStorageSize??null})
      await cdp.detach()
    }finally{await ctx.close()}
  }
  assert.equal(errors.length,0,'基准页面出现错误')
  return {browser:browser.version(),sourceBytes:statSync(file).size,viewport:'390×844 DPR2',runs,
    method:'3 个新浏览器上下文；首绘为点击到首次提交三角形；FPS 为主动旋转的 WebGL 提交间隔。堆为加载前/后快照，不是峰值、进程总内存或显存。'}
}
