import type { FavoriteRecord, FavoriteToggleResult } from '../shared/types.ts'
import { buildFavoriteThread } from './annotationFlowLogic.ts'
import type { ActiveAnnotation } from './panelState.ts'
import type { FavoriteStore } from './favorites.ts'

export interface FavoriteFlowDeps {
  favorites: FavoriteStore
  notifyChanged: () => void
  mt: (key: string) => string
}

export function toggleFavorite(
  a: ActiveAnnotation | null,
  deps: FavoriteFlowDeps
): FavoriteToggleResult {
  if (!a) return { ok: false, favorited: false, error: deps.mt('没有打开的面板') }
  if (a.pending) return { ok: false, favorited: false, error: deps.mt('回答还没完成') }
  const turn = a.turns[a.turns.length - 1]
  if (!turn) return { ok: false, favorited: false, error: deps.mt('还没有可收藏的回答') }

  const existing = deps.favorites.findByTurnId(turn.id)
  if (existing) {
    if (!deps.favorites.remove(existing.id)) {
      return {
        ok: false,
        favorited: true,
        id: existing.id,
        error: deps.mt('收藏写入磁盘失败，请检查磁盘空间。')
      }
    }
    deps.notifyChanged()
    return { ok: true, favorited: false, id: existing.id }
  }

  const item: FavoriteRecord = {
    id: deps.favorites.newId(),
    turnId: turn.id,
    ts: Date.now(),
    mode: turn.question ? 'ask' : a.mode,
    programName: a.programName,
    providerName: turn.providerName,
    model: turn.model,
    text: a.text,
    question: turn.question,
    answer: turn.answer,
    thread: buildFavoriteThread(a.turns, a.text),
    contextChars: a.context?.length ?? 0,
    depth: a.depth,
    domain: a.domain,
    totalTokens: turn.totalTokens,
    cost: turn.cost
  }
  if (!deps.favorites.add(item)) {
    return { ok: false, favorited: false, error: deps.mt('收藏写入磁盘失败，请检查磁盘空间。') }
  }
  writeFavoriteTitle(item, deps)
  return { ok: true, favorited: true, id: item.id }
}

export function writeFavoriteTitle(
  item: FavoriteRecord,
  deps: Pick<FavoriteFlowDeps, 'favorites' | 'notifyChanged'>
): void {
  const source = (item.question || item.text || '').replace(/\s+/g, ' ').trim()
  if (!source) return
  const title = source.slice(0, 28)
  if (deps.favorites.setTitle(item.id, title)) deps.notifyChanged()
}
