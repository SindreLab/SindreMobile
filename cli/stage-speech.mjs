import {createHash} from 'node:crypto'
import {closeSync,copyFileSync,cpSync,mkdirSync,openSync,readFileSync,readSync,statSync,writeFileSync} from 'node:fs'
import {basename,join} from 'node:path'

/** 宿主只有主动选装才加入原生语音；Android 自带许可模型，不在安装或推理时下载。 */
export function stageSpeech(root,host,env) {
  const source=env.SINDRE_SPEECH_MODELS, enabled=!!source||env.SINDRE_NATIVE_SPEECH==='1'
  if(!enabled)return false
  const dest=join(host,'modules','sindre-speech')
  const template=join(root,'templates','speech')
  if(!source){cpSync(template,dest,{recursive:true,errorOnExist:true,force:false});return true} // iOS 使用系统自带的离线识别/已安装语音，无需打包模型。
  const manifest=JSON.parse(readFileSync(join(source,'speech.json'),'utf8'))
  const destAssets=join(dest,'android','src','main','assets','sindre_speech')
  const entries={}, validated=[]
  for(const kind of ['recognize','synthesize']){
    const item=manifest[kind];if(!item)continue
    const {file,size,sha256,license}=item
    if(typeof file!=='string'||basename(file)!==file||!(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(file))||typeof license!=='string'||!license.trim()||!Number.isSafeInteger(size)||size<=0||size>2_000_000_000||typeof sha256!=='string'||!(/^[0-9a-f]{64}$/i.test(sha256)))throw Error('请核对 speech.json 模型文件名、字节数、摘要及许可。')
    const path=join(source,file),stat=statSync(path)
    if(!stat.isFile()||stat.size!==size)throw Error('离线语音模型大小不符。')
    const hash=createHash('sha256'),buffer=Buffer.alloc(1024*1024),fd=openSync(path,'r')
    try{let n;while((n=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,n))}finally{closeSync(fd)}
    if(hash.digest('hex')!==sha256.toLowerCase())throw Error('离线语音模型校验失败。')
    const ext=/\.([a-z0-9]{1,12})$/i.exec(file)?.[1]??'bin';const out=kind+'.'+ext; validated.push([path,out])
    entries[kind]={file:out,size,sha256:sha256.toLowerCase(),license}
  }
  if(!Object.keys(entries).length)throw Error('speech.json 中没有配置离线语音模型。')
  cpSync(template,dest,{recursive:true,errorOnExist:true,force:false});mkdirSync(destAssets,{recursive:true})
  for(const [path,out] of validated)copyFileSync(path,join(destAssets,out))
  writeFileSync(join(destAssets,'speech.json'),JSON.stringify(entries))
  return true
}
