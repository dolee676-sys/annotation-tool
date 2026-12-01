import type { AppEntry, AppState, ProviderPatch, SettingsPatch, TestProviderResult } from '../shared/types.ts'
import { isLocalBaseUrl, listModels } from './ai.ts'
import { isAllowedProviderUrl } from '../shared/urlSafety.ts'
import type { SettingsStore } from './settings.ts'
import type { IpcHandle } from './ipcTypes.ts'

export interface ProviderIpcDeps {
  settings: SettingsStore
  getState: () => AppState
  broadcast: () => void
  applySideEffects: (patch: SettingsPatch) => void
  ensureSaved: () => void
  mt: (key: string, params?: Record<string, string | number>) => string
  listApps: (force: boolean) => AppEntry[] | Promise<AppEntry[]>
}

export function registerProviderIpc(handle: IpcHandle, deps: ProviderIpcDeps): void {
  const { settings, getState, broadcast, applySideEffects, ensureSaved, mt, listApps } = deps

  handle('settings:update', (_event, patch: SettingsPatch) => {
    settings.update(patch ?? {})
    applySideEffects(patch ?? {})
    broadcast()
    ensureSaved()
    return getState()
  })

  handle('provider:save', (_event, patch: ProviderPatch) => {
    if (!patch || !patch.baseUrl?.trim()) throw new Error(mt('Base URL 不能为空'))
    if (!isAllowedProviderUrl(patch.baseUrl.trim())) {
      throw new Error(mt('云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址'))
    }
    if (patch.kind !== 'ollama' && patch.kind !== 'openai') {
      throw new Error(mt('不支持的协议类型'))
    }
    settings.saveProvider(patch)
    broadcast()
    ensureSaved()
    return getState()
  })

  handle('provider:remove', (_event, id: string) => {
    settings.removeProvider(String(id))
    broadcast()
    ensureSaved()
    return getState()
  })

  handle('provider:test', async (_event, id: string): Promise<TestProviderResult> => {
    const provider = settings.getProvider(String(id))
    if (!provider) return { ok: false, models: [], error: mt('模型服务不存在') }
    if (!isAllowedProviderUrl(provider.baseUrl)) {
      return {
        ok: false,
        models: [],
        error: mt('云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址')
      }
    }
    if (settings.get().localOnly && !isLocalBaseUrl(provider.baseUrl)) {
      return { ok: false, models: [], error: mt('已开启「仅本机」模式，已阻止非本机地址') }
    }
    try {
      const models = await listModels(provider, settings.apiKey(provider.id))
      settings.setModels(provider.id, models)
      const sorted = settings.getProvider(provider.id)?.models ?? models
      if (sorted.length > 0 && !settings.get().defaultModel) {
        settings.update({ defaultProviderId: provider.id, defaultModel: sorted[0] })
      }
      broadcast()
      if (!settings.flush()) {
        return {
          ok: false,
          models,
          error: mt('连接成功，但模型列表写入磁盘失败：{error}', {
            error: settings.getLastWriteError() ?? mt('未知错误')
          })
        }
      }
      return { ok: true, models }
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error)
      const message = /fetch failed|ECONNREFUSED|ENOTFOUND|Failed to fetch/i.test(raw)
        ? mt('连不上 {name}。请确认它已经启动，然后再试一次。', { name: provider.name })
        : /401|unauthorized|invalid.*key|api key/i.test(raw)
          ? mt('API Key 不正确或没有权限（401）。请重新复制一次 Key。')
          : raw
      return { ok: false, models: [], error: message }
    }
  })

  handle('apps:list', (_event, force?: boolean) => listApps(Boolean(force)))
}
