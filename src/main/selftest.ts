import { app, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chat, isLocalBaseUrl, listModels } from './ai'
import { compressHistory } from './compress'
import { listInstalledApps } from './apps'
import { buildSystemPrompt, buildUserMessage, markSelection } from './prompt'
import { startMockServer } from './selftestMock'
import {
  askPanelQuestion,
  getActiveAnnotation,
  handleSelection,
  switchPanelModel,
  waitForPanelDone
} from './annotationFlow'
import type { SettingsStore } from './settings'
import type { HistoryStore } from './history'
import type { UsageStore } from './usage'
import type { FavoriteStore } from './favorites'
import type { WindowManager } from './windows'
import { estimateCostCny } from '../shared/pricing'
import { isFreeModel } from '../shared/presets'
import { HISTORY_KEEP_RECENT, HISTORY_LIMIT, type AppState } from '../shared/types'
import { HISTORY_REWRITE_BATCH } from './history'

export interface SelftestDeps {
  windows: WindowManager
  settings: SettingsStore
  usage: UsageStore
  history: HistoryStore
  favorites: FavoriteStore
  stopSelection: () => void
  hookStatus: () => string
  state: () => AppState
}

export async function runSelfTest(deps: SelftestDeps): Promise<void> {
  console.log('[selftest] start')
  // 自测用合成选区，不希望真实桌面的划词事件干扰截图与断言。
  deps.stopSelection()
  const outDir = app.isPackaged
    ? join(app.getPath('userData'), 'selftest')
    : join(app.getAppPath(), 'selftest')
  mkdirSync(outDir, { recursive: true })
  const mock = await startMockServer()
  try {
    deps.usage.clear()
    const installedApps = await listInstalledApps(true)
    const runningApps = installedApps.filter((app) => app.running).length
    console.log(
      'SELFTEST_APPS',
      JSON.stringify({
        count: installedApps.length,
        running: runningApps,
        sample: installedApps.slice(0, 6).map((app) => app.name)
      })
    )
    if (process.platform === 'win32' && installedApps.length === 0) {
      throw new Error('应用扫描结果为空')
    }
    process.env.ZHUJIE_DEMO_APPS = '1'
    const costCheck = estimateCostCny({
      model: 'deepseek-flash',
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
      local: false
    })
    if (Math.abs(costCheck - 10) > 0.000001) throw new Error('费用估算异常')

    const marker = '这是选中的关键句'
    const marked = markSelection(marker, `前文${marker}后文`)
    const syntheticContext = `前文${'甲'.repeat(80)}${marker}${'乙'.repeat(80)}`
    const promptWithContext = buildUserMessage({
      mode: 'annotate',
      text: marker,
      context: syntheticContext,
      contextChars: 300
    })
    const promptOk =
      marked.includes(`【选中】${marker}【/选中】`) &&
      promptWithContext.includes(`【选中】${marker}【/选中】`) &&
      buildSystemPrompt({ mode: 'annotate', annotatePrompt: 'x', hasContext: true }).includes(
        '文章片段'
      )
    const contextProbeResult = {
      promptOk,
      note: 'UIA 读取依赖目标应用，运行时自动回退'
    }
    console.log('SELFTEST_CONTEXT', JSON.stringify(contextProbeResult))
    if (!promptOk) throw new Error('上下文提示词构建失败')

    deps.settings.saveProvider({
      id: 'custom',
      name: '自测 Mock 服务',
      kind: 'openai',
      baseUrl: `http://127.0.0.1:${mock.port}/v1`
    })
    deps.settings.setModels('custom', ['mock-annotator', 'mock-annotator-2'])
    deps.settings.update({
      language: 'zh-CN',
      answerLanguage: 'auto',
      enabled: true,
      localOnly: true,
      filterMode: 'all',
      useContext: false,
      defaultProviderId: 'custom',
      defaultModel: 'mock-annotator'
    })
    await new Promise((r) => setTimeout(r, 700))

    deps.settings.update({ filterMode: 'whitelist', whitelist: ['其他应用'] })
    handleSelection({
      text: '这段文字来自一个不在白名单里的应用。',
      programName: '未授权应用',
      endBottom: { x: 600, y: 360 },
      posLevel: 3
    })
    await new Promise((r) => setTimeout(r, 200))
    if (deps.windows.chipBounds()) throw new Error('应用白名单未生效')
    deps.settings.update({ filterMode: 'all', whitelist: [] })

    handleSelection({
      text: '注意力机制让模型在处理每个词时，能够按相关性分配权重。',
      programName: '自测阅读器',
      startTop: { x: 300, y: 300 },
      startBottom: { x: 300, y: 330 },
      endTop: { x: 700, y: 300 },
      endBottom: { x: 700, y: 330 },
      mousePosEnd: { x: 700, y: 330 },
      posLevel: 3
    })
    await new Promise((r) => setTimeout(r, 800))
    await captureWindow(deps.windows.chip, join(outDir, 'chip.png'))
    const firstDone = waitForPanelDone()
    const chip = deps.windows.chip
    if (!chip) throw new Error('注解小框未创建')
    const chipApi = await chip.webContents.executeJavaScript('Object.keys(window.zhujie).sort()')
    if (JSON.stringify(chipApi) !== JSON.stringify(['chipClick', 'getLocale', 'onAppear'])) {
      throw new Error('小框 preload 权限不符合预期')
    }
    chip.webContents.sendInputEvent({ type: 'mouseDown', x: 29, y: 22, button: 'left', clickCount: 1 })
    chip.webContents.sendInputEvent({ type: 'mouseUp', x: 29, y: 22, button: 'left', clickCount: 1 })
    await firstDone
    await new Promise((r) => setTimeout(r, 400))
    await captureWindow(deps.windows.panel, join(outDir, 'panel.png'))

    const secondDone = waitForPanelDone()
    if (!switchPanelModel('custom', 'mock-annotator-2')) throw new Error('切换模型失败')
    await secondDone
    await new Promise((r) => setTimeout(r, 400))
    await captureWindow(deps.windows.panel, join(outDir, 'panel-switch.png'))

    deps.windows.closePanel()
    await new Promise((r) => setTimeout(r, 300))
    handleSelection({
      text: '注意力机制让模型在处理每个词时，能够按相关性分配权重。',
      programName: '自测阅读器',
      startTop: { x: 300, y: 300 },
      startBottom: { x: 300, y: 330 },
      endTop: { x: 700, y: 300 },
      endBottom: { x: 700, y: 330 },
      mousePosEnd: { x: 700, y: 330 },
      posLevel: 3
    })
    await new Promise((r) => setTimeout(r, 500))
    const askChip = deps.windows.chip
    if (!askChip) throw new Error('提问小框未创建')
    const askDone = waitForPanelDone()
    askChip.webContents.sendInputEvent({ type: 'mouseDown', x: 83, y: 22, button: 'left', clickCount: 1 })
    askChip.webContents.sendInputEvent({ type: 'mouseUp', x: 83, y: 22, button: 'left', clickCount: 1 })
    await new Promise((r) => setTimeout(r, 700))
    await captureWindow(deps.windows.panel, join(outDir, 'panel-ask.png'))
    void askPanelQuestion('这段文字里的注意力权重是什么意思？')
    await askDone
    const secondAskDone = waitForPanelDone()
    void askPanelQuestion('再展开第二点')
    await secondAskDone
    await new Promise((r) => setTimeout(r, 400))
    const turnsAnnotation = getActiveAnnotation()
    if (!turnsAnnotation || turnsAnnotation.turns.length !== 2) {
      throw new Error('多轮追问记忆不符合预期')
    }
    console.log('SELFTEST_TURNS', JSON.stringify({ turns: turnsAnnotation.turns.length }))
    const favoriteClicked = await deps.windows.panel?.webContents.executeJavaScript(
      "document.querySelector('.icon-btn.star')?.click(); true"
    )
    await new Promise((r) => setTimeout(r, 300))
    if (!favoriteClicked || deps.favorites.list().length !== 1) {
      throw new Error('收藏按钮或收藏存储不符合预期')
    }
    const favorite = deps.favorites.list()[0]
    if (!favorite.question?.includes('再展开第二点')) {
      throw new Error('收藏内容不是当前问题')
    }
    console.log(
      'SELFTEST_FAVORITE',
      JSON.stringify({ count: deps.favorites.list().length, question: favorite.question })
    )
    await captureWindow(deps.windows.panel, join(outDir, 'panel-ask-answer.png'))
    const panelContents = deps.windows.panel?.webContents
    if (panelContents) {
      const panelApi = await panelContents.executeJavaScript('Object.keys(window.zhujie).sort()')
      const forbidden = ['listHistory', 'updateSettings', 'saveProvider', 'clearHistory', 'quit'].filter(
        (key) => panelApi.includes(key)
      )
      if (forbidden.length > 0) throw new Error(`面板 preload 暴露了敏感能力：${forbidden.join(',')}`)
      await panelContents.executeJavaScript("location.href='file:///C:/Windows/win.ini'")
      await new Promise((r) => setTimeout(r, 400))
      const urlAfter = panelContents.isDestroyed() ? '' : panelContents.getURL()
      if (!urlAfter.includes('#panel')) throw new Error('面板导航防护未生效')
      console.log(
        'SELFTEST_PANEL_SECURITY',
        JSON.stringify({ api: panelApi, urlAfter })
      )
      await panelContents.executeJavaScript("document.querySelector('.icon-btn.pin')?.click()")
      await new Promise((r) => setTimeout(r, 250))
      await captureWindow(deps.windows.panel, join(outDir, 'panel-pinned.png'))
      await panelContents.executeJavaScript("document.querySelector('.icon-btn.pin')?.click()")
      await new Promise((r) => setTimeout(r, 150))
    }
    deps.windows.closePanel()
    await new Promise((r) => setTimeout(r, 200))

    if (!isLocalBaseUrl('http://127.0.0.1:11434') || isLocalBaseUrl('https://api.openai.com/v1')) {
      throw new Error('仅本机地址判断异常')
    }
    const summaryAfter = deps.usage.summary()
    if (
      summaryAfter.total.requests !== 4 ||
      summaryAfter.total.tokens !== 1600 ||
      summaryAfter.byModel.length !== 2
    ) {
      throw new Error('用量记录不符合预期')
    }
    const historyCount = deps.history.list().length
    if (historyCount !== 4) throw new Error('历史记录数量不符合预期')
    console.log('SELFTEST_HISTORY', JSON.stringify({ count: historyCount, costCheck }))

    deps.usage.add({
      id: deps.usage.newId(),
      ts: Date.now(),
      programName: '自测阅读器',
      providerId: 'deepseek',
      providerName: 'DeepSeek（计费样例）',
      model: 'deepseek-flash',
      chars: 20,
      promptTokens: 800,
      completionTokens: 500,
      totalTokens: 1300,
      estimated: false,
      cost: 0.0042,
      latencyMs: 1800,
      ok: true
    })
    console.log('SELFTEST_COST_SAMPLE', 0.0042)

    deps.settings.update({ useContext: true, contextChars: 300 })
    deps.settings.clearDetectedApps()
    deps.windows.openSettings()
    await new Promise((r) => setTimeout(r, 2200))
    const settingsApi = await deps.windows.settings?.webContents.executeJavaScript(
      'Object.keys(window.zhujie).sort()'
    )
    if (
      !Array.isArray(settingsApi) ||
      !settingsApi.includes('listHistory') ||
      settingsApi.includes('panelAsk') ||
      settingsApi.includes('chipClick') ||
      settingsApi.includes('quit')
    ) {
      throw new Error('设置窗口 preload 权限不符合预期')
    }
    console.log('SELFTEST_SETTINGS_SECURITY', JSON.stringify({ api: settingsApi }))
    await captureWindow(deps.windows.settings, join(outDir, 'deps.settings.png'))

    const settingsContents = deps.windows.settings?.webContents
    if (settingsContents) {
      await settingsContents.executeJavaScript(`(() => {
        const input = document.querySelector('.app-search input');
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, 'Edge');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`)
      await new Promise((r) => setTimeout(r, 400))
      await captureWindow(deps.windows.settings, join(outDir, 'settings-search.png'))
    }

    await clickNav(deps.windows, 1)
    await captureWindow(deps.windows.settings, join(outDir, 'models.png'))
    if (settingsContents) {
      await settingsContents.executeJavaScript("document.querySelectorAll('.mode')[1]?.click()")
      await new Promise((r) => setTimeout(r, 2500))
      await captureWindow(deps.windows.settings, join(outDir, 'models-cloud.png'))
      await settingsContents.executeJavaScript(
        "const g=document.querySelector('.provider-guide'); g?.setAttribute('open',''); g?.scrollIntoView({block:'center'})"
      )
      await new Promise((r) => setTimeout(r, 500))
      await captureWindow(deps.windows.settings, join(outDir, 'provider-guide.png'))
    }
    await clickNav(deps.windows, 2)
    await new Promise((r) => setTimeout(r, 600))
    if (settingsContents) {
      await settingsContents.executeJavaScript(
        "document.querySelector('.depth-options')?.scrollIntoView({block:'center'})"
      )
      await new Promise((r) => setTimeout(r, 400))
    }
    await captureWindow(deps.windows.settings, join(outDir, 'prompt.png'))
    await clickNav(deps.windows, 3)
    if (settingsContents) {
      await new Promise((r) => setTimeout(r, 400))
      const threadInfo = await settingsContents.executeJavaScript(
        "(() => ({ count: document.querySelectorAll('.history-item').length, texts: Array.from(document.querySelectorAll('.history-item')).map((el) => el.textContent || '') }))()"
      )
      if (
        threadInfo.count !== 2 ||
        !threadInfo.texts.every((text: string) => text.includes('2 轮问答'))
      ) {
        throw new Error('历史追问未按对话合并')
      }
      console.log('SELFTEST_HISTORY_THREAD', JSON.stringify(threadInfo))
      await settingsContents.executeJavaScript(
        "document.querySelector('.history-thread-turn .history-actions .link')?.click()"
      )
      await new Promise((r) => setTimeout(r, 500))
      if (deps.favorites.list().length !== 2) throw new Error('历史记录收藏未生效')
      await settingsContents.executeJavaScript(
        "document.querySelector('.history-thread-turn .history-actions .link')?.click()"
      )
      await new Promise((r) => setTimeout(r, 500))
      if (deps.favorites.list().length !== 1) throw new Error('历史记录取消收藏未生效')
      console.log('SELFTEST_HISTORY_FAVORITE', JSON.stringify({ count: deps.favorites.list().length }))
    }
    await captureWindow(deps.windows.settings, join(outDir, 'deps.history.png'))
    await clickNav(deps.windows, 4)
    await new Promise((r) => setTimeout(r, 500))
    await captureWindow(deps.windows.settings, join(outDir, 'deps.favorites.png'))
    await clickNav(deps.windows, 5)
    await captureWindow(deps.windows.settings, join(outDir, 'deps.usage.png'))
    await clickNav(deps.windows, 6)
    await captureWindow(deps.windows.settings, join(outDir, 'about.png'))

    const ollamaProvider = {
      id: 'mock-ollama',
      name: 'Mock Ollama',
      kind: 'ollama' as const,
      baseUrl: `http://127.0.0.1:${mock.port}`,
      models: ['mock-ollama'],
      builtin: false,
      priceIn: 0,
      priceOut: 0
    }
    let ollamaStream = ''
    const ollamaResult = await chat({
      provider: ollamaProvider,
      apiKey: '',
      model: 'mock-ollama',
      system: 'test',
      user: 'test',
      signal: new AbortController().signal,
      onDelta: (chunk) => {
        ollamaStream += chunk
      }
    })
    const ollamaModels = await listModels(ollamaProvider, '')
    console.log(
      'SELFTEST_OLLAMA',
      JSON.stringify({
        tokens: ollamaResult.totalTokens,
        estimated: ollamaResult.estimated,
        streamed: ollamaStream.length,
        models: ollamaModels
      })
    )

    for (let i = 0; i < HISTORY_LIMIT; i += 1) {
      const ask = i % 2 === 0
      deps.history.add({
        id: `selftest-compress-${i}`,
        ts: Date.now() - (HISTORY_LIMIT - i) * 60_000,
        mode: ask ? 'ask' : 'annotate',
        programName: '自测阅读器',
        providerName: 'Mock',
        model: 'mock-ollama',
        text: `第 ${i} 条选中的段落，讨论注意力权重、上下文和模型输出之间的关系。`,
        question: ask ? `第 ${i} 个问题：注意力权重为什么会随上下文变化？` : undefined,
        answer: `第 ${i} 条回答：权重由 Query 与 Key 的相似度决定，经过 Softmax 归一化后分配注意力，因此不同上下文会得到不同结果。`,
        totalTokens: 100,
        cost: 0,
        ok: true
      })
    }
    const historyFile = join(app.getPath('userData'), 'deps.history.jsonl')
    const countHistoryLines = (): number =>
      readFileSync(historyFile, 'utf8')
        .split('\n')
        .filter((line) => line.trim()).length
    const seededHistoryLines = countHistoryLines()
    if (seededHistoryLines > HISTORY_LIMIT + HISTORY_REWRITE_BATCH) {
      throw new Error('历史文件未按批次压缩，出现无界增长')
    }
    console.log('SELFTEST_HISTORY_FILE', JSON.stringify({ lines: seededHistoryLines }))
    deps.windows.settings?.webContents.send('history:changed')
    await clickNav(deps.windows, 3)
    await new Promise((r) => setTimeout(r, 700))
    await captureWindow(deps.windows.settings, join(outDir, 'history-full.png'))

    const compressResult = await compressHistory({
      history: deps.history,
      usage: deps.usage,
      provider: ollamaProvider,
      apiKey: '',
      model: 'mock-ollama',
      keepRecent: HISTORY_KEEP_RECENT
    })
    deps.windows.settings?.webContents.send('history:changed')
    deps.windows.settings?.webContents.send('usage:changed')
    await new Promise((r) => setTimeout(r, 700))
    await captureWindow(deps.windows.settings, join(outDir, 'history-compressed.png'))
    const compressedSummaries = deps.history.listSummaries()
    const compactedHistoryLines = countHistoryLines()
    if (compactedHistoryLines !== HISTORY_KEEP_RECENT) {
      throw new Error('历史压缩后文件未同步重写')
    }
    console.log('SELFTEST_HISTORY_COMPACT', JSON.stringify({ lines: compactedHistoryLines }))
    if (compressResult.compressed !== HISTORY_LIMIT - HISTORY_KEEP_RECENT) {
      throw new Error('历史压缩条数不符合预期')
    }
    console.log(
      'SELFTEST_HISTORY_AFTER_COMPRESS',
      JSON.stringify({
        count: deps.history.list().length,
        keep: HISTORY_KEEP_RECENT,
        compressed: compressResult.compressed
      })
    )
    if (deps.history.list().length !== HISTORY_KEEP_RECENT) throw new Error('历史压缩后保留条数不符合预期')
    if (compressedSummaries.length !== 1) throw new Error('历史压缩摘要未保存')
    if (compressedSummaries[0].sourceCount !== HISTORY_LIMIT - HISTORY_KEEP_RECENT) {
      throw new Error('历史压缩摘要来源数量不符合预期')
    }
    if (!compressedSummaries[0].summary.includes('注意力')) {
      throw new Error('历史压缩摘要内容不符合预期')
    }
    if (
      !isFreeModel('ollama', 'any-model', true) ||
      !isFreeModel('lmstudio', 'any-model', true) ||
      !isFreeModel('zhipu', 'glm-4-flash', false) ||
      isFreeModel('deepseek', 'deepseek-flash', false)
    ) {
      throw new Error('免费模型标识判断异常')
    }
    console.log(
      'SELFTEST_COMPRESS',
      JSON.stringify({
        compressed: compressResult.compressed,
        kept: compressResult.kept,
        summaries: compressedSummaries.length,
        summaryChars: compressedSummaries[0].summary.length,
        tokens: compressedSummaries[0].totalTokens
      })
    )

    deps.windows.settings?.hide()
    await new Promise((r) => setTimeout(r, 250))

    deps.settings.update({ answerDepth: 'standard' })
    handleSelection({
      text: '注意力权重会随上下文变化。',
      programName: '自测阅读器',
      startTop: { x: 300, y: 300 },
      startBottom: { x: 300, y: 330 },
      endTop: { x: 700, y: 300 },
      endBottom: { x: 700, y: 330 },
      mousePosEnd: { x: 700, y: 330 },
      posLevel: 3
    })
    await new Promise((r) => setTimeout(r, 500))
    const depthChip = deps.windows.chip
    if (!depthChip) throw new Error('增强模式测试小框未创建')
    const depthFirstDone = waitForPanelDone()
    depthChip.webContents.sendInputEvent({ type: 'mouseDown', x: 29, y: 22, button: 'left', clickCount: 1 })
    depthChip.webContents.sendInputEvent({ type: 'mouseUp', x: 29, y: 22, button: 'left', clickCount: 1 })
    await depthFirstDone
    const depthSecondDone = waitForPanelDone()
    const depthAccepted = await deps.windows.panel?.webContents.executeJavaScript(
      "window.zhujie.panelSetDepth('deep')"
    )
    if (!depthAccepted) throw new Error('增强模式切换未被接受')
    await depthSecondDone
    await new Promise((r) => setTimeout(r, 300))
    const depthUi = await deps.windows.panel?.webContents.executeJavaScript(
      "(() => ({ active: Boolean(document.querySelector('.icon-btn.depth.active')), badge: Array.from(document.querySelectorAll('.depth-badge')).map((el) => el.textContent || '').join('') }))()"
    )
    if (!depthUi?.active || !String(depthUi.badge).includes('增强')) {
      throw new Error('增强模式界面状态未生效')
    }
    const latestDepth = deps.history.list(10)[0]?.depth
    if (latestDepth !== 'deep') throw new Error('增强模式未写入历史记录')
    console.log('SELFTEST_DEPTH', JSON.stringify({ active: depthUi.active, depth: latestDepth }))
    await captureWindow(deps.windows.panel, join(outDir, 'panel-deep.png'))

    deps.windows.closePanel()
    deps.settings.update({ answerDepth: 'standard' })

    const summary = deps.usage.summary()
    writeFileSync(
      join(outDir, 'result.json'),
      JSON.stringify(
        {
          state: deps.state(),
          usage: summary,
          ollama: {
            tokens: ollamaResult.totalTokens,
            estimated: ollamaResult.estimated,
            models: ollamaModels
          },
          apps: {
            count: installedApps.length,
            running: runningApps,
            sample: installedApps.slice(0, 10).map((app) => app.name)
          },
          history: {
            count: deps.history.list().length,
            summaries: compressedSummaries.length,
            compressed: compressResult.compressed,
            costCheck
          },
          favorites: {
            count: deps.favorites.list().length
          },
          context: contextProbeResult
        },
        null,
        2
      ),
      'utf8'
    )
    console.log(
      'SELFTEST_OK',
      JSON.stringify({
        requests: summary.total.requests,
        tokens: summary.total.tokens,
        models: summary.byModel.map((m) => m.key),
        hook: deps.hookStatus(),
        screenshot: join(outDir, 'panel.png')
      })
    )
    mock.close()
    deps.windows.markQuitting()
    app.exit(0)
  } catch (error) {
    console.error('SELFTEST_FAIL', error)
    mock.close()
    deps.windows.markQuitting()
    app.exit(1)
  }
}

async function clickNav(windows: WindowManager, index: number): Promise<void> {
  const contents = windows.settings?.webContents
  if (!contents) return
  await contents.executeJavaScript(`document.querySelectorAll('.nav-item')[${index}]?.click()`)
  await new Promise((r) => setTimeout(r, 400))
}

async function captureWindow(win: BrowserWindow | null, file: string): Promise<void> {
  if (!win || win.isDestroyed()) return
  const image = await win.webContents.capturePage()
  writeFileSync(file, image.toPNG())
}