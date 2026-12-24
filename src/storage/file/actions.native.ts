import {createFileActions,FileOperationError} from './operations.ts'
import {grantedFile} from './expo-files.ts'
export const fileActions=createFileActions(()=> 'RN',async(file,limit,signal)=>{
  const approved=grantedFile(file)
  if(!approved||!Number.isSafeInteger(limit)||limit<0||approved.size!==undefined&&approved.size>limit)throw new FileOperationError(!approved?'permission_denied':'unavailable')
  const handle=approved.file.open('r')
  const parts:Uint8Array[]=[];let size=0
  try{for(;;){if(signal?.aborted)throw new FileOperationError('cancelled')
    const chunk=await handle.readBytes(Math.min(65536,limit-size+1))
    if(!chunk.length)break
    size+=chunk.length;if(size>limit)break;parts.push(chunk)}
  }finally{handle.close()}
  if(signal?.aborted)throw new FileOperationError('cancelled')
  if(size>limit)throw new FileOperationError('unavailable')
  const data=new Uint8Array(size);let offset=0;for(const part of parts){data.set(part,offset);offset+=part.length}
  return data
})
