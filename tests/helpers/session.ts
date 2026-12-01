import { panelSession } from '../../src/main/panelSession.ts'

/**
 * 把模块级单例 panelSession 恢复到「没有任何会话」的初始状态。
 *
 * 为什么需要：`export const panelSession = new PanelSession()` 是模块级单例，
 * 同一个测试文件（以及单进程 `--experimental-test-isolation=none` 模式下的整个进程）
 * 共享这一个实例。如果用例里 setActive / setPending 之后不清理，上一条用例的
 * 会话就会被带进下一条用例，产生只在特定顺序下才复现的假绿/假红。
 *
 * 清理手法只用 panelSession.ts 公开的三个方法（该文件不允许修改，也没有 reset）：
 * - clearIf 用引用相等判断，所以必须先取到当前引用再传回去；
 * - setPending(null) 直接清掉待处理负载。
 */
export function resetPanelSession(): void {
  const active = panelSession.getActive()
  if (active !== null) panelSession.clearIf(active)
  panelSession.setPending(null)
}
