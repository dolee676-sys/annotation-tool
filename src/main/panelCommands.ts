import type { AnswerDepth, DomainMode, PanelInit } from '../shared/types.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import { contextForDepth, isAnswerDepth, isDomainMode, type ActiveAnnotation } from './panelState.ts'

export interface PanelCommandDeps {
  getActive: () => ActiveAnnotation | null
  getPending: () => PanelInit | null
  settings: SettingsStore
  windows: WindowManager
  broadcast: () => void
}

export function setPanelLightCheck(deps: PanelCommandDeps, enabled: boolean): boolean {
  const a = deps.getActive()
  if (!a || a.domain !== 'programming' || a.diagnosing || typeof enabled !== 'boolean') return false
  if (enabled && a.fullCheck) {
    a.fullCheck = false
    deps.windows.sendPanel('panel:diagnosis-option', { enabled: false })
    const pending = deps.getPending()
    if (pending) pending.fullProjectDiagnosis = false
  }
  a.lightCheck = enabled
  const pending = deps.getPending()
  if (pending) pending.lightCheck = enabled
  deps.windows.sendPanel('panel:light-check-option', { enabled })
  return true
}

export function setPanelDepth(deps: PanelCommandDeps, depth: AnswerDepth): boolean {
  const a = deps.getActive()
  if (!a || a.pending || a.diagnosing) return false
  if (!isAnswerDepth(depth)) return false
  a.depth = depth
  a.controller?.abort()
  if (a.contextFull) {
    a.context = contextForDepth(a.contextFull, a.text, a.depth, deps.settings.get().contextChars)
  }
  const s = deps.settings.get()
  deps.windows.sendPanel('panel:depth', { depth: a.depth })
  deps.windows.sendPanel('panel:context', {
    contextChars: a.context?.length ?? 0,
    contextEnabled: s.useContext,
    contextPending: a.contextPending
  })
  const pending = deps.getPending()
  if (pending) {
    pending.depth = a.depth
    pending.contextChars = a.context?.length ?? 0
    pending.contextPending = a.contextPending
  }
  return true
}

export function setPanelDomain(deps: PanelCommandDeps, domain: DomainMode): boolean {
  const a = deps.getActive()
  if (!a || a.pending || a.diagnosing) return false
  if (!isDomainMode(domain)) return false
  if (a.domain === domain) return true
  a.domain = domain
  a.controller?.abort()
  const hadFull = a.fullCheck
  const pending = deps.getPending()
  if (domain === 'general') {
    a.lightCheck = false
    a.fullCheck = false
    deps.windows.sendPanel('panel:light-check-option', { enabled: false })
    if (pending) pending.lightCheck = false
    if (hadFull) {
      deps.windows.sendPanel('panel:diagnosis-option', { enabled: false })
      if (pending) pending.fullProjectDiagnosis = false
    }
  }
  deps.settings.update({ domainMode: domain })
  deps.broadcast()
  deps.windows.sendPanel('panel:domain', { domain })
  if (pending) pending.domain = domain
  return true
}

export function setPanelFullDiagnosis(deps: PanelCommandDeps, enabled: boolean): boolean {
  const a = deps.getActive()
  if (!a || a.domain !== 'programming' || a.diagnosing || typeof enabled !== 'boolean') return false
  a.fullCheck = enabled
  const pending = deps.getPending()
  if (enabled) {
    a.lightCheck = false
    deps.windows.sendPanel('panel:light-check-option', { enabled: false })
    if (pending) pending.lightCheck = false
  }
  deps.windows.sendPanel('panel:diagnosis-option', { enabled })
  if (pending) pending.fullProjectDiagnosis = enabled
  return true
}
