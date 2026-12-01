import { useCallback, useEffect, useState } from 'react'
import type { AppState } from '../../../shared/types.ts'
import { PROVIDER_PRESETS, presetById, presetName } from '../../../shared/presets.ts'
import { modelDisplayName } from '../../../shared/modelCatalog.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'

export function usePresetSetup(
  state: AppState,
  setState: (next: AppState) => void,
  flash: (message: string) => void
) {
  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [presetInitialized, setPresetInitialized] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [presetBusy, setPresetBusy] = useState(false)
  const [presetNotice, setPresetNotice] = useState<{ ok: boolean; message: string } | null>(null)

  const selectPreset = useCallback((presetId: string, source: AppState) => {
    const preset = presetById(presetId)
    const provider = source.providers.find((item) => (item.presetId ?? item.id) === presetId)
    setSelectedPresetId(presetId)
    setKeyDraft('')
    setPresetNotice(null)
    const preferred =
      provider && provider.id === source.settings.defaultProviderId && source.settings.defaultModel
        ? source.settings.defaultModel
        : provider?.models[0] ?? preset?.models[0] ?? ''
    setModelDraft(preferred)
  }, [])

  useEffect(() => {
    if (!state || presetInitialized) return
    const current = state.providers.find((provider) => provider.id === state.settings.defaultProviderId)
    const currentPresetId = current?.presetId ?? current?.id ?? ''
    const fallback = PROVIDER_PRESETS.find((preset) => preset.local === state.settings.localOnly)
    const pick = PROVIDER_PRESETS.some((preset) => preset.id === currentPresetId)
      ? currentPresetId
      : fallback?.id
    if (pick) selectPreset(pick, state)
    setPresetInitialized(true)
  }, [state, presetInitialized, selectPreset])

  const defaultModelKey = `${state.settings.defaultProviderId}::${state.settings.defaultModel}`

  // 面板里切换模型会写回默认设置；这里只跟随默认模型变化，避免覆盖尚未保存的选择。
  useEffect(() => {
    if (!state || !selectedPresetId) return
    const provider = state.providers.find((item) => item.id === state.settings.defaultProviderId)
    const presetId = provider?.presetId ?? provider?.id
    if (!presetId || !presetById(presetId)) return
    if (presetId !== selectedPresetId) {
      selectPreset(presetId, state)
      return
    }
    const next = state.settings.defaultModel
    if (next) setModelDraft((current) => (current === next ? current : next))
  }, [defaultModelKey, selectPreset])

  async function changeMode(local: boolean): Promise<void> {
    if (local === state.settings.localOnly) return
    let updated: AppState
    try {
      updated = await window.zhujie.updateSettings({ localOnly: local })
    } catch (error) {
      flash(readableError(error))
      return
    }
    setState(updated)
    const current = updated.providers.find(
      (provider) => provider.id === updated.settings.defaultProviderId
    )
    const currentPreset = presetById(current?.presetId ?? '')
    const pick =
      currentPreset && currentPreset.local === local
        ? currentPreset
        : PROVIDER_PRESETS.find((preset) => preset.local === local)
    if (pick) selectPreset(pick.id, updated)
    flash(
      local
        ? t('已切换：只用本机模型，不联网')
        : t('已切换：允许云端 AI，选中的文字会发出去')
    )
  }

  const activePreset = presetById(selectedPresetId)
  const activeProvider =
    state.providers.find((provider) => (provider.presetId ?? provider.id) === selectedPresetId) ?? null

  async function detectLocalModels(): Promise<void> {
    if (!activeProvider) return
    setPresetBusy(true)
    setPresetNotice(null)
    try {
      const result = await window.zhujie.testProvider(activeProvider.id)
      setState(await window.zhujie.getState())
      if (result.ok && result.models.length > 0) {
        setModelDraft(result.models[0])
        await savePresetSettings(result.models[0])
      } else {
        setPresetNotice({
          ok: false,
          message:
            result.error ?? t('没有检测到模型。请先启动 Ollama / LM Studio，并下载一个模型。')
        })
      }
    } finally {
      setPresetBusy(false)
    }
  }

  async function savePresetSettings(modelOverride?: string): Promise<void> {
    if (!activePreset || !activeProvider) return
    const model = (modelOverride ?? modelDraft).trim()
    if (!activePreset.local && !keyDraft.trim() && !activeProvider.hasKey) {
      setPresetNotice({ ok: false, message: t('请先填入 API Key。') })
      return
    }
    if (!model) {
      if (activePreset.local) {
        await detectLocalModels()
        return
      }
      setPresetNotice({ ok: false, message: t('请选择一个模型。') })
      return
    }
    setPresetBusy(true)
    setPresetNotice(null)
    try {
      await window.zhujie.saveProvider({
        id: activeProvider.id,
        name: activePreset.name,
        kind: activePreset.kind,
        baseUrl: activePreset.baseUrl,
        apiKey: keyDraft.trim() ? keyDraft.trim() : undefined,
        model
      })
      let updated = await window.zhujie.updateSettings({
        defaultProviderId: activeProvider.id,
        defaultModel: model,
        localOnly: activePreset.local
      })
      setState(updated)
      setKeyDraft('')
      const result = await window.zhujie.testProvider(activeProvider.id)
      updated = await window.zhujie.getState()
      setState(updated)
      if (result.ok) {
        setPresetNotice({
          ok: true,
          message: t('已启用 {name} · {model}。连接正常，发现 {count} 个模型。', {
            name: presetName(activePreset, state.locale),
            model: modelDisplayName(activePreset.id, model),
            count: result.models.length
          })
        })
      } else {
        setPresetNotice({
          ok: false,
          message: t('已保存，但连接测试失败：{error}', {
            error: result.error ?? t('未知错误')
          })
        })
      }
    } catch (error) {
      setPresetNotice({
        ok: false,
        message: readableError(error)
      })
    } finally {
      setPresetBusy(false)
    }
  }

  return {
    selectedPresetId,
    selectPreset,
    keyDraft,
    setKeyDraft,
    modelDraft,
    setModelDraft,
    presetBusy,
    presetNotice,
    activePreset,
    activeProvider,
    changeMode,
    detectLocalModels,
    savePresetSettings
  }
}
