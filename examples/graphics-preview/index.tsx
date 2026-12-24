import { useState } from 'react'
import { Action, Entry, Group, Screen } from 'sindremobile'
import { editSTL, getGraphicsCapabilities, ImageAnnotator, LineDrawing, ThreeViewer, type ImageMark, type ModelMeasurement } from 'sindremobile/graphics'
import { makePart, partPaths } from './part'
import { previewImage } from './reference'

const paths=partPaths()
const capabilities=getGraphicsCapabilities()
const xyz=(p:readonly number[])=>p.map(v=>v.toFixed(2)).join(', ')

export default function GraphicsPreview({ initial3D = false, referenceSrc=previewImage }: { initial3D?: boolean; referenceSrc?: string } = {}){
  const [three,setThree]=useState(initial3D),[annotating,setAnnotating]=useState(false)
  const [marks,setMarks]=useState<readonly ImageMark[]>([])
  const [copy,setCopy]=useState<ArrayBuffer|null>(null),[editNote,setEditNote]=useState(''),[measured,setMeasured]=useState<ModelMeasurement|null>(null)
  async function makeCopy(){
    try{const b=await editSTL(makePart().bytes,{matrix:[1,0,0,1,0,1,0,0,0,0,1,0,0,0,0,1]});setCopy(b);setMeasured(null);setEditNote('副本整体沿 X 轴平移 1 mm，共 '+b.byteLength.toLocaleString()+' 字节。原文件未更改。')}
    catch{setEditNote('未能生成副本，原文件已保留。')}
  }
  return <Screen title="偏心衬套" caption="合成工件 · 32 × 22 mm">
    {!annotating && <Group title={three?'立体视图':'俯视轮廓'}
      action={<Action secondary onPress={()=>setThree(v=>!v)}>{three?'查看二维':'查看三维'}</Action>}>
      {three?<ThreeViewer src={copy??"/part.stl"} label="偏心衬套模型" measure modelUnit="mm" onMeasure={setMeasured}/>:
        <LineDrawing paths={paths} label="偏心衬套的外轮廓和通孔"/>}
      {three && capabilities.stlEdit!=='unsupported' && (copy
        ?<Action secondary onPress={()=>{setCopy(null);setEditNote('');setMeasured(null)}}>{capabilities.modelPreview==='unsupported'?'清除副本':'查看原始模型'}</Action>
        :<Action secondary onPress={()=>void makeCopy()}>{capabilities.modelPreview==='unsupported'?'生成平移副本':'打开平移副本'}</Action>)}
      {three && measured && <Entry title="测量端点 · mm" note={'A ('+xyz(measured.from)+')　B ('+xyz(measured.to)+')'}/>}
      {three && editNote && <Entry title={editNote} tone="info"/>}
    </Group>}
    <Group title={marks.length?'标定参考图 · '+marks.length+' 项':'标定参考图'} action={<Action secondary onPress={()=>setAnnotating(v=>!v)}>{annotating?'收起图像':'打开标注'}</Action>}>
      {annotating && <ImageAnnotator src={referenceSrc} label="偏心衬套标定图" pixelSpacing={0.0625} initialMarks={marks} onChange={setMarks}/>}
    </Group>
  </Screen>
}
