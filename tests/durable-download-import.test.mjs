import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {test} from 'node:test'

// 无依赖原生消费者仍可导入原有公开入口，显式持久选项缺哈希时不得碰文件或网络。
test('ordinary native transfer imports without the opt-in durable hash dependency',()=>{
  const source=`
    import assert from 'node:assert/strict'
    import {registerHooks} from 'node:module'
    let hashImports=0,requests=0,files=0
    registerHooks({resolve(name,context,next){
      if(name.startsWith('@noble/hashes/')){hashImports++;throw Error('simulate absent optional durable dependency')}
      if(name.startsWith('@tarojs/'))throw Error('native must not load Taro')
      return next(name,context)
    }})
    const {download,TransferError}=await import('sindremobile/network/transfer')
    assert.equal(hashImports,0)
    const url='https://fixture.invalid/asset.bin'
    await assert.rejects(download(url),error=>error instanceof TransferError&&error.reason==='unsupported')
    assert.equal((await download.resumable(url).resume()).reason,'unsupported')
    assert.equal((await download.resumable(url,{resumeKey:'fixture'}).resume()).reason,'unsupported')
    assert.equal(hashImports,0)
    class File {static pickFileAsync(){};constructor(){files++;throw Error('must not open files')}}
    class Directory{constructor(){files++;throw Error('must not create journal')}}
    globalThis.require=id=>{
      if(id==='expo/package.json')return{version:'58.1.4'}
      if(id==='expo/fetch')return{fetch:()=>{requests++;throw Error('must not send')}}
      if(id==='expo-file-system/package.json')return{version:'58.0.18'}
      if(id==='expo-file-system')return{File,Directory,Paths:{cache:'synthetic',document:'synthetic'}}
      throw Error('unknown fixture')
    }
    const task=download.resumable(url,{resumeKey:'fixture'})
    assert.deepEqual([hashImports,requests,files],[0,0,0])
    assert.equal((await task.resume()).reason,'unsupported')
    assert.deepEqual([hashImports,requests,files],[1,0,0])
    assert.equal((await task.discard()).reason,'unsupported')
    assert.deepEqual([requests,files],[0,0])
    console.log('DURABLE_OPTIONAL_IMPORT_PASS')
  `
  const out=execFileSync('node',['--conditions=react-native','--input-type=module','-e',source],{
    encoding:'utf8',cwd:new URL('..',import.meta.url)
  })
  assert.match(out,/DURABLE_OPTIONAL_IMPORT_PASS/)
})
