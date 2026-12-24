# 移动端主题、基础界面与手势

不需要为每页配置颜色和动效。已有 `Screen`、`Group`、`Entry`、`Action`、`ManualInput` 调用保持不变；`Screen` 没有外部主题时自动使用系统颜色和默认主题。新页面从相同子入口导入控件：

```tsx
import { useState } from 'react'
import { Screen, Form, TextField, Button, Notice } from 'sindremobile/ui'

export default function App() {
  const [name, setName] = useState('')
  const [done, setDone] = useState(false)
  return <Screen title="现场记录">
    <Form>
      <TextField label="样件编号" value={name} onChange={setName}/>
      <Button disabled={!name.trim()} onPress={() => setDone(true)}>完成</Button>
      {done && <Notice tone="success" title="记录已确认"/>}
    </Form>
  </Screen>
}
```

以上是本地界面状态示例，不发送网络请求、不代替业务数据校验。复杂表单的状态、校验和提交由业务指定，错误可直接传给 `TextField error`。

## 独立配置维度

```tsx
import { ThemeProvider } from 'sindremobile/ui'

<ThemeProvider theme="studio" mode="system" density="compact" motion="mechanical">
  <App />
</ThemeProvider>
```

| 维度 | 选项与默认值 |
| --- | --- |
| `theme` | modern（默认，中性色和蓝色操作）、premium（精细浮层和柔和圆角）、studio（专业工作台、青色主色和紧凑布局） |
| `mode` | system（默认）、light、dark；跟随宿主支持的系统主题通知 |
| `density` | compact / normal / comfortable，控件高度为 44 / 48 / 54 逻辑像素；studio 默认 compact |
| `radius` | sharp / rounded / soft，分别 4 / 10 / 16；premium 默认 soft |
| `material` | flat / elevated / solid，默认 flat，premium 为 elevated；不使用大面积玻璃模糊 |
| `motion` | subtle / spring / mechanical / none；系统减少动效优先于动画配置 |
| `brand` | 可选 `#RRGGBB` 主色，自动选择黑或白前景，不改变错误/成功语义色 |
| `fontFamily` | 可选宿主可用字体；默认系统字体（H5/CJK 自然回退） |

`ThemeProvider` 可嵌套，对局部区域覆盖配置；只有显式设置的父级参数继续继承，新主题自己的默认参数不被上一套计算结果冻结。主题不会写普通存储/环境变量或请求任何权限。需持久化偏好时业务可用现有 `storage`。Web 从语义 CSS 变量读取；Android/iOS 原生和专用小程序控件使用同样的设计参数。浏览器和原生接入的局部覆盖以本次实际验证记录为准。

## 共享控件与状态

| 入口 | 最短调用及行为 |
| --- | --- |
| `Button`、`IconButton` | `<Button onPress={save}>保存</Button>`；primary / secondary / quiet / danger；busy、disabled、block。图标按钮需提供可读 label。按下不触发业务，真正有效点击才触发。 |
| `Card`、`ListRow` | `<Card title="详情">…</Card>`；`<ListRow title="连接" description="未连接" onPress={open}/>`；可插入业务内容。 |
| `Form`、`TextField`、`SearchField` | 受控输入；label、hint、error、disabled。Form 负责布局，不自定义业务校验。 |
| `Select` | `<Select label="设备" items={choices} value={id} onChange={setId}/>`；choices 为 `{value,label,disabled?}[]`。选择后关闭弹窗。 |
| `Switch`、`Checkbox` | `<Switch label="提醒" checked={on} onChange={setOn}/>`；原生使用系统开关，Web 具有可读开关状态。 |
| `Slider` | `<Slider label="大小" min={0} max={100} value={quality} onChange={setQuality}/>`；支持 step、键盘/宿主可访问调整。 |
| `Tabs`、`Navigation` | `<Navigation items={pages} value={page} onChange={setPage}/>`；受控选区，可和现有路由组合，不强制另建路由系统。 |
| `Dialog` | `<Dialog open={open} title="确认" onClose={close}>…</Dialog>`；可放业务 footer，原生 Modal、H5 dialog；不支持 dialog 的旧宿主使用遮罩布局。 |
| `Notice`、`Toast` | `<Toast open={saved} title="保存完成" onClose={dismiss}/>`；默认 4 秒可调、可主动关闭。Toast 是应用内提示，不是系统通知；原生需挂在页面稳定容器。 |
| `Progress`、`Skeleton`、`EmptyState` | `<Progress value={70}/>`，没有值时明确进行中，不伪造百分比；通过 Skeleton/EmptyState 区分加载、空状态与输入错误。 |

H5 使用真实 HTML 控件和 Taro 组件，原生使用 RN 的 Pressable/Modal/TextInput/Animated；微信使用 Taro 宿主控件。按压、颜色变化、回弹和焦点可见性遵循平台习惯；原生进度过渡/按钮动画用内置 Animated，无新的动画、UI、字体或手势依赖。独立触觉能力由硬件模块接入，不在 UI 层自动调用设备或复制能力。

## 手势

```tsx
import { GestureSurface } from 'sindremobile/ui'
<GestureSurface onGesture={frame => {
  // dx/dy: 累计逻辑像素位移，scale: 相对于开始的倍率，rotation: 连续弧度
  // frame.kind: start/change/end/cancel
  updatePreview(frame.dx, frame.dy, frame.scale, frame.rotation)
}}>
  <Preview />
</GestureSurface>
```

一指拖动、两指缩放及旋转均为本组件内部的手势，不执行系统级或其他应用自动化。接入业务时传自己的预览组件，退出、触点取消及模式变化需按传入的状态处理。额外平台手势策略（例如 ScrollView 与手势区的冲突、多指触感）仍需真实设备验证。

## 展示与验收

[可运行界面](../examples/ui-showcase/index.tsx) 展示现场交付、主题切换、手势与完整交互状态。它是本地合成业务，不提交真实记录。同一个 TSX 应由 H5、微信与 Expo 宿主分别编译。

```sh
node --test tests/ui-design.test.mjs
# 根目录及 qa 已用对应锁文件安装
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium node qa/ui-showcase.mjs
```

脚本在隔离的临时消费项目中复用正式 CLI 构建 H5/微信；真实 Chromium 测浅色 390×844、深色 320×740、表单、弹窗、按压、选择、滑动和取消，记录实际产物/截图路径。不会将浏览器截图解释为真实手机截图。

**初步开发自检**：主题与手势等逻辑测试 6/6 通过；初版 H5/Taro 与 RN 0.88.2 严格 TypeScript 检查通过，末次增加动效与兼容回退后的检查进程因 OS 137 无法完成。最终统一验收仍需合包后执行。无法运行完整生产构建、真机与独立视觉审查时，不宣称生产级视觉已验。当前云端共享环境完整 Taro H5 构建遭 OS 137 终止；轻量实际 Taro H5 组件宿主已编译且进入真实页面，但 Chromium 截图时崩溃，不能算作视觉通过。等待正式合包使用可用浏览器重新获取原图及三端证据。
