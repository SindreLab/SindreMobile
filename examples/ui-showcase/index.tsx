import { useState } from 'react'
import {
  Screen, Group, Entry, ThemeProvider, Card, Form, TextField, Select, Button, Switch, Checkbox,
  Tabs, Slider, Progress, Dialog, Toast, Navigation, Skeleton, EmptyState, GestureSurface, ListRow,
  type ThemeName, type ColorMode, type Density,
} from 'sindremobile/ui'

const choices = [{value:'model',label:'三维样件'},{value:'photo',label:'现场照片'},{value:'other',label:'普通附件'}]
const pages = [{value:'capture',label:'采集记录'},{value:'style',label:'外观与交互'}]
const themes = [{value:'modern',label:'简约'},{value:'premium',label:'质感'},{value:'studio',label:'工作台'}]

/** 本例只演示组件状态，不读取真实设备、不提交订单。 */
export default function Showcase() {
  const [theme,setTheme]=useState<ThemeName>('premium'),[mode,setMode]=useState<ColorMode>('system')
  const [density,setDensity]=useState<Density>('normal'),[tab,setTab]=useState('capture')
  const [name,setName]=useState('样件 A-042'),[kind,setKind]=useState('model')
  const [review,setReview]=useState(true),[local,setLocal]=useState(true),[quality,setQuality]=useState(80)
  const [saved,setSaved]=useState(false),[open,setOpen]=useState(false),[warn,setWarn]=useState(false)
  const [gesture,setGesture]=useState('拖动或双指缩放')
  return <ThemeProvider theme={theme} mode={mode} density={density}>
    <Screen title="现场记录" caption="工作区  /  样件采集" brand="SindreMobile · 组件体验">
      <Group title="任务 A-042" variant="list">
        <Form>
          <Navigation items={pages} value={tab} onChange={setTab}/>
          {tab==='capture'?<>
            <Card title="采集信息"><Form>
              <TextField label="样件名称" value={name} onChange={value=>{setName(value);setWarn(false)}} placeholder="输入样件名称" error={warn?'请输入有效名称':undefined}/>
              <Select label="附件类型" value={kind} items={choices} onChange={setKind}/>
              <Switch label="完成后人工复核" hint="提交前保留可编辑草稿" checked={review} onChange={setReview}/>
              <Checkbox label="保存到本地草稿" checked={local} onChange={setLocal}/>
            </Form></Card>
            <Card title="准备进度"><Progress label="当前准备" value={75}/><Entry title="3 / 4 项就绪" note="待补充现场说明" /></Card>
            <Button block onPress={()=>{if(!name.trim()){setWarn(true);return}setOpen(true)}}>预览本次记录</Button>
            <Dialog title="确认预览" description="仅在当前示例查看内容，不发送给任何服务。" open={open} onClose={()=>setOpen(false)}
              footer={<><Button variant="secondary" onPress={()=>setOpen(false)}>返回</Button><Button onPress={()=>{setOpen(false);setSaved(true)}}>完成预览</Button></>}>
              <ListRow title={name} description="本地组件示例"/>
              <ListRow title={choices.find(it=>it.value===kind)?.label??'附件'} description={review?'需人工复核':'无需复核'}/>
            </Dialog>
          </>:<>
            <Card title="外观"><Form>
              <Tabs items={themes} value={theme} onChange={value=>setTheme(value as ThemeName)}/>
              <Tabs label="亮暗模式" items={[{value:'system',label:'跟随系统'},{value:'light',label:'浅色'},{value:'dark',label:'深色'}]} value={mode} onChange={value=>setMode(value as ColorMode)}/>
              <Tabs label="界面密度" items={[{value:'compact',label:'紧凑'},{value:'normal',label:'标准'},{value:'comfortable',label:'舒适'}]} value={density} onChange={value=>setDensity(value as Density)}/>
              <Slider label="预览质量" value={quality} onChange={setQuality}/>
            </Form></Card>
            <Card title="手势预览"><GestureSurface onGesture={f=>setGesture(f.kind==='cancel'?'手势取消':f.fingers+' 指 · '+f.scale.toFixed(2)+'× / '+Math.round(f.dx)+' px')}><Entry title={gesture}/></GestureSurface></Card>
            <Card title="状态"><Form><Button block busy onPress={()=>{}}>正在处理</Button><Button block disabled onPress={()=>{}}>暂不可用</Button><Skeleton lines={2}/><EmptyState title="还没有附件" description="选择文件后这里会显示记录"/></Form></Card>
          </>}
          <Toast open={saved} tone="success" title="预览完成" description="当前记录未上传" onClose={()=>setSaved(false)}/>
        </Form>
      </Group>
    </Screen>
  </ThemeProvider>
}
