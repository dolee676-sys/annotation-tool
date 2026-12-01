import assert from 'node:assert/strict'
import test from 'node:test'
import { toggleFavorite, writeFavoriteTitle } from '../src/main/favoriteFlow.ts'
import type { FavoriteRecord, FavoriteToggleResult } from '../src/shared/types.ts'
import type { ActiveAnnotation } from '../src/main/panelState.ts'
import type { FavoriteStore } from '../src/main/favorites.ts'

function active(overrides: Partial<ActiveAnnotation> = {}): ActiveAnnotation {
  return {
    mode: 'ask',
    conversationId: 'c1',
    context: '上下文',
    text: '选中的文字',
    programName: 'app.exe',
    providerId: 'p',
    model: 'm',
    depth: 'standard',
    domain: 'general',
    runId: 1,
    started: true,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    fullCheck: false,
    pinned: false,
    focusedOnce: true,
    panelOpenedAt: 1,
    contextPending: false,
    turns: [
      {
        id: 't1',
        question: '第一问',
        answer: '第一答',
        providerName: '服务商',
        model: 'm',
        totalTokens: 10,
        cost: 0
      }
    ],
    controller: null,
    diagnosisController: null,
    ...overrides
  }
}

function store(overrides: Partial<FavoriteStore> = {}): FavoriteStore {
  const items: FavoriteRecord[] = []
  return {
    newId: () => 'fav-1',
    findByTurnId: (turnId: string) => items.find((item) => item.turnId === turnId),
    add: (item: FavoriteRecord) => {
      items.push(item)
      return true
    },
    remove: () => true,
    setTitle: (id: string, title: string) => {
      const item = items.find((entry) => entry.id === id)
      if (item) item.title = title
      return Boolean(item)
    },
    ...overrides
  } as unknown as FavoriteStore
}

test('收藏最后一条回答并生成完整对话快照和本地标题', () => {
  const events: string[] = []
  const favorites = store()
  const result: FavoriteToggleResult = toggleFavorite(active(), {
    favorites,
    notifyChanged: () => events.push('changed'),
    mt: (key) => key
  })
  assert.equal(result.ok, true)
  assert.equal(result.favorited, true)
  assert.equal(result.id, 'fav-1')
  const saved = favorites.findByTurnId('t1')
  assert.ok(saved)
  assert.equal(saved?.question, '第一问')
  assert.equal(saved?.title, '第一问')
  assert.equal(saved?.thread?.length, 1)
  assert.deepEqual(events, ['changed'])
})

test('再次收藏同一轮会取消收藏，写入失败时保留收藏状态', () => {
  const favorites = store({
    findByTurnId: () =>
      ({
        id: 'fav-1',
        turnId: 't1',
        ts: 1,
        mode: 'ask',
        programName: 'app.exe',
        providerName: '服务商',
        model: 'm',
        text: '选中',
        answer: '答',
        totalTokens: 1,
        cost: 0
      }) as FavoriteRecord
  })
  const removed = toggleFavorite(active(), {
    favorites,
    notifyChanged: () => {},
    mt: (key) => key
  })
  assert.equal(removed.ok, true)
  assert.equal(removed.favorited, false)

  const failing = toggleFavorite(active(), {
    favorites: store({ findByTurnId: () => ({ id: 'fav-1' }) as FavoriteRecord, remove: () => false }),
    notifyChanged: () => {},
    mt: (key) => key
  })
  assert.equal(failing.ok, false)
  assert.equal(failing.favorited, true)
})

test('回答未完成或没有轮次时不写入收藏', () => {
  const deps = { favorites: store(), notifyChanged: () => {}, mt: (key: string) => key }
  assert.equal(toggleFavorite(null, deps).ok, false)
  assert.equal(toggleFavorite(active({ pending: true }), deps).ok, false)
  assert.equal(toggleFavorite(active({ turns: [] }), deps).ok, false)
})

test('收藏标题截到 28 字且无内容时不写入', () => {
  const titles: string[] = []
  const favorites = store({
    setTitle: (id: string, title: string) => {
      titles.push(`${id}:${title}`)
      return true
    }
  })
  writeFavoriteTitle(
    {
      id: 'fav-1',
      question: '问'.repeat(40)
    } as FavoriteRecord,
    { favorites, notifyChanged: () => {} }
  )
  assert.equal(titles[0], `fav-1:${'问'.repeat(28)}`)
  writeFavoriteTitle({ id: 'fav-1', text: '   ' } as FavoriteRecord, {
    favorites,
    notifyChanged: () => {}
  })
  assert.equal(titles.length, 1)
})
