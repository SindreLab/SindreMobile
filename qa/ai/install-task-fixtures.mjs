// QA only: explicitly fetch published, versioned test models locally, then verify expected hashes.
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {getModelSource,cards} from '../../src/ai/models/catalog.ts'
const dest=process.argv[2];if(!dest)throw Error('Missing temporary fixture directory');await mkdir(dest,{recursive:true})
for(const item of [...Object.keys(cards).map(getModelSource),{file:'right_hands.jpg',source:'https://storage.googleapis.com/mediapipe-assets/right_hands.jpg',sha256:'4b5134daa4cb60465535239535f9f74c2842aba3aa5fd30bf04ef5678f93d87f',size:54887}]){
  const path=join(dest,item.file),ok=b=>b.length===item.size&&createHash('sha256').update(b).digest('hex')===item.sha256
  try{if(ok(await readFile(path)))continue;throw Error('Conflicting fixture at '+item.file)}catch(e){if(e.code!=='ENOENT')throw e}
  const r=await fetch(item.source,{redirect:'error'});if(!r.ok)throw Error('Fixture HTTP '+r.status+': '+item.file)
  const b=Buffer.from(await r.arrayBuffer());if(!ok(b))throw Error('Incorrect asset: '+item.file);await writeFile(path,b,{flag:'wx'})
}