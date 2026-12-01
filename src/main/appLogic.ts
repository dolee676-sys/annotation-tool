/**
 * 主进程入口里**有决策分支**的那部分逻辑。
 *
 * 为什么从 `index.ts` 搬出来：index.ts 是 Electron 入口，模块一被 import 就会
 * `requestSingleInstanceLock()`、`setAppUserModelId()`、注册 `app.on(...)`，
 * 所以它永远无法在单测里加载 —— 而这些函数恰恰是启动流程里最容易出错的地方
 * （开关划词时漏停选择钩子、开发模式误写开机启动项、不可信页面拿到了 IPC）。
 *
 * 搬运原则：逐行对照原实现，只把 electron 依赖改成参数注入，逻辑零改动。
 * 剩下的 42 个箭头函数（onStatus / onProgress / getLocale 之类）是纯装配胶水，
 * 它们只在真实启动链路里才有意义，测试它们等价于测试 Electron 本身 ——
 * 那部分交给 `--selftest`，不在这里硬凑覆盖率。
 */
import type { AppState } from '../shared/types.ts'
import type { SettingsPatch, SettingsView } from '../shared/settingsSchema.ts'
import type { ProviderView } from '../shared/types.ts'
import type { UpdateStatus } from '../shared/types.ts'
import { isTrustedRendererUrl } from './security.ts'

export interface AppStateDeps {
  settings: { getView(): SettingsView; getProvidersView(): ProviderView[] }
  locale: AppState['locale']
  hookStatus: AppState['hookStatus']
  hookError?: string
  version: string
  platform: string
  dataDir: string
  /** startServices 完成前 updater 还不存在，必须兜底成 idle，否则首帧状态是 undefined。 */
  update?: UpdateStatus
}

/** 组装推送给渲染进程的全局状态快照。 */
export function buildAppState(deps: AppStateDeps): AppState {
  return {
    settings: deps.settings.getView(),
    providers: deps.settings.getProvidersView(),
    locale: deps.locale,
    hookStatus: deps.hookStatus,
    hookError: deps.hookError,
    version: deps.version,
    platform: deps.platform,
    dataDir: deps.dataDir,
    update: deps.update ?? { phase: 'idle', currentVersion: deps.version }
  }
}

export interface SideEffectDeps {
  hideChip(): void
  stopSelection(): void
  startSelection(): void
  isPackaged: boolean
  execPath: string
  setLoginItemSettings(settings: { openAtLogin: boolean; path: string; args: string[] }): void
  warn(message: string): void
}

/**
 * 设置变更后的副作用。
 *
 * 注意 `enabled` 的判定用的是**严格等于** `false` / `true`：
 * 只有 patch 里真的带了这个字段才动选择钩子，其他设置项改了不该顺带重启钩子。
 */
export function applySideEffects(deps: SideEffectDeps, patch: SettingsPatch): void {
  if (patch.enabled === false) {
    deps.hideChip()
    deps.stopSelection()
  } else if (patch.enabled === true) {
    deps.startSelection()
  }
  if (typeof patch.launchAtLogin === 'boolean') {
    if (!deps.isPackaged) {
      deps.warn('[settings] 开发模式不注册开机启动，打包版才写入系统启动项')
      return
    }
    deps.setLoginItemSettings({
      openAtLogin: patch.launchAtLogin,
      path: deps.execPath,
      args: ['--hidden']
    })
  }
}

export interface SenderTrustDeps {
  /** 打包后渲染进程的 file:// 入口。 */
  rendererFile: string
  /** 开发模式下 vite dev server 的地址；未设置则为 undefined。 */
  devUrl?: string
}

/** 这个 IPC 调用是否来自我们自己信任的页面。 */
export function isTrustedIpcSender(url: string, deps: SenderTrustDeps): boolean {
  return isTrustedRendererUrl(url, deps.rendererFile, deps.devUrl)
}

/**
 * 不可信来源直接抛错。
 * 抛错而不是返回 null：IPC 的 handle 会把异常传回渲染进程，
 * 让「页面被替换」这件事立刻可见，而不是静默失败。
 */
export function assertTrustedIpcSender(url: string, deps: SenderTrustDeps): void {
  if (!isTrustedIpcSender(url, deps)) throw new Error('拒绝来自不可信页面的请求')
}

/** 只要求 probeLocalModels 用到的字段，避免把整个 Provider 类型绑死在这里。 */
interface ModelProvider {
  id: string
  baseUrl: string
  models: string[]
}

export interface ModelProbeDeps<TProvider extends ModelProvider> {
  providers: ReadonlyArray<TProvider>
  isLocal(baseUrl: string): boolean
  apiKey(providerId: string): string
  probe(provider: TProvider, apiKey: string): Promise<string[]>
  setModels(providerId: string, models: string[]): void
  /** 每次调用都要读最新值 —— 循环里可能刚被上一轮设置过。 */
  defaultModel(): string
  setDefaultModel(providerId: string, model: string): void
}

/**
 * 启动后补拉本地模型列表（LM Studio / Ollama 这类本地服务可能比应用晚起来）。
 *
 * 三个刻意的边界：
 * 1. 只探**本地** provider 且**模型列表为空**的，已配好的不重复探。
 * 2. 探失败静默跳过 —— 本地服务没起来是常态，不该弹错。
 * 3. 只有在用户还没选过默认模型时才自动设第一个，不覆盖用户已有选择。
 *
 * @returns 是否有任何设置被写入（调用方据此决定要不要广播状态）。
 */
export async function probeLocalModels<TProvider extends ModelProvider>(
  deps: ModelProbeDeps<TProvider>
): Promise<boolean> {
  let changed = false
  for (const provider of deps.providers) {
    if (provider.models.length > 0) continue
    if (!deps.isLocal(provider.baseUrl)) continue
    try {
      const models = await deps.probe(provider, deps.apiKey(provider.id))
      if (models.length > 0) {
        deps.setModels(provider.id, models)
        if (!deps.defaultModel()) {
          deps.setDefaultModel(provider.id, models[0])
        }
        changed = true
      }
    } catch {
      /* local service not running yet */
    }
  }
  return changed
}
