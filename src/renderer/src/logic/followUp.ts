export interface RetryCard {
  id: number
}

/**
 * 只有重试最后一张卡时才允许原地替换；旧卡重试必须作为新的一轮追加，
 * 否则会把最后一张问答整个覆盖掉。
 */
export function shouldReplaceLastCard(cards: RetryCard[], id: number): boolean {
  return cards.length > 0 && cards[cards.length - 1].id === id
}

/** 重试被拒时把旧卡放回原位置，位置越界则追加到末尾。 */
export function insertCardAt<T>(cards: T[], index: number, item: T): T[] {
  const next = [...cards]
  next.splice(Math.max(0, Math.min(index, next.length)), 0, item)
  return next
}
