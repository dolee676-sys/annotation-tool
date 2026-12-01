import type { FavoriteRecord, FavoriteToggleResult, HistoryCompressResult } from '../shared/types.ts'
import { HISTORY_LIMIT } from '../shared/types.ts'
import { isLocalBaseUrl } from './ai.ts'
import { isAllowedProviderUrl } from '../shared/urlSafety.ts'
import { compressHistory } from './compress.ts'
import type { FavoriteStore } from './favorites.ts'
import { writeFavoriteTitle } from './favoriteFlow.ts'
import type { HistoryStore } from './history.ts'
import type { SettingsStore } from './settings.ts'
import type { UsageStore } from './usage.ts'
import type { IpcHandle } from './ipcTypes.ts'

export interface DataIpcDeps {
  history: HistoryStore
  favorites: FavoriteStore
  usage: UsageStore
  settings: SettingsStore
  mt: (key: string, params?: Record<string, string | number>) => string
  notifySettings: (channel: string, payload?: unknown) => void
  compress?: typeof compressHistory
}

let compressingHistory = false

export function registerDataIpc(handle: IpcHandle, deps: DataIpcDeps): void {
  const { history, favorites, usage, settings, mt, notifySettings } = deps

  handle('usage:get', () => {
    if (usage.loadFailed()) throw new Error(mt('用量记录读取失败，请检查文件权限或磁盘空间。'))
    return usage.summary()
  })
  handle('usage:clear', () => {
    usage.clear()
    return usage.summary()
  })

  handle('history:list', () => {
    if (history.loadFailed()) throw new Error(mt('历史记录读取失败，请检查文件权限或磁盘空间。'))
    return history.list(HISTORY_LIMIT)
  })
  handle('history:summaries', () => {
    if (history.loadFailed()) throw new Error(mt('历史记录读取失败，请检查文件权限或磁盘空间。'))
    return history.listSummaries()
  })
  handle('history:delete', (_event, id: string) => {
    if (!history.remove(String(id))) {
      throw new Error(mt('删除历史记录写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return history.list(HISTORY_LIMIT)
  })
  handle('history:clear', () => {
    if (!history.clear()) {
      throw new Error(mt('清空历史记录写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return history.list(HISTORY_LIMIT)
  })
  handle('favorites:list', () => {
    if (favorites.loadFailed()) throw new Error(mt('收藏读取失败，请检查文件权限或磁盘空间。'))
    return favorites.list()
  })
  handle('favorites:delete', (_event, id: string) => {
    if (!favorites.remove(String(id))) {
      throw new Error(mt('删除收藏写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return favorites.list()
  })
  handle('favorites:clear', () => {
    if (!favorites.clear()) {
      throw new Error(mt('清空收藏写入磁盘失败，请检查磁盘空间后重试。'))
    }
    return favorites.list()
  })
  handle('favorites:toggle-history', (_event, id: string): FavoriteToggleResult => {
    const record = history.get(String(id))
    if (!record) return { ok: false, favorited: false, error: mt('这条历史记录不存在。') }
    const existing = favorites.findByTurnId(record.id)
    if (existing) {
      if (!favorites.remove(existing.id)) {
        return {
          ok: false,
          favorited: true,
          id: existing.id,
          error: mt('收藏写入磁盘失败，请检查磁盘空间。')
        }
      }
      notifySettings('favorites:changed')
      return { ok: true, favorited: false, id: existing.id }
    }

    const item: FavoriteRecord = {
      id: favorites.newId(),
      turnId: record.id,
      ts: Date.now(),
      mode: record.mode,
      programName: record.programName,
      providerName: record.providerName,
      model: record.model,
      text: record.text,
      question: record.question,
      answer: record.answer,
      contextChars: record.contextChars,
      depth: record.depth,
      domain: record.domain,
      totalTokens: record.totalTokens,
      cost: record.cost
    }
    if (!favorites.add(item)) {
      return { ok: false, favorited: false, error: mt('收藏写入磁盘失败，请检查磁盘空间。') }
    }
    writeFavoriteTitle(item, {
      favorites,
      notifyChanged: () => notifySettings('favorites:changed')
    })
    notifySettings('favorites:changed')
    return { ok: true, favorited: true, id: item.id }
  })

  handle('history:compress', async (): Promise<HistoryCompressResult> => {
    const kept = history.list(HISTORY_LIMIT).length
    if (compressingHistory) {
      return {
        ok: false,
        error: mt('正在压缩历史记录，请等这次完成后再试。'),
        compressed: 0,
        kept
      }
    }
    if (kept < HISTORY_LIMIT) {
      return {
        ok: false,
        error: mt('历史记录达到 {count} 条后才能压缩。', { count: HISTORY_LIMIT }),
        compressed: 0,
        kept
      }
    }
    const s = settings.get()
    const provider = settings.getProvider(s.defaultProviderId)
    const model = s.defaultModel || provider?.models[0] || ''
    if (!provider) {
      return {
        ok: false,
        error: mt('没有可用的模型服务，请先去「模型服务」配置。'),
        compressed: 0,
        kept
      }
    }
    if (!model) {
      return {
        ok: false,
        error: mt('还没有选择模型，请先去「模型服务」选择模型。'),
        compressed: 0,
        kept
      }
    }
    if (!isAllowedProviderUrl(provider.baseUrl)) {
      return {
        ok: false,
        error: mt('云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址'),
        compressed: 0,
        kept
      }
    }
    if (s.localOnly && !isLocalBaseUrl(provider.baseUrl)) {
      return {
        ok: false,
        error: mt('已开启「仅本机」模式，当前模型不是本机地址，压缩请求已被阻止。'),
        compressed: 0,
        kept
      }
    }

    compressingHistory = true
    const startedAt = Date.now()
    try {
      const result = await (deps.compress ?? compressHistory)({
        history,
        usage,
        provider,
        apiKey: settings.apiKey(provider.id),
        model,
        onProgress: (progress) => {
          const message = progress.message
            .replace(/^第 (\d+)\/(\d+) 批$/, (_, done, total) =>
              mt('第 {done}/{total} 批', { done, total })
            )
            .replace(/^已整理 (\d+)\/(\d+) 条$/, (_, done, total) =>
              mt('已整理 {done}/{total} 条', { done, total })
            )
          notifySettings('history:compress-progress', { ...progress, message: mt(message) })
        }
      })
      notifySettings('history:changed')
      notifySettings('usage:changed')
      return { ok: true, compressed: result.compressed, kept: result.kept, summary: result.summary }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      usage.add({
        id: usage.newId(),
        ts: Date.now(),
        programName: mt('历史记录压缩'),
        providerId: provider.id,
        providerName: provider.name,
        model,
        chars: 0,
        contextChars: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimated: false,
        cost: 0,
        latencyMs: Date.now() - startedAt,
        ok: false,
        error: message
      })
      notifySettings('usage:changed')
      return { ok: false, error: message, compressed: 0, kept }
    } finally {
      compressingHistory = false
    }
  })
}
