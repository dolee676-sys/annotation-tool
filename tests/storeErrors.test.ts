import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FavoriteStore } from '../src/main/favorites.ts'
import { HistoryStore } from '../src/main/history.ts'
import { UsageStore } from '../src/main/usage.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhujie-store-errors-'))
}

test('收藏文件损坏时上报读取失败，修复后重试可恢复', () => {
  const dir = tempDir()
  try {
    writeFileSync(join(dir, 'favorites.json'), '{}', 'utf8')
    const store = new FavoriteStore(dir)
    assert.equal(store.list().length, 0)
    assert.equal(store.loadFailed(), true)
    writeFileSync(join(dir, 'favorites.json'), '[]', 'utf8')
    assert.equal(store.loadFailed(), false)
    assert.deepEqual(store.list(), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('收藏文件读不了时上报读取失败，而不是伪装成空收藏', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'favorites.json'))
    const store = new FavoriteStore(dir)
    assert.equal(store.loadFailed(), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('用量文件读不了时上报读取失败，坏行不影响其余记录', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'usage.jsonl'))
    const brokenStore = new UsageStore(dir)
    assert.equal(brokenStore.loadFailed(), true)
    assert.equal(brokenStore.summary().total.requests, 0)
    rmSync(join(dir, 'usage.jsonl'), { recursive: true, force: true })
    writeFileSync(
      join(dir, 'usage.jsonl'),
      `${JSON.stringify({ id: 'a', ts: Date.now(), totalTokens: 1 })}\n{坏行\n`,
      'utf8'
    )
    const store = new UsageStore(dir)
    assert.equal(store.loadFailed(), false)
    assert.equal(store.summary().total.requests, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('历史文件读不了时上报读取失败，修复后重试可恢复', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'history.jsonl'))
    const store = new HistoryStore(dir)
    assert.equal(store.loadFailed(), true)
    assert.equal(store.list().length, 0)
    rmSync(join(dir, 'history.jsonl'), { recursive: true, force: true })
    writeFileSync(join(dir, 'history.jsonl'), '', 'utf8')
    assert.equal(store.loadFailed(), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('历史压缩摘要损坏时上报读取失败', () => {
  const dir = tempDir()
  try {
    writeFileSync(join(dir, 'history.jsonl'), '', 'utf8')
    writeFileSync(join(dir, 'history-summaries.json'), '{', 'utf8')
    const store = new HistoryStore(dir)
    assert.equal(store.loadFailed(), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
