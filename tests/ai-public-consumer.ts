import {ai,vision,speech,nlp} from '../src/ai/public.ts'
import {createWebVision} from '../src/ai/vision/web-tasks.ts'
import {createNativeVision} from '../src/ai/mediapipe-native.ts'
declare const image:HTMLCanvasElement
declare const web:ReturnType<typeof createWebVision>
ai.configure({platform:'h5',vision:web})
ai.configure({platform:'native',vision:createNativeVision()})
async function consumer(){
 const w=await vision.detectHand(image);if(w.ok)w.value.landmarks[0][0].x.toFixed()
 const f=await vision.detectFace(Uint8Array.of(0));if(f.ok)f.value.detections[0].categories[0].score.toFixed()
 await vision.trackHand(r=>r.landmarks[0][0].x.toFixed())
 const n=await nlp.embed('Hello');if(n.ok)n.value.embeddings[0].headIndex.toFixed()
 const s=await speech.recognize({samples:Float32Array.of(.2),sampleRate:16000});if(s.ok)s.value.text.trim()
}
void consumer
