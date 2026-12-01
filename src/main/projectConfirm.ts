import { dialog } from 'electron'
import type { StoredProvider } from './settings.ts'
import { createCloudGate } from './projectConfirmCore.ts'

const gate = createCloudGate(async ({ name, baseUrl, mt }) => {
  const result = await dialog.showMessageBox({
    type: 'warning',
    title: mt('全盘诊断会发送项目资料'),
    message: mt('本次会把项目源码和配置发送到 {name}', { name }),
    detail: mt(
      '服务地址：{url}\n将发送源码、配置文件、依赖描述和编译输出；密码、令牌和私钥会尝试打码。\n\n只有在你信任该服务商时继续。',
      { url: baseUrl }
    ),
    buttons: [mt('取消'), mt('继续')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  return result.response === 1
})

export async function confirmCloudDiagnosis(
  provider: StoredProvider | undefined,
  mt: (key: string, params?: Record<string, string | number>) => string
): Promise<boolean> {
  return gate(provider, mt)
}
