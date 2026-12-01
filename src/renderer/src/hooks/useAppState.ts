import { useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AppState, SettingsPatch } from '../../../shared/types.ts'
import { setI18nLocale } from '../i18n.ts'
import { readableError } from '../logic/format.ts'

export type Tab =
  | 'home'
  | 'apps'
  | 'models'
  | 'prompt'
  | 'programming'
  | 'history'
  | 'favorites'
  | 'usage'
  | 'about'

export interface AppStateApi {
  state: AppState | null
  setState: Dispatch<SetStateAction<AppState | null>>
  patch: (next: SettingsPatch, note?: string) => Promise<void>
}

export function useAppState(
  flash: (message: string) => void,
  onNavigate: (nextTab: string) => void
): AppStateApi {
  const [state, setState] = useState<AppState | null>(null)

  useEffect(() => {
    if (state) setI18nLocale(state.locale)
  }, [state?.locale])

  useEffect(() => {
    let alive = true
    void (async () => {
      const next = await window.zhujie.getState()
      if (!alive) return
      setState(next)
    })()
    const offState = window.zhujie.on('state:changed', (next: AppState) => setState(next))
    const offNav = window.zhujie.on('settings:navigate', (nextTab: string) => onNavigate(nextTab))
    return () => {
      alive = false
      offState()
      offNav()
    }
  }, [onNavigate])

  const patch = async (next: SettingsPatch, note?: string): Promise<void> => {
    try {
      const updated = await window.zhujie.updateSettings(next)
      setState(updated)
      if (note) flash(note)
    } catch (error) {
      flash(readableError(error))
    }
  }

  return { state, setState, patch }
}