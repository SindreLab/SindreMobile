// Fetch only the version-pinned public test asset. No credentials, upload or private input.
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const file=process.argv[2]
if(!file) throw Error('Missing temporary model output')
const url='https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/int8/1/efficientnet_lite0.tflite'
const r=await fetch(url,{redirect:'error'}); if(!r.ok)throw Error('Model fetch failed: '+r.status)
const bytes=new Uint8Array(await r.arrayBuffer())
if(bytes.length!==5434517 || createHash('sha256').update(bytes).digest('hex')!=='bc2ffe19c1118de0c0c2a9088992da5589722656e0fba81421385300a4a34b16')throw Error('Model integrity mismatch')
writeFileSync(file,bytes,{flag:'wx'})
