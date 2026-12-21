import { useState } from 'react'
import { Action, Group, Screen } from 'sindremobile'
import { LineDrawing, ThreeViewer } from 'sindremobile/graphics'
import { partPaths } from './part'

const paths=partPaths()

export default function GraphicsPreview({ initial3D = false }: { initial3D?: boolean } = {}){
  const [three,setThree]=useState(initial3D)
  return <Screen title="偏心衬套" caption="合成工件 · 32 × 22 mm">
    <Group title={three?'立体视图':'俯视轮廓'}
      action={<Action secondary onPress={()=>setThree(v=>!v)}>{three?'查看二维':'查看三维'}</Action>}>
      {three?<ThreeViewer src="/part.stl" label="偏心衬套模型"/>:
        <LineDrawing paths={paths} label="偏心衬套的外轮廓和通孔"/>}
    </Group>
  </Screen>
}
