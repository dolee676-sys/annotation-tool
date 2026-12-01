import { app, BrowserWindow, screen } from 'electron'
import { runAnnotationPipeline } from './annotationPipeline.ts'
import { appendFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getForegroundWindowTitle, getSelectionContext } from './context.ts'
import {
  hasRequiredProjectBlock,
  shouldLoadProjectContext
} from './annotationFlowLogic.ts'
import { toggleFavorite, writeFavoriteTitle } from './favoriteFlow.ts'
import { isIdeProgram, readIdeFileContext } from './ideContext.ts'
import { programmingSystemPrompt } from './prompt.ts'
import { buildAnnotateMessages, buildAskMessages } from './annotationMessages.ts'
import { openAnnotationFromChipWith } from './annotationOpenFlow.ts'
import { toDipPoint, type Point } from './selection.ts'
import { isPointInside } from './selectionGeometry.ts'
import {
  currentChipShowId,
  getActiveSelection,
  handleSelection,
  hideChip,
  initSelectionFlow
} from './selectionFlow.ts'
export { handleSelection, hideChip } from './selectionFlow.ts'
import { buildModelOptions as buildModelOptionsFrom } from './modelOptions.ts'
import { panelSession } from './panelSession.ts'
import { AnswerCache } from './answerCache.ts'
import {
  programmingProjectBlock as programmingProjectBlockFrom,
  type ProjectFlowDeps
} from './projectFlow.ts'
import { confirmCloudDiagnosis } from './projectConfirm.ts'
import {
  buildPanelReset,
  contextForDepth,
  resetAnnotationTurns,
  type ActiveAnnotation,
  type ConversationTurn
} from './panelState.ts'
import {
  setPanelDepth as applyPanelDepth,
  setPanelDomain as applyPanelDomain,
  setPanelFullDiagnosis as applyPanelFullDiagnosis,
  setPanelLightCheck as applyPanelLightCheck,
  type PanelCommandDeps
} from './panelCommands.ts'
import type { SettingsStore } from './settings.ts'
import type { HistoryStore } from './history.ts'
import type { UsageStore } from './usage.ts'
import type { FavoriteStore } from './favorites.ts'
import type { WindowManager } from './windows.ts'
import { resolveAnswerLocale, translate, type Locale } from '../shared/i18n.ts'
import type {
  AnswerDepth,
  DomainMode,
  FavoriteRecord,
  FavoriteToggleResult,
  HistoryRecord,
  PanelInit,
  PanelMode,
  PanelModelOption
} from '../shared/types.ts'

const isSelftest = process.argv.includes('--selftest')
const DEEP_CONTEXT_CHARS = 900

export interface FlowDeps {
  settings: SettingsStore
  usage: UsageStore
  history: HistoryStore
  favorites: FavoriteStore
  windows: WindowManager
  uiLocale: () => Locale
  broadcastState: () => void
}

let settings: SettingsStore
let usage: UsageStore
let history: HistoryStore
let favorites: FavoriteStore
let windows: WindowManager
let uiLocaleFn: () => Locale = () => 'zh-CN'
let broadcastStateFn: () => void = () => {}

export function initAnnotationFlow(deps: FlowDeps): void {
  settings = deps.settings
  usage = deps.usage
  history = deps.history
  favorites = deps.favorites
  windows = deps.windows
  uiLocaleFn = deps.uiLocale
  broadcastStateFn = deps.broadcastState
  initSelectionFlow({
    settings: deps.settings,
    windows: deps.windows,
    broadcast: deps.broadcastState,
    screen,
    toDip: toDipPoint,
    debug: (data) => {
      if (process.env.ZHUJIE_DEBUG_SELECTION !== '1') return
      try {
        appendFileSync(
          join(app.getPath('userData'), 'selection-debug.log'),
          `${JSON.stringify({ ts: Date.now(), ...data })}\n`,
          'utf8'
        )
      } catch {
        /* diagnostics only */
      }
    }
  })
}

function uiLocale(): Locale {
  return uiLocaleFn()
}

function mt(key: string, params?: Record<string, string | number>): string {
  return translate(uiLocale(), key, params)
}

let selftestResolve: (() => void) | null = null
const answerCache = new AnswerCache()

function buildModelOptions(currentProviderId: string, currentModel: string): PanelModelOption[] {
  return buildModelOptionsFrom(
    settings.getProvidersView(),
    settings.getProvider(currentProviderId),
    currentProviderId,
    currentModel
  )
}

function toScreenPoint(point: Point): Point {
  if (process.platform !== 'win32') return point
  const anyScreen = screen as unknown as {
    dipToScreenPoint?: (p: Point) => Point
  }
  if (typeof anyScreen.dipToScreenPoint === 'function') {
    try {
      return anyScreen.dipToScreenPoint(point)
    } catch {
      /* use DIP point as-is */
    }
  }
  return point
}

function sendPanelError(message: string): void {
  windows.sendPanel('panel:error', { message })
}

function panelResetPayload(
  a: ActiveAnnotation,
  providerName: string,
  followUp = false,
  question?: string,
  files: string[] = [],
  replaceLast = false
): Record<string, unknown> {
  const s = settings.get()
  return buildPanelReset(
    a,
    providerName,
    { fullProjectDiagnosis: a.fullCheck, localOnly: s.localOnly },
    followUp,
    question,
    files,
    replaceLast
  )
}

function runAnnotationRequest(
  a: ActiveAnnotation,
  options: {
    system: string
    user: string
    historyMode: PanelMode
    followUp: boolean
    question?: string
    files?: string[]
    replaceLast?: boolean
    locale?: Locale
    bypassCache?: boolean
  }
): Promise<boolean> {
  return runAnnotationPipeline(
    {
      settings,
      windows,
      history,
      usage,
      isSelftest,
      getActive: () => panelSession.getActive(),
      uiLocale,
      mt,
      cache: answerCache,
      buildReset: panelResetPayload,
      onSelftestDone: () => {
        selftestResolve?.()
        selftestResolve = null
      }
    },
    a,
    options
  )
}

function logContextAttempt(entry: {
  program: string
  title: string
  ok: boolean
  chars: number
  method: string
  error: string
}): void {
  try {
    const file = join(app.getPath('userData'), 'context.log')
    try {
      if (statSync(file).size > 512 * 1024) writeFileSync(file, '', 'utf8')
    } catch {
      /* 日志尚不存在 */
    }
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}

function peekLightCheck(a: ActiveAnnotation): boolean {
  return a.lightCheck
}

function clearLightCheck(a: ActiveAnnotation): void {
  if (!a.lightCheck) return
  a.lightCheck = false
  const pending = panelSession.getPending()
  if (pending) pending.lightCheck = false
  windows.sendPanel('panel:light-check-option', { enabled: false })
}

function peekFullCheck(a: ActiveAnnotation): boolean {
  return a.fullCheck
}

function clearFullCheck(a: ActiveAnnotation): void {
  if (!a.fullCheck) return
  a.fullCheck = false
  const pending = panelSession.getPending()
  if (pending) pending.fullProjectDiagnosis = false
  windows.sendPanel('panel:diagnosis-option', { enabled: false })
}

function projectFlowDeps(): ProjectFlowDeps {
  return {
    settings,
    windows,
    mt,
    getActive: () => panelSession.getActive(),
    sendPanelError,
    confirmCloud: (provider) => confirmCloudDiagnosis(provider, mt)
  }
}

function programmingProjectBlock(
  a: ActiveAnnotation,
  s: ReturnType<SettingsStore['get']>,
  question: string,
  selection: string,
  attachments: string[] = [],
  compileCheck = false,
  fullCheck = false,
  followUp = false
): Promise<string> {
  return programmingProjectBlockFrom(
    projectFlowDeps(),
    a,
    s,
    question,
    selection,
    attachments,
    compileCheck,
    fullCheck,
    followUp
  )
}

export async function startAnnotation(): Promise<void> {
  const a = panelSession.getActive()
  if (!a || a.mode === 'ask' || a.pending || a.diagnosing) return
  const s = settings.get()
  const isProgramming = a.domain === 'programming'
  let compileCheck = false
  let fullCheck = false
  let projectBlock = ''
  if (isProgramming) {
    compileCheck = peekLightCheck(a)
    fullCheck = peekFullCheck(a)
    if (compileCheck || fullCheck) {
      projectBlock = await programmingProjectBlock(a, s, '', a.text, [], compileCheck, fullCheck, false)
      if (!hasRequiredProjectBlock(a.domain, projectBlock)) return
      if (compileCheck) clearLightCheck(a)
      if (fullCheck) clearFullCheck(a)
    } else {
      projectBlock =
        '【项目上下文未加载】本次是概念或解释类问题。若问题实际涉及项目代码、报错或缺失实现，请明确说明需要重新检查项目。'
    }
  }
  const answerLocale = resolveAnswerLocale(s.answerLanguage, uiLocale())
  const customPrompt = isProgramming
    ? s.programmingPrompt.trim() || programmingSystemPrompt(fullCheck, answerLocale)
    : ''
  const bypassCache = a.forceFresh === true
  a.forceFresh = false
  resetAnnotationTurns(a)
  const messages = buildAnnotateMessages({
    text: a.text,
    context: a.context,
    depth: a.depth,
    contextChars: s.contextChars,
    prompt: s.prompt,
    customPrompt,
    locale: answerLocale,
    projectBlock
  })
  await runAnnotationRequest(a, {
    ...messages,
    historyMode: 'annotate',
    followUp: false,
    locale: answerLocale,
    bypassCache
  })
}

export async function askPanelQuestion(
  question: string,
  attachments: string[] = [],
  replaceLast = false
): Promise<boolean> {
  const a = panelSession.getActive()
  if (!a) return false
  const q = question.trim()
  if (!q || a.pending || a.diagnosing) return false
  const s = settings.get()
  const isProgramming = a.domain === 'programming'
  let compileCheck = false
  let fullCheck = false
  let projectBlock = ''
  if (isProgramming) {
    compileCheck = peekLightCheck(a)
    fullCheck = peekFullCheck(a)
    if (compileCheck || fullCheck || shouldLoadProjectContext(q, a.text, attachments.length)) {
      projectBlock = await programmingProjectBlock(a, s, q, a.text, attachments, compileCheck, fullCheck, true)
      if (!hasRequiredProjectBlock(a.domain, projectBlock)) return false
      if (compileCheck) clearLightCheck(a)
      if (fullCheck) clearFullCheck(a)
    } else {
      projectBlock =
        '【项目上下文未加载】本次是概念或解释类问题。若问题实际涉及项目代码、报错或缺失实现，请明确说明需要重新检查项目。'
    }
  }
  const answerLocale = resolveAnswerLocale(s.answerLanguage, uiLocale())
  const customPrompt = isProgramming
    ? s.programmingPrompt.trim() || programmingSystemPrompt(fullCheck, answerLocale)
    : ''
  a.lastQuestion = q
  a.lastAttachments = attachments
  const messages = buildAskMessages({
    text: a.text,
    question: q,
    context: a.context,
    turns: a.turns,
    depth: a.depth,
    contextChars: s.contextChars,
    prompt: s.prompt,
    customPrompt,
    locale: answerLocale,
    projectBlock
  })
  return runAnnotationRequest(a, {
    ...messages,
    historyMode: 'ask',
    followUp: true,
    question: q,
    files: attachments,
    replaceLast,
    locale: answerLocale
  })
}

function panelCommandDeps(): PanelCommandDeps {
  return {
    getActive: () => panelSession.getActive(),
    getPending: () => panelSession.getPending(),
    settings,
    windows,
    broadcast: () => broadcastStateFn()
  }
}

export function setPanelLightCheck(enabled: boolean): boolean {
  return applyPanelLightCheck(panelCommandDeps(), enabled)
}

export function togglePanelFavorite(): FavoriteToggleResult {
  return toggleFavorite(panelSession.getActive(), {
    favorites,
    mt,
    notifyChanged: () => windows.settings?.webContents.send('favorites:changed')
  })
}

export async function generateFavoriteTitle(item: FavoriteRecord): Promise<void> {
  writeFavoriteTitle(item, {
    favorites,
    notifyChanged: () => windows.settings?.webContents.send('favorites:changed')
  })
}

export function openAnnotationFromChip(mode: PanelMode): Promise<void> {
  return openAnnotationFromChipWith(
    {
      settings,
      windows,
      uiLocale,
      newConversationId: () => history.newId(),
      isSelftest,
      getActiveSelection,
      hideChip,
      buildModelOptions,
      startAnnotation,
      toScreenPoint,
      getWindowTitle: getForegroundWindowTitle,
      getSelectionContext,
      readIdeContext: readIdeFileContext,
      isIdeProgram,
      logContext: logContextAttempt,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    },
    mode
  )
}

export function switchPanelModel(providerId: string, model: string): boolean {
  const a = panelSession.getActive()
  if (!a || a.pending || a.diagnosing) return false
  const provider = settings.getProvider(providerId)
  if (!provider || !model) return false
  a.providerId = provider.id
  a.model = model
  settings.update({ defaultProviderId: provider.id, defaultModel: model })
  broadcastStateFn()
  windows.sendPanel('panel:model', {
    providerId: provider.id,
    providerName: provider.name,
    model
  })
  return true
}

export function setPanelDepth(depth: AnswerDepth): boolean {
  return applyPanelDepth(panelCommandDeps(), depth)
}

export function setPanelDomain(domain: DomainMode): boolean {
  return applyPanelDomain(panelCommandDeps(), domain)
}

export function setPanelFullDiagnosis(enabled: boolean): boolean {
  return applyPanelFullDiagnosis(panelCommandDeps(), enabled)
}

export function waitForPanelDone(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    selftestResolve = resolve
    setTimeout(() => reject(new Error('等待面板结果超时')), 15000)
  })
}
export function panelReady(): boolean {
  const a = panelSession.getActive()
  if (isSelftest) console.log('[selftest] panel:ready', Boolean(a))
  if (!a || a.started) return false
  a.started = true
  const pending = panelSession.getPending()
  if (pending) {
    windows.sendPanel('panel:init', pending)
    panelSession.setPending(null)
  }
  if (a.mode === 'annotate' && !a.contextPending) {
    void startAnnotation()
  }
  return true
}

export function regeneratePanel(): boolean {
  const a = panelSession.getActive()
  if (!a || a.mode === 'ask') return false
  a.controller?.abort()
  a.diagnosisController?.abort()
  a.pending = false
  a.diagnosing = false
  a.diagnosisController = null
  a.forceFresh = true
  void startAnnotation()
  return true
}

export function abortActiveAnnotation(): void {
  const a = panelSession.getActive()
  if (a) {
    a.controller?.abort()
    a.diagnosisController?.abort()
    a.pending = false
    a.diagnosing = false
    a.diagnosisController = null
    // 关面板/取消时不能让全盘诊断旗标留到下一次注解。
    clearFullCheck(a)
  }
}

export function setPanelPinned(pinned: boolean): void {
  const a = panelSession.getActive()
  if (a) a.pinned = pinned
  if (isSelftest) console.log('[selftest] pinned', pinned)
}

export function getActiveAnnotation(): ActiveAnnotation | null {
  return panelSession.getActive()
}

export function handleMouseDown(point: Point): void {
  const dip = toDipPoint(point)
  const chipBounds = windows.chipBounds()
  if (chipBounds) {
    if (!isPointInside(dip, chipBounds, 8)) {
      // 延迟关闭，避免全屏/高 DPI 下坐标换算误差把「点在小框上」
      // 误判成外部点击，导致按钮还没收到 click 就先被隐藏。
      const showId = currentChipShowId()
      setTimeout(() => {
        if (showId === currentChipShowId()) hideChip()
      }, 240)
    }
  }

  const panel = windows.panel
  const active = panelSession.getActive()
  if (
    panel &&
    !panel.isDestroyed() &&
    panel.isVisible() &&
    active &&
    !active.pinned &&
    active.focusedOnce &&
    Date.now() - active.panelOpenedAt > 600
  ) {
    if (!isPointInside(dip, panel.getBounds())) {
      setTimeout(() => {
        const current = windows.panel
        const latest = panelSession.getActive()
        if (!current || current.isDestroyed() || !latest || latest.pinned) return
        if (!latest.focusedOnce) return
        if (Date.now() - latest.panelOpenedAt <= 600) return
        if (BrowserWindow.getFocusedWindow() !== current) {
          latest.controller?.abort()
          windows.closePanel()
        }
      }, 180)
    }
  }
}

export type { ActiveAnnotation, ConversationTurn }
