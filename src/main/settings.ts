import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  type ProviderKind,
  type DetectedApp,
  type ProviderPatch,
  type ProviderView,
  type SettingsPatch,
  type SettingsView
} from '../shared/types.ts'
import {
  applySettingsPatch,
  createDefaultSettingsView,
  normalizeSettings
} from '../shared/settingsSchema.ts'
import { PROVIDER_PRESETS } from '../shared/presets.ts'
import { isChatModel, sortModelsForProvider } from '../shared/modelCatalog.ts'
import { writeFileAtomic } from './jsonStore.ts'
import { logError } from './logger.ts'

export interface StoredProvider {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  keyEnc?: string
  models: string[]
  builtin: boolean
  presetId?: string
  priceIn: number
  priceOut: number
}

export interface StoredSettings extends SettingsView {
  promptStandardVersion: number
  providers: StoredProvider[]
}

const PROMPT_STANDARD_SUFFIX = `【回答顺序（必须遵守）】
1. **词义**：先说明选中的词/短语本身是什么（通用解释；术语可给英文全称或中文译名）。
2. **在当前语境**：结合这段代码/文章，说明它具体指什么。
3. **作用**：说明它在这里起什么作用、和前后内容如何配合。
回答对象只能是选中的内容；不要把整行/整段代码或旁边的注解当成回答对象。`

const CUSTOM_PROVIDER: StoredProvider = {
  id: 'custom',
  name: '自定义接口（高级）',
  kind: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  models: [],
  builtin: true,
  priceIn: 0,
  priceOut: 0
}

function defaultProviders(): StoredProvider[] {
  return [
    ...PROVIDER_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      kind: preset.kind,
      baseUrl: preset.baseUrl,
      models: [...preset.models],
      builtin: true,
      presetId: preset.id,
      priceIn: preset.priceIn,
      priceOut: preset.priceOut
    })),
    { ...CUSTOM_PROVIDER, models: [] }
  ]
}

function defaults(): StoredSettings {
  return {
    ...createDefaultSettingsView(),
    promptStandardVersion: 2,
    providers: defaultProviders()
  }
}

function normalizeProviders(value: unknown): StoredProvider[] {
  if (!Array.isArray(value)) return defaultProviders()
  const providers: StoredProvider[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const p = item as Partial<StoredProvider>
    if (typeof p.id !== 'string' || !p.id.trim()) continue
    const preset = PROVIDER_PRESETS.find((entry) => entry.id === (p.presetId ?? p.id))
    providers.push({
      id: p.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name : preset?.name ?? p.id,
      kind: p.kind === 'ollama' ? 'ollama' : 'openai',
      baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : preset?.baseUrl ?? '',
      keyEnc: typeof p.keyEnc === 'string' && p.keyEnc ? p.keyEnc : undefined,
      models: Array.isArray(p.models)
        ? p.models.filter((model): model is string => typeof model === 'string')
        : [],
      builtin: p.builtin === true,
      presetId: typeof p.presetId === 'string' ? p.presetId : preset?.id,
      priceIn:
        typeof p.priceIn === 'number' && Number.isFinite(p.priceIn)
          ? p.priceIn
          : preset?.priceIn ?? 0,
      priceOut:
        typeof p.priceOut === 'number' && Number.isFinite(p.priceOut)
          ? p.priceOut
          : preset?.priceOut ?? 0
    })
  }
  return providers.length > 0 ? providers : defaultProviders()
}

function settingsPath(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'settings.json')
}

export interface SettingsCodec {
  encrypt: (key: string) => string
  decrypt: (value: string) => string
}

export class SettingsStore {
  private readonly dir: string
  private readonly codec?: SettingsCodec
  private data: StoredSettings
  private timer: NodeJS.Timeout | null = null
  private lastWriteError: string | null = null

  constructor(dir: string, codec?: SettingsCodec) {
    this.dir = dir
    this.codec = codec
    this.data = this.load()
  }

  private load(): StoredSettings {
    const file = settingsPath(this.dir)
    if (!existsSync(file)) {
      const d = defaults()
      this.writeNow(d)
      return d
    }
    let raw: Partial<StoredSettings>
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('设置文件不是对象')
      }
      raw = parsed as Partial<StoredSettings>
    } catch (error) {
      logError('settings:load', error)
      const backup = `${file}.broken-${Date.now()}`
      try {
        renameSync(file, backup)
      } catch {
        /* keep original if backup fails */
      }
      const d = defaults()
      this.writeNow(d)
      return d
    }

    const merged = this.buildBase(raw)
    try {
      this.migrate(merged, raw)
    } catch (error) {
      // 迁移失败只记录，不能把用户整份配置当成损坏文件重置
      this.lastWriteError = error instanceof Error ? error.message : String(error)
      logError('settings:migrate', error)
    }
    return merged
  }

  private buildBase(raw: Partial<StoredSettings>): StoredSettings {
    return {
      ...normalizeSettings({
        ...raw,
        language: raw.language || 'zh-CN',
        answerLanguage: raw.answerLanguage || 'auto'
      }),
      promptStandardVersion:
        typeof raw.promptStandardVersion === 'number' ? raw.promptStandardVersion : 0,
      providers: normalizeProviders(raw.providers)
    }
  }

  private migrate(merged: StoredSettings, raw: Partial<StoredSettings>): void {
    for (const provider of merged.providers) {
      if (typeof provider.priceIn !== 'number' || typeof provider.priceOut !== 'number') {
        const preset = PROVIDER_PRESETS.find((item) => item.id === provider.id)
        provider.priceIn = preset?.priceIn ?? 0
        provider.priceOut = preset?.priceOut ?? 0
      }
    }
    let prunedModels = false
    for (const provider of merged.providers) {
      const key = provider.presetId ?? provider.id
      if (key !== 'qwen' || !Array.isArray(provider.models)) continue
      const usable = provider.models.filter((model) => isChatModel(key, model))
      if (usable.length !== provider.models.length) {
        provider.models = usable
        prunedModels = true
      }
    }
    if (prunedModels) {
      const def = merged.providers.find((p) => p.id === merged.defaultProviderId)
      if (
        def &&
        (def.presetId ?? def.id) === 'qwen' &&
        merged.defaultModel &&
        !def.models.includes(merged.defaultModel)
      ) {
        merged.defaultModel = def.models[0] ?? ''
      }
      this.writeNow(merged)
    }
    const known = new Set(merged.providers.map((p) => p.id))
    for (const p of defaultProviders()) {
      if (!known.has(p.id)) merged.providers.push(p)
    }
    if (!raw.promptStandardVersion || raw.promptStandardVersion < 2) {
      if (!merged.prompt.includes('**词义**')) {
        merged.prompt = `${merged.prompt.trim()}\n\n${PROMPT_STANDARD_SUFFIX}`
      }
      merged.promptStandardVersion = 2
      this.writeNow(merged)
    }
  }

  private writeNow(data: StoredSettings): boolean {
    const file = settingsPath(this.dir)
    try {
      writeFileAtomic(file, JSON.stringify(data, null, 2))
      this.lastWriteError = null
      return true
    } catch (error) {
      this.lastWriteError = error instanceof Error ? error.message : String(error)
      logError('settings:write', error)
      return false
    }
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.writeNow(this.data)
    }, 150)
  }

  flush(): boolean {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    return this.writeNow(this.data)
  }

  getLastWriteError(): string | null {
    return this.lastWriteError
  }

  get(): StoredSettings {
    return this.data
  }

  getView(): SettingsView {
    const { providers, ...rest } = this.data
    void providers
    return JSON.parse(JSON.stringify(rest)) as SettingsView
  }

  getProvidersView(): ProviderView[] {
    return this.data.providers.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      baseUrl: p.baseUrl,
      models: sortModelsForProvider(p.presetId ?? p.id, p.models).filter((model) =>
        isChatModel(p.presetId ?? p.id, model)
      ),
      hasKey: Boolean(p.keyEnc),
      builtin: p.builtin,
      presetId: p.presetId ?? (PROVIDER_PRESETS.some((preset) => preset.id === p.id) ? p.id : undefined),
      priceIn: p.priceIn ?? 0,
      priceOut: p.priceOut ?? 0
    }))
  }

  getProvider(id: string): StoredProvider | undefined {
    return this.data.providers.find((p) => p.id === id)
  }

  apiKey(id: string): string {
    const p = this.getProvider(id)
    if (!p?.keyEnc || !this.codec) return ''
    try {
      return this.codec.decrypt(p.keyEnc)
    } catch {
      return ''
    }
  }

  update(patch: SettingsPatch): StoredSettings {
    this.data = applySettingsPatch(this.data, patch)
    this.scheduleSave()
    return this.data
  }

  saveProvider(patch: ProviderPatch): StoredProvider {
    const existing = patch.id ? this.getProvider(patch.id) : undefined
    const encryptedKey =
      typeof patch.apiKey === 'string' && patch.apiKey.trim()
        ? this.encrypt(patch.apiKey.trim())
        : undefined
    if (existing) {
      const previousBaseUrl = existing.baseUrl
      existing.name = patch.name.trim() || existing.name
      existing.kind = patch.kind
      existing.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '')
      if (typeof patch.priceIn === 'number') existing.priceIn = Math.max(0, patch.priceIn)
      if (typeof patch.priceOut === 'number') existing.priceOut = Math.max(0, patch.priceOut)
      if (patch.apiKey === null) existing.keyEnc = undefined
      else if (encryptedKey) {
        existing.keyEnc = encryptedKey
      } else if (existing.baseUrl !== previousBaseUrl) {
        // 换地址就换信任域：旧 Key 不能跟着发到新主机
        existing.keyEnc = undefined
      }
    } else {
      const id = `custom-${Date.now().toString(36)}`
      const created: StoredProvider = {
        id,
        name: patch.name.trim() || '自定义服务',
        kind: patch.kind,
        baseUrl: patch.baseUrl.trim().replace(/\/+$/, ''),
        models: [],
        builtin: false,
        priceIn: Math.max(0, patch.priceIn ?? 0),
        priceOut: Math.max(0, patch.priceOut ?? 0)
      }
      if (encryptedKey) {
        created.keyEnc = encryptedKey
      }
      this.data.providers.push(created)
    }
    const target = existing ?? this.data.providers[this.data.providers.length - 1]
    const model = patch.model?.trim()
    if (model && target && !target.models.includes(model)) {
      target.models.unshift(model)
    }
    this.scheduleSave()
    return target
  }

  removeProvider(id: string): void {
    this.data.providers = this.data.providers.filter((p) => p.id !== id || p.builtin)
    if (!this.getProvider(this.data.defaultProviderId)) {
      this.data.defaultProviderId = 'ollama'
      this.data.defaultModel = ''
    }
    this.scheduleSave()
  }

  setModels(id: string, models: string[]): void {
    const p = this.getProvider(id)
    if (!p) return
    const key = p.presetId ?? p.id
    const unique = Array.from(new Set(models.filter(Boolean)))
    p.models = sortModelsForProvider(key, unique)
      .filter((model) => isChatModel(key, model))
      .slice(0, 100)
    if (
      p.id === this.data.defaultProviderId &&
      this.data.defaultModel &&
      !p.models.includes(this.data.defaultModel)
    ) {
      // 服务端返回的模型列表不含用户当前选择时，不能静默换成第一项：
      // 列表首项往往是更强也更贵的模型，会把用户选的免费模型悄悄替换掉。
      // 这里保留用户选择并放回列表首位；模型真的不可用时，请求会返回明确错误。
      p.models = [this.data.defaultModel, ...p.models].slice(0, 100)
    }
    this.scheduleSave()
  }

  private encrypt(key: string): string {
    if (!this.codec) {
      throw new Error('系统安全存储不可用，无法保存 API Key')
    }
    return this.codec.encrypt(key)
  }

  clearDetectedApps(): void {
    this.data.detectedApps = []
    this.scheduleSave()
  }

  touchApp(name: string): DetectedApp | null {
    const clean = name.trim()
    if (!clean) return null
    const now = Date.now()
    const existing = this.data.detectedApps.find((a) => a.name === clean)
    const shouldSave = !existing || now - existing.lastSeen >= 60_000
    if (existing) {
      existing.lastSeen = now
      existing.count += 1
    } else {
      this.data.detectedApps.push({ name: clean, lastSeen: now, count: 1 })
    }
    this.data.detectedApps.sort((a, b) => b.lastSeen - a.lastSeen)
    this.data.detectedApps = this.data.detectedApps.slice(0, 40)
    if (shouldSave) this.scheduleSave()
    return existing ?? this.data.detectedApps[0]
  }
}
