import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { HistoryStore } from '../src/main/history.ts'
import { FavoriteStore } from '../src/main/favorites.ts'
import { UsageStore } from '../src/main/usage.ts'
import type { FavoriteRecord, HistoryRecord, UsageRecord } from '../src/shared/types.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhujie-write-fail-'))
}

const historyRecord: HistoryRecord = {
  id: 'h1',
  conversationId: 'c1',
  ts: 1,
  mode: 'annotate',
  programName: 'app.exe',
  providerName: '服务商',
  model: 'm',
  text: '选中',
  answer: '回答',
  totalTokens: 1,
  cost: 0,
  ok: true
}

const favoriteRecord: FavoriteRecord = {
  id: 'f1',
  turnId: 't1',
  ts: 1,
  mode: 'annotate',
  programName: 'app.exe',
  providerName: '服务商',
  model: 'm',
  text: '选中',
  answer: '回答',
  totalTokens: 1,
  cost: 0
}

const usageRecord: UsageRecord = {
  id: 'u1',
  ts: Date.now(),
  programName: 'app.exe',
  providerId: 'p',
  providerName: '服务商',
  model: 'm',
  chars: 1,
  contextChars: 0,
  promptTokens: 1,
  completionTokens: 1,
  totalTokens: 2,
  estimated: false,
  cost: 0,
  latencyMs: 1,
  ok: true
}

test('历史追加写入失败时返回 false 但保留内存记录', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'history.jsonl'))
    const store = new HistoryStore(dir)
    assert.equal(store.add(historyRecord), false)
    assert.equal(store.list().length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('收藏写入失败时回滚内存并返回 false', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'favorites.json'))
    const store = new FavoriteStore(dir)
    assert.equal(store.add(favoriteRecord), false)
    assert.equal(store.list().length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('用量追加写入失败不抛错，记录保留在内存', () => {
  const dir = tempDir()
  try {
    mkdirSync(join(dir, 'usage.jsonl'))
    const store = new UsageStore(dir)
    assert.doesNotThrow(() => store.add(usageRecord))
    assert.equal(store.summary().total.requests, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
