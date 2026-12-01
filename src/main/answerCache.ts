import { createHash } from 'node:crypto'
import type { ChatResult } from './ai.ts'

interface CacheEntry {
  at: number
  result: ChatResult
}

export class AnswerCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly ttlMs: number
  private readonly maxEntries: number

  constructor(ttlMs = 30 * 60 * 1000, maxEntries = 100) {
    this.ttlMs = ttlMs
    this.maxEntries = maxEntries
  }

  key(parts: string[]): string {
    return createHash('sha1').update(parts.join('\u0000')).digest('hex')
  }

  get(key: string): ChatResult | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (Date.now() - entry.at > this.ttlMs) {
      this.entries.delete(key)
      return null
    }
    return entry.result
  }

  set(key: string, result: ChatResult): void {
    this.entries.delete(key)
    this.entries.set(key, { at: Date.now(), result })
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest) this.entries.delete(oldest)
    }
  }

  clear(): void {
    this.entries.clear()
  }
}
