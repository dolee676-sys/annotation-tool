import type { ActiveAnnotation } from './panelState.ts'
import type { PanelInit } from '../shared/types.ts'

/**
 * 当前面板会话的唯一入口。annotationFlow 不再直接持有模块级 let，
 * 所有读写都经过这里，避免旧会话的 finally/回调清掉新会话。
 */
export class PanelSession {
  private active: ActiveAnnotation | null = null
  private pending: PanelInit | null = null

  getActive(): ActiveAnnotation | null {
    return this.active
  }

  setActive(next: ActiveAnnotation): void {
    this.active = next
  }

  clearIf(target: ActiveAnnotation): void {
    if (this.active === target) this.active = null
  }

  getPending(): PanelInit | null {
    return this.pending
  }

  setPending(next: PanelInit | null): void {
    this.pending = next
  }
}

export const panelSession = new PanelSession()
