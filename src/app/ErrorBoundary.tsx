import { Component, Fragment, type ReactNode } from 'react'
import { app, type createAppErrors } from './diagnostics'
type Props = {
  children: ReactNode
  fallback: (retry: () => void) => ReactNode
  reporter?: Pick<ReturnType<typeof createAppErrors>, 'report'>
}
/** React 官方错误边界，Web/原生共用；仅在用户主动重试时重建子树。React 异步事件错误请通过 app.report 显式报告。 */
export class AppErrorBoundary extends Component<Props, { failed: boolean; key: number }> {
  state = { failed: false, key: 0 }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    ;(this.props.reporter ?? app).report('render')
  }
  retry = () => this.setState((prev) => ({ failed: false, key: prev.key + 1 }))
  render() {
    return this.state.failed ? (
      this.props.fallback(this.retry)
    ) : (
      <Fragment key={this.state.key}>{this.props.children}</Fragment>
    )
  }
}
