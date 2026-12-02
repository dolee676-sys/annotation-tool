/**
 * 启动任务 —— 从 `appBootstrap.ts` 迁出的 ready 后延迟任务。
 *
 * 目前只有「本地模型补拉」：本地推理服务（Ollama 等）往往比应用启动得慢，
 * 首启动时 provider 的模型列表还是空的，所以延迟后再探测一次。
 *
 * 为什么单独成模块：这是唯一的异步网络启动任务，失败必须静默
 * （本地服务没起不是错误），值得用自己的测试锁住这个行为。
 *
 * 依赖方向：只被 `appBootstrap.ts` 引用，不反向依赖它。
 */

/** 探测只关心这三个字段。 */
export interface ProbeProvider {
  id: string
  baseUrl: string
  models: string[]
}

/** 补拉需要的 store 能力（appBootstrap 的 SettingsStoreLike 结构化兼容）。 */
export interface LocalModelProbeStore {
  get(): { providers: ProbeProvider[]; defaultModel?: string }
  apiKey(providerId: string): string
  setModels(providerId: string, models: string[]): void
  update(patch: Record<string, unknown>): void
}

/** 探测所需的外部依赖。 */
export interface LocalModelProbeDeps {
  listModels(provider: ProbeProvider, apiKey: string, timeout: number): Promise<string[]>
  isLocalBaseUrl(url: string): boolean
}

/**
 * 补拉本地 provider 的模型列表。只碰「未配置模型且 baseUrl 是本地地址」的
 * provider；云端不探测，本地服务没起就静默跳过（下次启动再试）。
 * 拉到模型后若还没有默认模型，自动补第一个，避免用户面对空选择。
 */
export async function refreshLocalModels(
  store: LocalModelProbeStore | null,
  deps: LocalModelProbeDeps,
  onModelsChanged: () => void
): Promise<void> {
  if (!store) return
  let changed = false
  for (const provider of store.get().providers) {
    if (provider.models.length > 0) continue
    if (!deps.isLocalBaseUrl(provider.baseUrl)) continue
    try {
      const models = await deps.listModels(provider, store.apiKey(provider.id), 2500)
      if (models.length > 0) {
        store.setModels(provider.id, models)
        if (!store.get().defaultModel) {
          store.update({ defaultProviderId: provider.id, defaultModel: models[0] })
        }
        changed = true
      }
    } catch {
      /* local service not running yet */
    }
  }
  if (changed) onModelsChanged()
}
