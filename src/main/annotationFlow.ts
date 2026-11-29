import { app, BrowserWindow, screen } from 'electron'
import { appendFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { isLocalBaseUrl } from './ai'
import {
  annotationErrorMessage,
  notifyPanelDone,
  persistFailedResult,
  persistSuccessfulResult,
  streamAnswerWithRetry,
  validateAnnotationRequest
} from './annotationRequest'
import { getForegroundWindowTitle, getSelectionContext, type SelectionContext } from './context'
import {
  buildFavoriteThread,
  hasRequiredProjectBlock,
  shouldLoadProjectContext,
  shouldNotifyScanCancel,
  takeLastTurnForRerun,
  withProjectBlock
} from './annotationFlowLogic'
import { isIdeProgram, readIdeFileContext } from './ideContext'
import { buildProjectContext } from './projectContext'
import { runProjectBuild } from './projectBuild'
import {
  buildCustomSystemPrompt,
  buildCustomUserMessage,
  buildSystemPrompt,
  buildUserMessage,
  programmingSystemPrompt
} from './prompt'
import { isUsablePoint, toDipPoint, type Point, type RawSelection } from './selection'
import type { SettingsStore } from './settings'
import type { HistoryStore } from './history'
import type { UsageStore } from './usage'
import type { FavoriteStore } from './favorites'
import type { WindowManager } from './windows'
import { resolveAnswerLocale, translate, type Locale } from '../shared/i18n'
import { usageMultiplier } from '../shared/pricing'
import { isFreeModel } from '../shared/presets'
import { normalizeAppName } from '../shared/appNames.ts'
import { isChatModel } from '../shared/modelCatalog'
import type {
  AnswerDepth,
  DomainMode,
  FavoriteRecord,
  FavoriteToggleResult,
  HistoryRecord,
  PanelInit,
  PanelMode,
  PanelModelOption
} from '../shared/types'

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
}

function uiLocale(): Locale {
  return uiLocaleFn()
}

function mt(key: string, params?: Record<string, string | number>): string {
  return translate(uiLocale(), key, params)
}

interface ActiveSelection {
  text: string
  programName: string
  anchor: Point
  contextPoint: Point
  preferAbove: boolean
}

interface ConversationTurn {
  id: string
  question?: string
  answer: string
  providerName: string
  model: string
  totalTokens: number
  cost: number
}

interface ActiveAnnotation {
  mode: PanelMode
  conversationId: string
  question?: string
  context?: string
  contextFull?: string
  text: string
  programName: string
  ideFilePath?: string
  providerId: string
  model: string
  depth: AnswerDepth
  baseDepth: AnswerDepth
  domain: DomainMode
  runId: number
  started: boolean
  pending: boolean
  diagnosing: boolean
  lightCheck: boolean
  pinned: boolean
  focusedOnce: boolean
  panelOpenedAt: number
  contextPending: boolean
  turns: ConversationTurn[]
  lastQuestion?: string
  lastAttachments?: string[]
  controller: AbortController | null
  diagnosisController: AbortController | null
}

let activeSelection: ActiveSelection | null = null
let activeAnnotation: ActiveAnnotation | null = null
let pendingPanelInit: PanelInit | null = null
let chipTimer: NodeJS.Timeout | null = null
let chipShowId = 0
let selftestResolve: (() => void) | null = null

function appAllowed(programName: string): boolean {
  const s = settings.get()
  if (s.filterMode === 'all') return true
  const target = normalizeAppName(programName)
  if (!target) return false
  return s.whitelist.some((entry) => {
    const item = normalizeAppName(entry)
    return item.length > 0 && item === target
  })
}

export function hideChip(): void {
  if (chipTimer) {
    clearTimeout(chipTimer)
    chipTimer = null
  }
  windows.hideChip()
}

function buildModelOptions(currentProviderId: string, currentModel: string): PanelModelOption[] {
  const options: PanelModelOption[] = []
  for (const provider of settings.getProvidersView()) {
    if (!isLocalBaseUrl(provider.baseUrl) && !provider.hasKey) continue
    const local = isLocalBaseUrl(provider.baseUrl)
    const providerKey = provider.presetId ?? provider.id
    for (const model of provider.models) {
      if (!isChatModel(providerKey, model)) continue
      options.push({
        providerId: provider.id,
        providerName: provider.name,
        presetId: providerKey,
        model,
        free: isFreeModel(provider.presetId, model, local),
        multiplier: usageMultiplier({
          model,
          local,
          fallbackIn: provider.priceIn,
          fallbackOut: provider.priceOut,
          useFallback: !provider.builtin
        })
      })
    }
  }
  if (!options.some((o) => o.providerId === currentProviderId && o.model === currentModel)) {
    const provider = settings.getProvider(currentProviderId)
    if (provider && currentModel) {
      const local = isLocalBaseUrl(provider.baseUrl)
      options.unshift({
        providerId: provider.id,
        providerName: provider.name,
        presetId: provider.presetId ?? provider.id,
        model: currentModel,
        free: isFreeModel(provider.presetId ?? provider.id, currentModel, local),
        multiplier: usageMultiplier({
          model: currentModel,
          local,
          fallbackIn: provider.priceIn,
          fallbackOut: provider.priceOut,
          useFallback: !provider.builtin
        })
      })
    }
  }
  return options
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

// 增强档用完整窗口，其他档位裁回用户设置的「前后各 N 字」。
function contextForDepth(
  full: string,
  selected: string,
  depth: AnswerDepth,
  baseChars: number
): string {
  if (depth === 'deep') return full
  const needle = selected.trim()
  if (!needle) return full.slice(0, Math.min(full.length, baseChars * 2 + 1200))
  const center = full.length / 2
  let best = -1
  let bestDistance = Number.POSITIVE_INFINITY
  let from = 0
  while (from <= full.length) {
    const index = full.indexOf(needle, from)
    if (index < 0) break
    const distance = Math.abs(index + needle.length / 2 - center)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
    from = index + Math.max(1, needle.length)
  }
  if (best < 0) return full.slice(0, Math.min(full.length, baseChars * 2 + 1200))
  const start = Math.max(0, best - baseChars)
  const end = Math.min(full.length, best + needle.length + baseChars)
  return full.slice(start, end)
}

function debugSelection(data: Record<string, unknown>): void {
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

export function handleSelection(raw: RawSelection): void {
  const s = settings.get()
  if (!s.enabled) return

  const rawText = (raw.text || '').trim()
  if (!rawText) {
    hideChip()
    return
  }

  const programName = (raw.programName || '未知应用').trim() || '未知应用'
  if (normalizeAppName(programName) === normalizeAppName(basename(process.execPath))) return
  const before = settings.get().detectedApps.length
  settings.touchApp(programName)
  if (settings.get().detectedApps.length !== before) broadcastStateFn()

  if (!appAllowed(programName)) {
    hideChip()
    return
  }

  const text = rawText

  let source: Point | null = null
  if (isUsablePoint(raw.mousePosEnd)) source = raw.mousePosEnd
  else if (isUsablePoint(raw.endBottom)) source = raw.endBottom
  else if (isUsablePoint(raw.startTop)) source = raw.startTop

  let anchor: Point
  if (source) {
    anchor = toDipPoint(source)
  } else {
    const cursor = screen.getCursorScreenPoint()
    anchor = cursor
  }

  // 读上下文时用选区起点命中源应用，避免小框在屏幕边缘被夹住后盖住终点。
  let contextSource: Point | null = null
  if (isUsablePoint(raw.startTop)) contextSource = raw.startTop
  else if (isUsablePoint(raw.startBottom)) contextSource = raw.startBottom
  else if (source) contextSource = source
  const contextPoint = contextSource ? toDipPoint(contextSource) : anchor

  const display = screen.getDisplayNearestPoint(anchor)
  const preferAbove = anchor.y > display.workArea.y + display.workArea.height - 220

  activeSelection = { text, programName, anchor, contextPoint, preferAbove }
  chipShowId += 1
  windows.showChip(anchor.x + 10, anchor.y + 8)
  debugSelection({
    phase: 'show',
    programName,
    posLevel: raw.posLevel,
    mouseEnd: raw.mousePosEnd,
    endBottom: raw.endBottom,
    anchor,
    workArea: display.workArea,
    chip: windows.chipBounds()
  })

  if (chipTimer) clearTimeout(chipTimer)
  chipTimer = setTimeout(() => {
    hideChip()
  }, 15000)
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
  return {
    mode: a.mode,
    followUp,
    replaceLast,
    question,
    files,
    providerId: a.providerId,
    providerName,
    model: a.model,
    depth: a.depth,
    domain: a.domain,
    fullProjectDiagnosis: settings.get().fullProjectDiagnosis,
    lightCheck: a.lightCheck,
    localOnly: settings.get().localOnly
  }
}

async function runAnnotationRequest(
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
  }
): Promise<boolean> {
  // 只有“完全没派发”才返回 false；已发 panel:reset 后失败也返回 true，
  // 否则渲染层会误以为没发生，回填输入或恢复旧卡，出现双卡/幽灵轮次。
  if (activeAnnotation !== a || a.pending || a.diagnosing) return false
  const runId = ++a.runId
  a.controller?.abort()
  const controller = new AbortController()
  a.controller = controller
  a.pending = true

  const s = settings.get()
  const provider = settings.getProvider(a.providerId)
  windows.sendPanel(
    'panel:reset',
    panelResetPayload(
      a,
      provider?.name ?? a.providerId,
      options.followUp,
      options.question,
      options.files,
      options.replaceLast
    )
  )

  const validation = validateAnnotationRequest({
    provider,
    model: a.model,
    localOnly: s.localOnly
  })
  if (validation) {
    a.pending = false
    if (validation === 'provider') {
      sendPanelError(mt('这个模型服务已不存在，请到设置里重新选择。'))
    } else if (validation === 'model') {
      sendPanelError(
        mt('还没有选择 AI。请打开设置 → 模型服务，选一家 AI、选一个模型，然后填入 API Key。')
      )
    } else if (provider) {
      sendPanelError(
        mt('已开启「仅本机」模式，但 {name} 指向非本机地址（{url}），请求已被阻止。', {
          name: provider.name,
          url: provider.baseUrl
        })
      )
    }
    return true
  }
  if (!provider) return true

  const startedAt = Date.now()
  const persistenceDeps = {
    history,
    usage,
    windows,
    isSelftest,
    onSelftestDone: () => {
      selftestResolve?.()
      selftestResolve = null
    }
  }
  let pendingDelta = ''
  let deltaTimer: NodeJS.Timeout | null = null
  const flushDelta = (): void => {
    if (deltaTimer) {
      clearTimeout(deltaTimer)
      deltaTimer = null
    }
    if (!pendingDelta) return
    const chunk = pendingDelta
    pendingDelta = ''
    if (activeAnnotation === a && runId === a.runId) {
      windows.sendPanel('panel:delta', { chunk })
    }
  }
  const onDelta = (chunk: string): void => {
    pendingDelta += chunk
    if (pendingDelta.length >= 400) {
      flushDelta()
      return
    }
    if (!deltaTimer) deltaTimer = setTimeout(flushDelta, 50)
  }
  try {
    const result = await streamAnswerWithRetry({
      provider,
      apiKey: settings.apiKey(provider.id),
      model: a.model,
      system: options.system,
      user: options.user,
      signal: controller.signal,
      depth: a.depth,
      domain: a.domain,
      locale: options.locale ?? uiLocale(),
      onDelta,
      onReplace: (text) => {
        pendingDelta = ''
        if (deltaTimer) {
          clearTimeout(deltaTimer)
          deltaTimer = null
        }
        windows.sendPanel('panel:replace', { text })
      },
      isSelftest
    })
    flushDelta()
    if (activeAnnotation !== a || runId !== a.runId) return true

    a.pending = false
    const { cost, latencyMs } = persistSuccessfulResult(
      {
        state: a,
        options,
        provider,
        settings: s,
        result,
        startedAt,
        depth: a.depth,
        domain: a.domain
      },
      persistenceDeps
    )
    notifyPanelDone({ result, cost, latencyMs }, persistenceDeps)
    return true
  } catch (error) {
    flushDelta()
    if (controller.signal.aborted || activeAnnotation !== a || runId !== a.runId) return true
    a.pending = false
    const rawMessage = error instanceof Error ? error.message : String(error)
    if (isSelftest) console.log('[selftest] panel:error', rawMessage)
    const hint = annotationErrorMessage(provider, rawMessage, mt)
    sendPanelError(hint)
    persistFailedResult({ state: a, provider, startedAt, message: hint }, persistenceDeps)
    return true
  }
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

function consumeLightCheck(a: ActiveAnnotation): boolean {
  if (!a.lightCheck) return false
  a.lightCheck = false
  if (pendingPanelInit) pendingPanelInit.lightCheck = false
  windows.sendPanel('panel:light-check-option', { enabled: false })
  return true
}

function consumeFullCheck(): boolean {
  if (!settings.get().fullProjectDiagnosis) return false
  settings.update({ fullProjectDiagnosis: false })
  broadcastStateFn()
  if (pendingPanelInit) pendingPanelInit.fullProjectDiagnosis = false
  windows.sendPanel('panel:diagnosis-option', { enabled: false })
  return true
}

async function programmingProjectBlock(
  a: ActiveAnnotation,
  s: ReturnType<SettingsStore['get']>,
  question: string,
  selection: string,
  attachments: string[] = [],
  compileCheck = false,
  fullCheck = false,
  followUp = false
): Promise<string> {
  const files = a.ideFilePath
    ? Array.from(new Set([...attachments, a.ideFilePath]))
    : attachments
  const notifyScanCancel = (): void => {
    if (activeAnnotation !== a) return
    if (shouldNotifyScanCancel(a.mode, followUp)) sendPanelError(mt('已取消本次检查'))
  }
  // 扫描期间必须占用 diagnosing：智能检索分支此前不占，输入框仍可用，
  // 用户能并发触发第二次扫描，两个结果互相覆盖。
  const controller = new AbortController()
  a.diagnosing = true
  a.diagnosisController = controller
  try {
    let buildOutput = ''
    if (!fullCheck) {
      windows.sendPanel('panel:diagnosis', {
        message: compileCheck ? mt('正在编译项目…') : mt('正在读取项目资料…')
      })
      if (compileCheck) {
        const build = await runProjectBuild(s.currentProjectPath, {
          signal: controller.signal,
          timeoutMs: 120_000
        })
        if (controller.signal.aborted || activeAnnotation !== a) {
          if (controller.signal.aborted) notifyScanCancel()
          return ''
        }
        if (build.ran) {
          buildOutput = [
            build.display ? `编译命令：${build.display}` : '',
            build.error ?? '',
            build.output,
            `编译退出码：${build.exitCode ?? 'unknown'}`
          ].filter(Boolean).join('\n')
        }
        windows.sendPanel('panel:diagnosis', { message: mt('正在读取项目资料…') })
      }
      const { text } = await buildProjectContext({
        currentPath: s.currentProjectPath,
        referencePath: s.referenceProjectPath,
        include: s.projectInclude,
        mode: s.projectMode,
        buildOutput,
        question,
        selection,
        attachments: files,
        signal: controller.signal
      })
      return text
    }

    windows.sendPanel('panel:diagnosis', { message: mt('正在编译项目…') })
    const build = await runProjectBuild(s.currentProjectPath, { signal: controller.signal })
    if (controller.signal.aborted || activeAnnotation !== a) {
      if (controller.signal.aborted) notifyScanCancel()
      return ''
    }
    buildOutput = [
      build.display ? `编译命令：${build.display}` : '',
      build.error ?? '',
      build.output,
      build.ran ? `编译退出码：${build.exitCode ?? 'unknown'}` : ''
    ].filter(Boolean).join('\n')

    windows.sendPanel('panel:diagnosis', { message: mt('正在扫描整个项目…') })
    const { text } = await buildProjectContext({
      currentPath: s.currentProjectPath,
      referencePath: s.referenceProjectPath,
      include: s.projectInclude,
      mode: 'all',
      fullDiagnosis: true,
      buildOutput,
      question,
      selection,
      attachments: files,
      signal: controller.signal
    })
    if (controller.signal.aborted || activeAnnotation !== a) {
      if (controller.signal.aborted) notifyScanCancel()
      return ''
    }
    windows.sendPanel('panel:diagnosis', { message: mt('正在分析根因…') })
    return text
  } catch {
    if (controller.signal.aborted) {
      notifyScanCancel()
      return ''
    }
    return fullCheck
      ? '【全盘诊断失败】\n项目编译或资料读取失败。不要假装已经完成全盘诊断；先说明失败原因，再给出不依赖项目文件的临时判断，并请用户检查项目路径、构建工具和文件权限。'
      : '【项目资料读取失败】\n当前项目资料未能读取。不要假装已经看过文件；先说明缺少资料，再给出不依赖项目文件的临时判断，并请用户检查项目路径和文件权限。'
  } finally {
    if (a.diagnosisController === controller) {
      a.diagnosing = false
      a.diagnosisController = null
      try {
        windows.sendPanel('panel:diagnosis', { message: '' })
      } catch {
        /* 面板可能已关闭 */
      }
    }
  }
}

export async function startAnnotation(): Promise<void> {
  const a = activeAnnotation
  if (!a || a.mode === 'ask' || a.pending || a.diagnosing) return
  const s = settings.get()
  const isProgramming = a.domain === 'programming'
  let compileCheck = false
  let fullCheck = false
  let projectBlock = ''
  if (isProgramming) {
    compileCheck = consumeLightCheck(a)
    fullCheck = consumeFullCheck()
    if (compileCheck || fullCheck || shouldLoadProjectContext('', a.text)) {
      projectBlock = await programmingProjectBlock(a, s, '', a.text, [], compileCheck, fullCheck, false)
      if (!hasRequiredProjectBlock(a.domain, projectBlock)) return
    } else {
      projectBlock =
        '【项目上下文未加载】本次是概念或解释类问题。若问题实际涉及项目代码、报错或缺失实现，请明确说明需要重新检查项目。'
    }
  }
  const answerLocale = resolveAnswerLocale(s.answerLanguage, uiLocale())
  const customPrompt = isProgramming
    ? s.programmingPrompt.trim() || programmingSystemPrompt(fullCheck, answerLocale)
    : ''
  a.turns = []
  a.lastAttachments = []
  await runAnnotationRequest(a, {
    system: customPrompt
      ? buildCustomSystemPrompt(customPrompt, answerLocale)
      : buildSystemPrompt({
          mode: 'annotate',
          annotatePrompt: s.prompt,
          hasContext: Boolean(a.context),
          selectionText: a.text,
          depth: a.depth,
          locale: answerLocale
        }),
    user: withProjectBlock(
      projectBlock,
      customPrompt
        ? buildCustomUserMessage({
            mode: 'annotate',
            text: a.text,
            context: a.context,
            locale: answerLocale
          })
        : buildUserMessage({
            mode: 'annotate',
            text: a.text,
            context: a.context,
            contextChars: s.contextChars,
            depth: a.depth,
            locale: answerLocale
          })
    ),
    historyMode: 'annotate',
    followUp: false,
    locale: answerLocale
  })
}

export async function askPanelQuestion(
  question: string,
  attachments: string[] = [],
  replaceLast = false
): Promise<boolean> {
  const a = activeAnnotation
  if (!a) return false
  const q = question.trim()
  if (!q || a.pending || a.diagnosing) return false
  const s = settings.get()
  const isProgramming = a.domain === 'programming'
  let compileCheck = false
  let fullCheck = false
  let projectBlock = ''
  if (isProgramming) {
    compileCheck = consumeLightCheck(a)
    fullCheck = consumeFullCheck()
    if (compileCheck || fullCheck || shouldLoadProjectContext(q, a.text, attachments.length)) {
      projectBlock = await programmingProjectBlock(a, s, q, a.text, attachments, compileCheck, fullCheck, true)
      if (!hasRequiredProjectBlock(a.domain, projectBlock)) return false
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
  return runAnnotationRequest(a, {
    system: customPrompt
      ? buildCustomSystemPrompt(customPrompt, answerLocale)
      : buildSystemPrompt({
          mode: 'ask',
          annotatePrompt: s.prompt,
          hasContext: Boolean(a.context),
          depth: a.depth,
          locale: answerLocale
        }),
    user: withProjectBlock(
      projectBlock,
      customPrompt
        ? buildCustomUserMessage({
            mode: 'ask',
            text: a.text,
            question: q,
            context: a.context,
            turns: a.turns.slice(-4),
            locale: answerLocale
          })
        : buildUserMessage({
            mode: 'ask',
            text: a.text,
            question: q,
            context: a.context,
            contextChars: s.contextChars,
            turns: a.turns.slice(-4),
            depth: a.depth,
            locale: answerLocale
          })
    ),
    historyMode: 'ask',
    followUp: true,
    question: q,
    files: attachments,
    replaceLast,
    locale: answerLocale
  })
}

export function setPanelLightCheck(enabled: boolean): boolean {
  const a = activeAnnotation
  if (!a || a.domain !== 'programming' || a.diagnosing || typeof enabled !== 'boolean') return false
  if (enabled && settings.get().fullProjectDiagnosis) {
    settings.update({ fullProjectDiagnosis: false })
    broadcastStateFn()
    windows.sendPanel('panel:diagnosis-option', { enabled: false })
    if (pendingPanelInit) pendingPanelInit.fullProjectDiagnosis = false
  }
  a.lightCheck = enabled
  if (pendingPanelInit) pendingPanelInit.lightCheck = enabled
  windows.sendPanel('panel:light-check-option', { enabled })
  return true
}

export function togglePanelFavorite(): FavoriteToggleResult {
  const a = activeAnnotation
  if (!a) return { ok: false, favorited: false, error: mt('没有打开的面板') }
  if (a.pending) return { ok: false, favorited: false, error: mt('回答还没完成') }
  const turn = a.turns[a.turns.length - 1]
  if (!turn) return { ok: false, favorited: false, error: mt('还没有可收藏的回答') }

  const existing = favorites.findByTurnId(turn.id)
  if (existing) {
    if (!favorites.remove(existing.id)) {
      return { ok: false, favorited: true, id: existing.id, error: mt('收藏写入磁盘失败，请检查磁盘空间。') }
    }
    windows.settings?.webContents.send('favorites:changed')
    return { ok: true, favorited: false, id: existing.id }
  }

  const item: FavoriteRecord = {
    id: favorites.newId(),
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
  if (!favorites.add(item)) {
    return { ok: false, favorited: false, error: mt('收藏写入磁盘失败，请检查磁盘空间。') }
  }
  void generateFavoriteTitle(item)
  windows.settings?.webContents.send('favorites:changed')
  return { ok: true, favorited: true, id: item.id }
}

export async function generateFavoriteTitle(item: FavoriteRecord): Promise<void> {
  const source = (item.question || item.text || '').replace(/\s+/g, ' ').trim()
  if (!source) return
  const title = source.slice(0, 28)
  if (favorites.setTitle(item.id, title)) {
    windows.settings?.webContents.send('favorites:changed')
  }
}

function normalizeForMatch(value: string): string {
  return value.replace(/\s+/g, '').trim()
}

export async function openAnnotationFromChip(mode: PanelMode): Promise<void> {
  const sel = activeSelection
  if (!sel) return
  const s = settings.get()
  const provider = settings.getProvider(s.defaultProviderId) ?? settings.getProvider('ollama')
  if (!provider) {
    windows.openSettings()
    hideChip()
    return
  }
  const fallbackModel = provider.models[0] || ''
  const model = s.defaultModel || fallbackModel
  if (!model) {
    windows.openSettings()
    hideChip()
    return
  }

  const selectedForContext = normalizeForMatch(sel.text)
  const contextEligible = s.useContext && selectedForContext.length >= 1
  // 不再缓存失败：之前一次失败会压制 2 分钟内所有尝试，导致看起来“总是读不到”。
  const shouldTryContext = contextEligible
  const fetchChars = Math.min(1000, Math.max(s.contextChars, DEEP_CONTEXT_CHARS))
  const ideFallback = shouldTryContext && isIdeProgram(sel.programName)

  // IDEA 等 JetBrains IDE 不向 Windows 暴露编辑器文本；先快速取窗口标题，
  // 随后按标题匹配最近项目，从磁盘文件取上下文。
  const contextPromise: Promise<SelectionContext> | null = shouldTryContext
    ? ideFallback
      ? getForegroundWindowTitle(toScreenPoint(sel.contextPoint)).then((windowTitle) => ({
          ok: false as const,
          error: 'ide-file-fallback',
          windowTitle
        }))
      : getSelectionContext(fetchChars, sel.text, toScreenPoint(sel.contextPoint))
    : null
  activeAnnotation?.controller?.abort()
  activeAnnotation?.diagnosisController?.abort()

  const annotation: ActiveAnnotation = {
    mode,
    conversationId: history.newId(),
    context: undefined,
    contextFull: undefined,
    text: sel.text,
    programName: sel.programName,
    providerId: provider.id,
    model,
    depth: s.answerDepth,
    baseDepth: s.answerDepth === 'deep' ? 'standard' : s.answerDepth,
    domain: s.domainMode,
    runId: 0,
    started: false,
    pending: false,
    diagnosing: false,
    lightCheck: false,
    pinned: false,
    focusedOnce: false,
    panelOpenedAt: Date.now(),
    contextPending: Boolean(contextPromise),
    turns: [],
    controller: null,
    diagnosisController: null
  }
  activeAnnotation = annotation

  const init: PanelInit = {
    mode,
    locale: uiLocale(),
    text: sel.text,
    programName: sel.programName,
    providerId: provider.id,
    providerName: provider.name,
    model,
    options: buildModelOptions(provider.id, model),
    depth: s.answerDepth,
    domain: s.domainMode,
    fullProjectDiagnosis: s.fullProjectDiagnosis,
    lightCheck: false,
    localOnly: s.localOnly,
    contextChars: 0,
    contextEnabled: contextEligible,
    contextPending: Boolean(contextPromise)
  }

  pendingPanelInit = init
  const panel = windows.openPanel(
    { x: sel.anchor.x, y: sel.anchor.y, preferAbove: sel.preferAbove },
    { deferFocus: Boolean(contextPromise) }
  )
  panel.on('closed', () => {
    if (activeAnnotation === annotation) {
      annotation.controller?.abort()
      annotation.diagnosisController?.abort()
      activeAnnotation = null
    }
  })
  hideChip()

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
  if (activeAnnotation !== annotation) return

  let context: string | undefined
  if (result.ok && result.text) {
    const got = normalizeForMatch(result.selected ?? '')
    const whole = normalizeForMatch(result.text)
    const matches = got
      ? got.includes(selectedForContext) || selectedForContext.includes(got)
      : selectedForContext.length >= 6 && whole.includes(selectedForContext)
    if (matches) context = result.text
  }
  if (!context && ideFallback) {
    // 标题匹配失败时用用户锁定的项目路径兜底；首次读不到再等一次 IDEA 自动落盘。
    const extraRoots = [settings.get().currentProjectPath]
    const readIde = (): ReturnType<typeof readIdeFileContext> =>
      readIdeFileContext(sel.programName, result.windowTitle ?? '', sel.text, fetchChars, extraRoots)
    let ideRead = await readIde()
    if (!ideRead) {
      // 先提面板：IDEA 失焦会触发它自己的「失焦保存」，重试才读得到刚敲的内容。
      windows.bringPanelToFront()
      windows.focusPanel()
      await new Promise((resolve) => setTimeout(resolve, 1200))
      if (activeAnnotation !== annotation) return
      ideRead = await readIde()
    }
    if (ideRead) {
      context = ideRead.text
      annotation.ideFilePath = ideRead.path
    }
  }
  if (activeAnnotation !== annotation) return
  const contextMethod = context ? result.method ?? 'ide-file' : result.method
  logContextAttempt({
    program: sel.programName,
    title: result.windowTitle ?? '',
    ok: Boolean(context),
    chars: context?.length ?? 0,
    method: contextMethod ?? '',
    error: result.error ?? ''
  })
  if (isSelftest) {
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
    ? contextForDepth(context, annotation.text, annotation.depth, settings.get().contextChars)
    : undefined
  annotation.contextPending = false
  // 上下文读取完成后不再需要保持“非激活”状态，主动把面板提到前台并聚焦。
  // 全屏应用下窗口层级和焦点都可能被源应用压住，这一步是注解/提问可用的关键。
  windows.bringPanelToFront()
  windows.focusPanel()
  annotation.focusedOnce = true
  setTimeout(() => {
    if (activeAnnotation === annotation) windows.focusPanel()
  }, 200)
  const contextPayload = {
    contextChars: annotation.context?.length ?? 0,
    contextEnabled: contextEligible,
    contextPending: false
  }
  if (pendingPanelInit) {
    pendingPanelInit.contextChars = contextPayload.contextChars
    pendingPanelInit.contextEnabled = contextPayload.contextEnabled
    pendingPanelInit.contextPending = false
  }
  if (annotation.started) windows.sendPanel('panel:context', contextPayload)
  if (annotation.started && annotation.mode === 'annotate' && annotation.runId === 0) {
    void startAnnotation()
  }
}

function rerunLastAsk(a: ActiveAnnotation): boolean {
  if (!a.lastQuestion) return false
  const rerun = takeLastTurnForRerun(a.turns, a.lastQuestion)
  a.turns = rerun.turns
  void askPanelQuestion(a.lastQuestion, a.lastAttachments, true).then((ok) => {
    // 只有没派发才放回（界面此时没被重置）；派发后失败时界面已换成错误卡，
    // 主进程若保留旧轮次，收藏会拿到界面上看不到的答案。
    if (!ok && rerun.removed) a.turns.push(rerun.removed)
  })
  return true
}

export function switchPanelModel(providerId: string, model: string): boolean {
  const a = activeAnnotation
  if (!a || a.diagnosing) return false
  const provider = settings.getProvider(providerId)
  if (!provider || !model) return false
  a.providerId = provider.id
  a.model = model
  settings.update({ defaultProviderId: provider.id, defaultModel: model })
  broadcastStateFn()
  a.controller?.abort()
  a.pending = false
  if (a.mode === 'annotate') {
    a.turns = []
    void startAnnotation()
    return true
  }
  if (rerunLastAsk(a)) return true
  windows.sendPanel('panel:reset', panelResetPayload(a, provider.name))
  return true
}

export function setPanelDepth(depth: AnswerDepth): boolean {
  const a = activeAnnotation
  if (!a || a.pending || a.diagnosing) return false
  if (depth !== 'brief' && depth !== 'standard' && depth !== 'deep') return false
  if (depth === 'deep') {
    if (a.depth !== 'deep') a.baseDepth = a.depth
    a.depth = 'deep'
  } else {
    a.depth = depth
    a.baseDepth = depth
  }
  a.controller?.abort()
  if (a.contextFull) {
    a.context = contextForDepth(a.contextFull, a.text, a.depth, settings.get().contextChars)
  }
  const s = settings.get()
  windows.sendPanel('panel:depth', { depth: a.depth })
  windows.sendPanel('panel:context', {
    contextChars: a.context?.length ?? 0,
    contextEnabled: s.useContext,
    contextPending: a.contextPending
  })
  if (pendingPanelInit) {
    pendingPanelInit.depth = a.depth
    pendingPanelInit.contextChars = a.context?.length ?? 0
    pendingPanelInit.contextPending = a.contextPending
  }
  if (a.mode === 'annotate' && !a.contextPending) {
    void startAnnotation()
  } else if (a.mode === 'ask' && !a.contextPending) {
    rerunLastAsk(a)
  }
  return true
}

export function setPanelDomain(domain: DomainMode): boolean {
  const a = activeAnnotation
  if (!a || a.pending || a.diagnosing) return false
  if (domain !== 'general' && domain !== 'programming') return false
  if (a.domain === domain) return true
  a.domain = domain
  a.controller?.abort()
  const hadFull = settings.get().fullProjectDiagnosis
  if (domain === 'general') {
    a.lightCheck = false
    windows.sendPanel('panel:light-check-option', { enabled: false })
    if (pendingPanelInit) pendingPanelInit.lightCheck = false
    if (hadFull) {
      windows.sendPanel('panel:diagnosis-option', { enabled: false })
      if (pendingPanelInit) pendingPanelInit.fullProjectDiagnosis = false
    }
  }
  settings.update(
    domain === 'general'
      ? { domainMode: domain, fullProjectDiagnosis: false }
      : { domainMode: domain }
  )
  broadcastStateFn()
  windows.sendPanel('panel:domain', { domain })
  if (pendingPanelInit) pendingPanelInit.domain = domain
  if (a.mode === 'annotate' && !a.contextPending) {
    void startAnnotation()
  } else if (a.mode === 'ask' && !a.contextPending) {
    rerunLastAsk(a)
  }
  return true
}

export function setPanelFullDiagnosis(enabled: boolean): boolean {
  const a = activeAnnotation
  if (!a || a.domain !== 'programming' || a.diagnosing || typeof enabled !== 'boolean') return false
  settings.update({ fullProjectDiagnosis: enabled })
  if (enabled) {
    a.lightCheck = false
    windows.sendPanel('panel:light-check-option', { enabled: false })
    if (pendingPanelInit) pendingPanelInit.lightCheck = false
  }
  broadcastStateFn()
  windows.sendPanel('panel:diagnosis-option', { enabled })
  if (pendingPanelInit) pendingPanelInit.fullProjectDiagnosis = enabled
  return true
}

export function waitForPanelDone(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    selftestResolve = resolve
    setTimeout(() => reject(new Error('等待面板结果超时')), 15000)
  })
}
export function panelReady(): boolean {
  if (isSelftest) console.log('[selftest] panel:ready', Boolean(activeAnnotation))
  if (!activeAnnotation || activeAnnotation.started) return false
  activeAnnotation.started = true
  if (pendingPanelInit) {
    windows.sendPanel('panel:init', pendingPanelInit)
    pendingPanelInit = null
  }
  if (activeAnnotation.mode === 'annotate' && !activeAnnotation.contextPending) {
    void startAnnotation()
  }
  return true
}

export function regeneratePanel(): boolean {
  const a = activeAnnotation
  if (!a || a.mode === 'ask') return false
  a.controller?.abort()
  a.diagnosisController?.abort()
  a.pending = false
  a.diagnosing = false
  void startAnnotation()
  return true
}

export function abortActiveAnnotation(): void {
  if (activeAnnotation) {
    activeAnnotation.controller?.abort()
    activeAnnotation.diagnosisController?.abort()
    activeAnnotation.pending = false
    activeAnnotation.diagnosing = false
  }
}

export function setPanelPinned(pinned: boolean): void {
  if (activeAnnotation) activeAnnotation.pinned = pinned
  if (isSelftest) console.log('[selftest] pinned', pinned)
}

export function getActiveAnnotation(): ActiveAnnotation | null {
  return activeAnnotation
}

export function handleMouseDown(point: Point): void {
  const dip = toDipPoint(point)
  const chipBounds = windows.chipBounds()
  if (chipBounds) {
    const inside =
      dip.x >= chipBounds.x - 8 &&
      dip.x <= chipBounds.x + chipBounds.width + 8 &&
      dip.y >= chipBounds.y - 8 &&
      dip.y <= chipBounds.y + chipBounds.height + 8
    if (!inside) {
      // 延迟关闭，避免全屏/高 DPI 下坐标换算误差把「点在小框上」
      // 误判成外部点击，导致按钮还没收到 click 就先被隐藏。
      const showId = chipShowId
      setTimeout(() => {
        if (showId === chipShowId) hideChip()
      }, 240)
    }
  }

  const panel = windows.panel
  if (
    panel &&
    !panel.isDestroyed() &&
    panel.isVisible() &&
    activeAnnotation &&
    !activeAnnotation.pinned &&
    activeAnnotation.focusedOnce &&
    Date.now() - activeAnnotation.panelOpenedAt > 600
  ) {
    const bounds = panel.getBounds()
    const inside =
      dip.x >= bounds.x &&
      dip.x <= bounds.x + bounds.width &&
      dip.y >= bounds.y &&
      dip.y <= bounds.y + bounds.height
    if (!inside) {
      setTimeout(() => {
        const current = windows.panel
        if (!current || current.isDestroyed() || !activeAnnotation || activeAnnotation.pinned) return
        if (!activeAnnotation.focusedOnce) return
        if (Date.now() - activeAnnotation.panelOpenedAt <= 600) return
        if (BrowserWindow.getFocusedWindow() !== current) {
          activeAnnotation.controller?.abort()
          windows.closePanel()
        }
      }, 180)
    }
  }
}

export type { ActiveAnnotation, ConversationTurn }
