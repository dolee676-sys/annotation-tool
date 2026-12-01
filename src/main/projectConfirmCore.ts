import { isLocalBaseUrl } from './ai.ts'
import type { StoredProvider } from './settings.ts'

export interface CloudPrompt {
  name: string
  baseUrl: string
  mt: (key: string, params?: Record<string, string | number>) => string
}

export function createCloudGate(prompt: (input: CloudPrompt) => Promise<boolean>) {
  const confirmed = new Set<string>()
  return async (
    provider: StoredProvider | undefined,
    mt: (key: string, params?: Record<string, string | number>) => string
  ): Promise<boolean> => {
    if (!provider || isLocalBaseUrl(provider.baseUrl)) return true
    const key = `${provider.id}|${provider.baseUrl}`
    if (confirmed.has(key)) return true
    if (!(await prompt({ name: provider.name, baseUrl: provider.baseUrl, mt }))) return false
    confirmed.add(key)
    return true
  }
}
