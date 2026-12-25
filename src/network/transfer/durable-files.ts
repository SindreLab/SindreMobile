import type {MobileFile} from '../../storage/file/reference.ts'
import {ResumeIssue, type Header, type JobStore} from './durable.ts'

/** 所有路径均为 SDK 生成：清单和块只在应用私有目录，最后交付另一份文件。 */
export interface PrivateFiles {
  exists(name:string): boolean
  size(name:string): number
  readText(name:string): Promise<string>
  readBytes(name:string): Promise<Uint8Array>
  /** 完整写临时文件，再在同一目录重命名；异常退出时临时名永远不算已确认块。 */
  putNew(name:string,body:string|Uint8Array): Promise<void>
  clear(): Promise<void>
  output(): Promise<{
    append(bytes:Uint8Array):Promise<void>
    finish(name:string,total:number):Promise<MobileFile>
    abort():Promise<void>
  }>
}
export function fileStore(fs:PrivateFiles):JobStore {
  const part=(index:number)=>'part-'+index.toString(36)
  const head='header.json'
  return {
    async header(){return fs.exists(head) ? JSON.parse(await fs.readText(head)) as unknown : undefined},
    async init(h:Header){await fs.putNew(head,JSON.stringify(h))},
    async size(i){return fs.exists(part(i))?fs.size(part(i)):undefined},
    async read(i){return fs.readBytes(part(i))},
    async put(i,data){await fs.putNew(part(i),data)},
    async deliver(name,total,parts){
      const output=await fs.output()
      try {
        let size=0
        for await(const part of parts){await output.append(part); size+=part.byteLength}
        if(size!==total) throw new ResumeIssue('execution_failed')
        return await output.finish(name,total)
      } catch(e){await output.abort(); throw e}
    },
    clear:()=>fs.clear(),
  }
}
