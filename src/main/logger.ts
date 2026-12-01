import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_LOG_BYTES = 1024 * 1024

let logDir = ''

export function configureLogger(userDataDir: string): void {
  try {
    logDir = join(userDataDir, 'logs')
    mkdirSync(logDir, { recursive: true })
  } catch {
    logDir = ''
  }
}

export function logError(scope: string, error: unknown): void {
  console.error(`[${scope}]`, error)
  if (!logDir) return
  const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)
  try {
    const file = join(logDir, 'main.log')
    try {
      if (statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.1`)
    } catch {
      /* 首次写入 */
    }
    appendFileSync(file, `${new Date().toISOString()} [${scope}] ${detail}\n`, 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}
