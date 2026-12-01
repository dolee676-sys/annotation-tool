import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { appendLine, generateId, writeFileAtomic } from '../src/main/jsonStore.ts'
import { configureLogger, logError } from '../src/main/logger.ts'

test('原子写入会替换旧文件并清理临时文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhujie-persist-test-'))
  try {
    const file = join(dir, 'data.json')
    writeFileSync(file, 'old', 'utf8')
    writeFileAtomic(file, 'new')
    assert.equal(readFileSync(file, 'utf8'), 'new')
    assert.deepEqual(readdirSync(dir), ['data.json'])
    appendLine(join(dir, 'lines.jsonl'), '{"a":1}')
    assert.equal(readFileSync(join(dir, 'lines.jsonl'), 'utf8'), '{"a":1}\n')
    assert.match(generateId(), /^[a-z0-9]+-[a-z0-9]+$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('错误日志写入 userData/logs/main.log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhujie-log-test-'))
  try {
    configureLogger(dir)
    logError('test', new Error('boom'))
    const log = readFileSync(join(dir, 'logs', 'main.log'), 'utf8')
    assert.match(log, /\[test\]/)
    assert.match(log, /boom/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
