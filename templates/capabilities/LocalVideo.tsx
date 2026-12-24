import {useEffect,useRef,useState} from 'react'
import {Action,Entry,Group} from 'sindremobile/ui'
import {file} from 'sindremobile/storage/file'
import {VideoPlayer} from 'sindremobile/media'
/** 仅播放用户选择的本地文件，不上传或自动播放。卸载/重新选择时清理 Blob URL。 */
export function LocalVideo(){
  const [src,setSrc]=useState(''),[note,setNote]=useState('支持的格式取决于平台解码器。')
  const blobURL=useRef(''),alive=useRef(true),busy=useRef(false)
  function release(){if(blobURL.current){URL.revokeObjectURL(blobURL.current);blobURL.current=''}}
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;release()}},[])
  async function pick(){if(busy.current)return;busy.current=true
    try{const r=await file.pick();if(!alive.current)return;if(!r.ok){setNote(r.message);return}
      const v=r.value;if(!/\.(?:mp4|mov|webm|m4v)$/i.test(v.name)){setNote('请选择 MP4、MOV 或 WebM 等本地视频。');return}
      let next=v.path;let made=''
      if(v.blob && typeof URL!=='undefined' && typeof URL.createObjectURL==='function'){made=URL.createObjectURL(v.blob);next=made}
      if(!next){setNote('当前平台没有可播放的本地地址。');return}release();blobURL.current=made;setSrc(next);setNote('已选择：'+v.name)
    }catch{if(alive.current)setNote('未能读取选中的文件。')}finally{busy.current=false}}
  return <Group title="本地视频"><Action secondary onPress={()=>void pick()}>选择视频</Action><Entry title={note}/>{src&&<VideoPlayer src={src} title="本地视频"/>}</Group>
}
