/**
 * IPC 信任包装 —— 从 `appBootstrap.ts` 迁出的注册装配安全层。
 *
 * 为什么单独成模块：来源校验是全部 IPC 通道的安全闸门，漏包一行，
 * 任意渲染页就能调主进程能力。隔离成纯函数模块后，测试可以直接驱动
 * `createTrustedHandle`，不必先装配整套服务。
 *
 * 依赖方向：只被 `appBootstrap.ts` 引用，不反向依赖它（本文件自己声明
 * 窄接口，靠结构化类型对齐，避免出现 import 环）。IPC 端口的规范形状集中在
 * `appPorts.ts`（`import type` 编译后擦除，不产生运行时 require）。
 */

import { join } from 'node:path'
import type { HandlePort, IpcListener, IpcMainPort } from './appPorts.ts'

/** 只写校验用到的字段，避免把整个 Electron IpcMainInvokeEvent 类型面拖进来。 */
export interface IpcInvokeEventLike {
  senderFrame?: { url?: string } | null
}

/** 信任包装需要的外部依赖（appBootstrap 的 deps 结构化兼容）。 */
export interface IpcGuardDeps {
  ipcMain: IpcMainPort
  rendererFileUrl(indexPath: string): string
  isTrustedRendererUrl(url: string, appFileUrl: string, devUrl?: string): boolean
}

/** 与 appBootstrap 的 HandleLike 同形：包装后的注册函数。 */
export type TrustedHandleLike = HandlePort

/** 监听器端口别名：本模块只透传，不关心具体参数形状。 */
export type { IpcListener }

/**
 * 校验事件来源是否可信；不可信直接抛错，让调用链在这里断掉，
 * 而不是把请求转发给业务处理函数。
 */
export function assertTrustedSender(
  deps: IpcGuardDeps,
  env: Record<string, string | undefined>,
  execDir: string,
  event: IpcInvokeEventLike
): void {
  const url = event.senderFrame?.url ?? ''
  const trusted = deps.isTrustedRendererUrl(
    url,
    deps.rendererFileUrl(join(execDir, '../renderer/index.html')),
    env['ELECTRON_RENDERER_URL']
  )
  if (!trusted) throw new Error('拒绝来自不可信页面的请求')
}

/**
 * 造一个「先验来源再转发」的注册函数。所有应用 IPC 都必须经过它注册，
 * 这是单点强制：绕过它等于绕过来源校验。
 */
export function createTrustedHandle(
  deps: IpcGuardDeps,
  env: Record<string, string | undefined>,
  execDir: string
): TrustedHandleLike {
  return (channel, listener) => {
    deps.ipcMain.handle(channel, (event, ...args) => {
      assertTrustedSender(deps, env, execDir, event)
      return listener(event, ...args)
    })
  }
}
