import type { Outline } from './geometry'

/** 为 LineDrawing 生成趋势图折线。null 为空档，不跨越缺失样本；平值在图中间。 */
export function chartLines(values:readonly (number|null)[],options:{range?:readonly [number,number];aspect?:number}={}):Outline[] {
  const aspect=options.aspect??2.4
  if(!Number.isFinite(aspect)||aspect<=0)throw new RangeError('图表宽高比必须为正。')
  let low=Infinity,high=-Infinity
  for(const value of values)if(value!==null){if(!Number.isFinite(value))throw new RangeError('图表数值无效。');low=Math.min(low,value);high=Math.max(high,value)}
  if(options.range){
    if(!options.range.every(Number.isFinite)||options.range[0]>=options.range[1])throw new RangeError('图表上下限无效。')
    ;[low,high]=options.range
  }
  const result:Outline[]=[]
  let segment:[number,number][]=[]
  const flush=()=>{if(segment.length>=2)result.push({points:segment});segment=[]}
  values.forEach((value,i)=>{
    if(value===null){flush();return}
    const y=high===low?.5:(value-low)/(high-low)
    segment.push([i*aspect/Math.max(1,values.length-1),y])
  })
  flush();return result
}
