# 本机跟踪组件：真实浏览器开发快照
通过 `qa/ai/visual-tasks.mjs` 从实际 HandTracker 入口渲染，Microsoft Edge 159，非设计图。测试使用本地合成校准图形作为视频，未读取实物摄像头、麦克风或上传输入；画面预期零检测。真实双手的检测结果另见 [AI 手册](../../../../docs/AI_TASKS.md)。

| 视口 | 待命 | 运行 |
| --- | --- | --- |
| 390 × 780，浅色 | [待命](tracker-390-light-idle.png) | [运行](tracker-390-light-active.png) |
| 360 × 780，深色 | [待命](tracker-360-dark-idle.png) | [运行](tracker-360-dark-active.png) |

两种尺寸下：没有横向溢出；页面加载不打开相机；点开始创建一条受控视频流；停止后该流确实释放。SDK 尝试发送使用指标时，同源 CSP 拦截请求。以上不是 Android/iOS 真机、性能或续航验收。
