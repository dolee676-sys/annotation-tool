import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { UsageSummary } from '../../../shared/types.ts'
import { readableError } from '../logic/format.ts'
import type { Tab } from './useAppState.ts'

export interface UsageApi {
  usage: UsageSummary | null
  usageError: string
  setUsage: Dispatch<SetStateAction<UsageSummary | null>>
  refreshUsage: () => Promise<void>
}

export function useUsage(tab: Tab, tabRef: MutableRefObject<Tab>): UsageApi {
  const [usage, setUsage] = useState<UsageSummary | null>(null)
  const [usageError, setUsageError] = useState('')
  const usageDirty = useRef(false)

  const refreshUsage = useCallback(async () => {
    try {
      setUsage(await window.zhujie.getUsage())
      setUsageError('')
    } catch (error) {
      setUsageError(readableError(error))
    }
  }, [])

  useEffect(() => {
    void refreshUsage()
  }, [refreshUsage])

  useEffect(
    () =>
      window.zhujie.on('usage:changed', () => {
        if (tabRef.current === 'usage' && !document.hidden) void refreshUsage()
        else usageDirty.current = true
      }),
    [refreshUsage]
  )

  useEffect(() => {
    if (tab === 'usage' && usageDirty.current) {
      usageDirty.current = false
      void refreshUsage()
    }
  }, [tab, refreshUsage])

  return { usage, usageError, setUsage, refreshUsage }
}