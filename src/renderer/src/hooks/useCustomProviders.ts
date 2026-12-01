import { useState } from 'react'
import type { AppState, ProviderKind } from '../../../shared/types.ts'
import { t } from '../i18n.ts'
import { readableError } from '../logic/format.ts'
import type { TestState } from '../components/ProviderCard.tsx'

export interface ProviderEditorState {
  id?: string
  name: string
  kind: ProviderKind
  baseUrl: string
  apiKey: string
  priceIn: number
  priceOut: number
}

export function useCustomProviders(
  setState: (next: AppState) => void,
  flash: (message: string) => void
) {
  const [tests, setTests] = useState<Record<string, TestState>>({})
  const [editor, setEditor] = useState<ProviderEditorState | null>(null)
  const [savingProvider, setSavingProvider] = useState(false)

  const saveProvider = async (): Promise<void> => {
    if (!editor) return
    if (!editor.baseUrl.trim()) {
      flash(t('请填写 Base URL'))
      return
    }
    setSavingProvider(true)
    try {
      const payload = {
        id: editor.id,
        name: editor.name || t('自定义服务'),
        kind: editor.kind,
        baseUrl: editor.baseUrl,
        apiKey: editor.apiKey.trim() ? editor.apiKey.trim() : undefined,
        priceIn: editor.priceIn,
        priceOut: editor.priceOut
      }
      const updated = await window.zhujie.saveProvider(payload)
      setState(updated)
      setEditor(null)
      flash(t('模型服务已保存'))
    } catch (error) {
      flash(readableError(error))
    } finally {
      setSavingProvider(false)
    }
  }

  const testProvider = async (id: string): Promise<void> => {
    setTests((prev) => ({ ...prev, [id]: { loading: true } }))
    try {
      const result = await window.zhujie.testProvider(id)
      setTests((prev) => ({
        ...prev,
        [id]: { ok: result.ok, error: result.error, models: result.models.length }
      }))
      if (result.ok) {
        setState(await window.zhujie.getState())
        flash(t('连接成功，发现 {count} 个模型', { count: result.models.length }))
      }
    } catch (error) {
      const message = readableError(error)
      setTests((prev) => ({ ...prev, [id]: { ok: false, error: message } }))
      flash(message)
    }
  }

  return { tests, editor, setEditor, savingProvider, saveProvider, testProvider }
}
