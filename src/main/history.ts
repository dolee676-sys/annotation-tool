import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HISTORY_LIMIT, type HistoryRecord, type HistorySummary } from '../shared/types.ts'
import { appendLine, generateId, writeFileAtomic } from './jsonStore.ts'
import { logError } from './logger.ts'

const MAX_SUMMARIES = 50
export const HISTORY_REWRITE_BATCH = 25

export class HistoryStore {
  private file: string
  private summaryFile: string
  private records: HistoryRecord[] = []
  private summaries: HistorySummary[] = []
  private pendingDrops = 0
  private loadError = false

  constructor(dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, 'history.jsonl')
    this.summaryFile = join(dir, 'history-summaries.json')
    this.load()
  }

  private load(): void {
    this.loadError = false
    const records = readRecords(this.file)
    const summaries = readSummaries(this.summaryFile)
    this.records = records.items
    this.summaries = summaries.items
    if (records.failed || summaries.failed) this.loadError = true
    if (this.records.length > HISTORY_LIMIT) {
      this.records = this.records.slice(-HISTORY_LIMIT)
      if (this.rewriteRecords()) this.pendingDrops = 0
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

  newId(): string {
    return generateId()
  }

  add(record: HistoryRecord): boolean {
    this.records.push(record)
    if (this.records.length > HISTORY_LIMIT) {
      this.pendingDrops += this.records.length - HISTORY_LIMIT
      this.records = this.records.slice(-HISTORY_LIMIT)
      if (this.pendingDrops >= HISTORY_REWRITE_BATCH && this.rewriteRecords()) {
        this.pendingDrops = 0
        return true
      }
    }
    try {
      appendLine(this.file, JSON.stringify(record))
      return true
    } catch (error) {
      logError('history:append', error)
      return this.rewriteRecords()
    }
  }

  list(limit = HISTORY_LIMIT): HistoryRecord[] {
    return this.records.slice(-limit).reverse()
  }

  all(): HistoryRecord[] {
    return [...this.records]
  }

  get(id: string): HistoryRecord | undefined {
    return this.records.find((record) => record.id === id)
  }

  remove(id: string): boolean {
    return this.removeMany(new Set([id]))
  }

  removeMany(ids: Set<string>): boolean {
    if (ids.size === 0) return true
    const previous = this.records
    this.records = this.records.filter((record) => !ids.has(record.id))
    if (this.rewriteRecords()) {
      this.pendingDrops = 0
      return true
    }
    this.records = previous
    return false
  }

  listSummaries(): HistorySummary[] {
    return [...this.summaries].reverse()
  }

  addSummary(summary: HistorySummary): boolean {
    const previous = this.summaries
    const next = [...this.summaries, summary]
    this.summaries = next.length > MAX_SUMMARIES ? next.slice(-MAX_SUMMARIES) : next
    if (this.rewriteSummaries()) return true
    this.summaries = previous
    return false
  }

  commitCompression(summary: HistorySummary, ids: Set<string>): boolean {
    if (ids.size === 0) return false
    const previousSummaries = this.summaries
    const previousRecords = this.records
    const next = [...this.summaries, summary]
    this.summaries = next.length > MAX_SUMMARIES ? next.slice(-MAX_SUMMARIES) : next
    if (!this.rewriteSummaries()) {
      this.summaries = previousSummaries
      return false
    }

    this.records = this.records.filter((record) => !ids.has(record.id))
    if (!this.rewriteRecords()) {
      this.records = previousRecords
      this.summaries = previousSummaries
      this.rewriteSummaries()
      return false
    }
    this.pendingDrops = 0
    return true
  }

  clear(): boolean {
    const previousRecords = this.records
    const previousSummaries = this.summaries
    this.records = []
    this.summaries = []
    this.pendingDrops = 0
    const recordsOk = this.rewriteRecords()
    const summariesOk = this.rewriteSummaries()
    if (recordsOk && summariesOk) return true
    this.records = previousRecords
    this.summaries = previousSummaries
    this.rewriteRecords()
    this.rewriteSummaries()
    return false
  }

  private rewriteRecords(): boolean {
    return writeAtomic(this.file, this.records.map((record) => JSON.stringify(record)).join('\n'))
  }

  private rewriteSummaries(): boolean {
    return writeAtomic(this.summaryFile, JSON.stringify(this.summaries, null, 2))
  }
}

function readRecords(file: string): { items: HistoryRecord[]; failed: boolean } {
  if (!existsSync(file)) return { items: [], failed: false }
  const records: HistoryRecord[] = []
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        records.push(JSON.parse(line) as HistoryRecord)
      } catch {
        /* skip malformed line */
      }
    }
  } catch (error) {
    logError('history:load', error)
    return { items: [], failed: true }
  }
  return { items: records, failed: false }
}

function readSummaries(file: string): { items: HistorySummary[]; failed: boolean } {
  if (!existsSync(file)) return { items: [], failed: false }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return { items: Array.isArray(parsed) ? (parsed as HistorySummary[]) : [], failed: false }
  } catch (error) {
    logError('history:summaries', error)
    return { items: [], failed: true }
  }
}

function writeAtomic(file: string, content: string): boolean {
  try {
    writeFileAtomic(file, content)
    return true
  } catch (error) {
    logError('history:write', error)
    return false
  }
}
