import type { PanelInit, PanelMode, PanelModelOption } from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import type { SelectionContext } from './context.ts'
import type { ActiveAnnotation } from './panelState.ts'
import { panelSession } from './panelSession.ts'
import { contextForDepth } from './panelState.ts'
import { matchesSelectedContext, normalizeForMatch } from './annotationContextLogic.ts'

const DEEP_CONTEXT_CHARS = 900

export interface ContextLogEntry {
  program: string
  title: string
  ok: boolean
  chars: number
  method: string
  error: string
}

export interface OpenAnnotationSelection {
  text: string
  programName: string
  anchor: { x: number; y: number }
  contextPoint: { x: number; y: number }
  preferAbove: boolean
}

export interface OpenAnnotationDeps {
  settings: SettingsStore
  windows: WindowManager
  uiLocale: () => Locale
  newConversationId: () => string
  isSelftest: boolean
  getActiveSelection: () => OpenAnnotationSelection | null
  hideChip: () => void
  buildModelOptions: (providerId: string, model: string) => PanelModelOption[]
  startAnnotation: () => Promise<void>
  toScreenPoint: (point: { x: number; y: number }) => { x: number; y: number }
  getWindowTitle: (point: { x: number; y: number }) => Promise<string>
  getSelectionContext: (
    chars: number,
    selected: string,
    point: { x: number; y: number }
  ) => Promise<SelectionContext>
  readIdeContext: (
    programName: string,
    windowTitle: string,
    text: string,
    chars: number,
    extraRoots: string[]
  ) => Promise<{ text: string; path: string } | null>
  isIdeProgram: (programName: string) => boolean
  logContext: (entry: ContextLogEntry) => void
  sleep: (ms: number) => Promise<void>
}

export async function openAnnotationFromChipWith(
  deps: OpenAnnotationDeps,
  mode: PanelMode
): Promise<void> {
  const sel = deps.getActiveSelection()
  if (!sel) return
  const s = deps.settings.get()
  const provider =
    deps.settings.getProvider(s.defaultProviderId) ?? deps.settings.getProvider('ollama')
  if (!provider) {
    deps.windows.openSettings()
    deps.hideChip()
    return
  }
  const fallbackModel = provider.models[0] || ''
  const model = s.defaultModel || fallbackModel
  if (!model) {
    deps.windows.openSettings()
    deps.hideChip()
    return
  }

  const selectedForContext = normalizeForMatch(sel.text)
  const contextEligible = s.useContext && selectedForContext.length >= 1
  const fetchChars = Math.min(1000, Math.max(s.contextChars, DEEP_CONTEXT_CHARS))
  const ideFallback = contextEligible && deps.isIdeProgram(sel.programName)
  // 按应用自动切换：编辑器内默认编程模式，其余默认通用模式；关闭后沿用全局设置。
  const domain = s.autoDomainByApp
    ? deps.isIdeProgram(sel.programName)
      ? 'programming'
      : 'general'
    : s.domainMode

  const contextPromise: Promise<SelectionContext> | null = contextEligible
    ? ideFallback
      ? deps
          .getWindowTitle(deps.toScreenPoint(sel.contextPoint))
          .then((windowTitle) => ({
            ok: false as const,
            error: 'ide-file-fallback',
            windowTitle
          }))
      : deps.getSelectionContext(
          fetchChars,
          sel.text,
          deps.toScreenPoint(sel.contextPoint)
        )
    : null
  panelSession.getActive()?.controller?.abort()
  panelSession.getActive()?.diagnosisController?.abort()

  const annotation: ActiveAnnotation = {
    mode,
    conversationId: deps.newConversationId(),
    context: undefined,
    contextFull: undefined,
    text: sel.text,
    programName: sel.programName,
    providerId: provider.id,
    model,
    depth: s.answerDepth,
    domain,
    runId: 0,
    started: false,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    fullCheck: false,
    pinned: false,
    focusedOnce: false,
    panelOpenedAt: Date.now(),
    contextPending: Boolean(contextPromise),
    turns: [],
    controller: null,
    diagnosisController: null
  }
  panelSession.setActive(annotation)

  const init: PanelInit = {
    mode,
    locale: deps.uiLocale(),
    text: sel.text,
    programName: sel.programName,
    providerId: provider.id,
    providerName: provider.name,
    model,
    options: deps.buildModelOptions(provider.id, model),
    depth: s.answerDepth,
    domain,
    fullProjectDiagnosis: false,
    lightCheck: false,
    localOnly: s.localOnly,
    contextChars: 0,
    contextEnabled: contextEligible,
    contextPending: Boolean(contextPromise)
  }

  panelSession.setPending(init)
  const panel = deps.windows.openPanel(
    { x: sel.anchor.x, y: sel.anchor.y, preferAbove: sel.preferAbove },
    { deferFocus: Boolean(contextPromise) }
  )
  panel.on('closed', () => {
    if (panelSession.getActive() === annotation) {
      annotation.controller?.abort()
      annotation.diagnosisController?.abort()
      panelSession.clearIf(annotation)
    }
  })
  deps.hideChip()

  if (!contextPromise) {
    annotation.focusedOnce = true
    return
  }

  const result = await contextPromise.catch((error) => ({
    ok: false as const,
    error: error instanceof Error ? error.message : String(error),
    method: undefined,
    windowTitle: undefined
  }))
  if (panelSession.getActive() !== annotation) return

  let context: string | undefined
  if (result.ok && result.text && matchesSelectedContext(selectedForContext, result)) {
    context = result.text
  }
  if (!context && ideFallback) {
    const extraRoots = [deps.settings.get().currentProjectPath]
    const readIde = (): ReturnType<OpenAnnotationDeps['readIdeContext']> =>
      deps.readIdeContext(
        sel.programName,
        result.windowTitle ?? '',
        sel.text,
        fetchChars,
        extraRoots
      )
    let ideRead = await readIde()
    if (!ideRead) {
      deps.windows.bringPanelToFront()
      deps.windows.focusPanel()
      await deps.sleep(1200)
      if (panelSession.getActive() !== annotation) return
      ideRead = await readIde()
    }
    if (ideRead) {
      context = ideRead.text
      annotation.ideFilePath = ideRead.path
    }
  }
  if (panelSession.getActive() !== annotation) return
  const contextMethod = context ? result.method ?? 'ide-file' : result.method
  deps.logContext({
    program: sel.programName,
    title: result.windowTitle ?? '',
    ok: Boolean(context),
    chars: context?.length ?? 0,
    method: contextMethod ?? '',
    error: result.error ?? ''
  })
  if (deps.isSelftest) {
    console.log(
      '[selftest] context result',
      JSON.stringify({
        ok: result.ok,
        chars: context?.length ?? 0,
        method: contextMethod,
        error: result.error
      })
    )
  }

  annotation.contextFull = context
  annotation.context = context
    ? contextForDepth(context, annotation.text, annotation.depth, deps.settings.get().contextChars)
    : undefined
  annotation.contextPending = false
  deps.windows.bringPanelToFront()
  deps.windows.focusPanel()
  annotation.focusedOnce = true
  setTimeout(() => {
    if (panelSession.getActive() === annotation) deps.windows.focusPanel()
  }, 200)
  const contextPayload = {
    contextChars: annotation.context?.length ?? 0,
    contextEnabled: contextEligible,
    contextPending: false
  }
  const pending = panelSession.getPending()
  if (pending) {
    pending.contextChars = contextPayload.contextChars
    pending.contextEnabled = contextPayload.contextEnabled
    pending.contextPending = false
  }
  if (annotation.started) deps.windows.sendPanel('panel:context', contextPayload)
  if (annotation.started && annotation.mode === 'annotate' && annotation.runId === 0) {
    void deps.startAnnotation()
  }
}
