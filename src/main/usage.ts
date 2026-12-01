import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UsageRecord, UsageSummary } from '../shared/types.ts'
import { summarizeUsage } from './usageSummary.ts'
import { appendLine, generateId, writeFileAtomic } from './jsonStore.ts'
import { logError } from './logger.ts'

const MAX_RECORDS = 20000
const REWRITE_BATCH = 200

export class UsageStore {
  private file: string
  private records: UsageRecord[] = []
  private pendingDrops = 0
  private loadError = false

  constructor(dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'usage.jsonl')
    this.load()
  }

  private load(): void {
    this.records = []
    this.loadError = false
    if (!existsSync(this.file)) return
    try {
      const lines = readFileSync(this.file, 'utf8').split('\n')
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          this.records.push(JSON.parse(line) as UsageRecord)
        } catch {
          /* skip malformed line */
        }
      }
    } catch (error) {
      logError('usage:load', error)
      this.loadError = true
    }
    if (this.records.length > MAX_RECORDS) {
      this.records = this.records.slice(-MAX_RECORDS)
      if (this.rewrite()) this.pendingDrops = 0
    }
  }

  /**
   * 上次读取失败时重新读一次：用户点「重试」即可恢复，
   * 返回值表示本次读取是否仍然失败。
   */
  loadFailed(): boolean {
    if (!this.loadError) return false
    this.load()
    return this.loadError
  }

  add(rec: UsageRecord): void {
    this.records.push(rec)
    if (this.records.length > MAX_RECORDS) {
      this.pendingDrops += this.records.length - MAX_RECORDS
      this.records = this.records.slice(-MAX_RECORDS)
      if (this.pendingDrops >= REWRITE_BATCH && this.rewrite()) {
        this.pendingDrops = 0
        return
      }
    }
    try {
      appendLine(this.file, JSON.stringify(rec))
    } catch (error) {
      logError('usage:append', error)
    }
  }

  private rewrite(): boolean {
    try {
      writeFileAtomic(this.file, this.records.map((record) => JSON.stringify(record)).join('\n'))
      return true
    } catch (error) {
      logError('usage:write', error)
      return false
    }
  }

  newId(): string {
    return generateId()
  }

  summary(days = 14): UsageSummary {
    return summarizeUsage(this.records, { days })
  }

  clear(): void {
    this.records = []
    this.pendingDrops = 0
    try {
      writeFileSync(this.file, '', 'utf8')
    } catch (error) {
      logError('usage:clear', error)
    }
  }
}
