import { clipboard } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  askPanelQuestion,
  getActiveAnnotation,
  handleSelection,
  switchPanelModel,
  waitForPanelDone
} from './annotationFlow.ts'
import type { SettingsStore } from './settings.ts'
import type { WindowManager } from './windows.ts'
import type { MockServer } from './selftestMock.ts'
import type { FavoriteStore } from './favorites.ts'

export interface GuiAcceptanceDeps {
  windows: WindowManager
  settings: SettingsStore
  favorites: FavoriteStore
  mock: MockServer
  log: (line: string) => void
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text, 'utf8')
}

function selectText(text: string): void {
  handleSelection({
    text,
    programName: '自测阅读器',
    startTop: { x: 300, y: 300 },
    startBottom: { x: 300, y: 330 },
    endTop: { x: 700, y: 300 },
    endBottom: { x: 700, y: 330 },
    mousePosEnd: { x: 700, y: 330 },
    posLevel: 3
  })
}

async function openPanel(windows: WindowManager, text: string, ask = false): Promise<void> {
  selectText(text)
  await sleep(500)
  const chip = windows.chip
  if (!chip) throw new Error('GUI 验收：小框未创建')
  const done = waitForPanelDone()
  chip.webContents.sendInputEvent({
    type: 'mouseDown',
    x: ask ? 83 : 29,
    y: 22,
    button: 'left',
    clickCount: 1
  })
  chip.webContents.sendInputEvent({
    type: 'mouseUp',
    x: ask ? 83 : 29,
    y: 22,
    button: 'left',
    clickCount: 1
  })
  await done
  await sleep(200)
}

async function panelEval(windows: WindowManager, expression: string): Promise<unknown> {
  const panel = windows.panel
  if (!panel) throw new Error('GUI 验收：面板不存在')
  return panel.webContents.executeJavaScript(expression)
}

async function askAndWait(question: string): Promise<void> {
  const done = waitForPanelDone()
  void askPanelQuestion(question)
  await done
  await sleep(150)
}

function lastMessage(mock: MockServer): { system: string; user: string } {
  const last = mock.requests[mock.requests.length - 1]
  const body = last?.body as
    | { messages?: Array<{ role?: string; content?: string }> }
    | null
    | undefined
  const messages = body?.messages ?? []
  return {
    system: messages.find((item) => item.role === 'system')?.content ?? '',
    user: messages.find((item) => item.role === 'user')?.content ?? ''
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`GUI 验收失败：${message}`)
}

export async function runGuiAcceptance(deps: GuiAcceptanceDeps): Promise<void> {
  const { windows, settings, favorites, mock, log } = deps
  const mvn = spawnSync('mvn', ['-v'], { shell: true, encoding: 'utf8' })
  const canCompile = mvn.status === 0
  log(`SELFTEST_GUI_COMPILE ${JSON.stringify({ canCompile })}`)

  const root = mkdtempSync(join(tmpdir(), 'zhujie-gui-accept-'))
  const current = join(root, 'current')
  const reference = join(root, 'reference')
  const pom = `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>com.example</groupId><artifactId>gui-accept</artifactId><version>1.0.0</version><properties><maven.compiler.source>17</maven.compiler.source><maven.compiler.target>17</maven.compiler.target><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties></project>`
  write(join(current, 'pom.xml'), pom)
  write(
    join(current, 'src/main/java/com/example/demo/Broken.java'),
    `package com.example.demo;\n\npublic class Broken {\n    public static void main(String[] args) {\n        int value = missingSymbol;\n    }\n}\n`
  )
  write(
    join(current, 'src/main/java/com/example/demo/service/JwtService.java'),
    `package com.example.demo.service;\n\npublic class JwtService {\n    public String issue() { return "current"; }\n}\n`
  )
  write(
    join(reference, 'src/main/java/com/example/conduit/service/JwtService.java'),
    `package com.example.conduit.service;\n\npublic class JwtService {\n    // REFERENCE_IMPL_MARKER\n    public String issue() { return "reference"; }\n}\n`
  )
  // 慢编译夹具里必须用 && 而不是 &：取消时 ping 会被强杀，& 是无条件连接符，
  // cmd 仍会执行后面的 echo，于是「已取消」和「产物已生成」同时成立，断言永远失败。
  const slow = join(root, 'slow')
  write(
    join(slow, 'pom.xml'),
    `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>com.example</groupId><artifactId>gui-slow</artifactId><version>1.0.0</version><build><plugins><plugin><groupId>org.codehaus.mojo</groupId><artifactId>exec-maven-plugin</artifactId><version>3.1.0</version><executions><execution><phase>generate-sources</phase><goals><goal>exec</goal></goals><configuration><executable>cmd</executable><arguments><argument>/c</argument><argument>ping -n 6 127.0.0.1 &gt;nul &amp;&amp; echo done &gt; marker.txt</argument></arguments></configuration></execution></executions></plugin></plugins></build></project>`
  )

  try {
    settings.update({
      domainMode: 'general',
      answerDepth: 'standard',
      useContext: false,
      currentProjectPath: '',
      referenceProjectPath: '',
      fullProjectDiagnosis: false
    })
    await openPanel(windows, '注意力机制让模型在处理每个词时，能够按相关性分配权重。')
    const generalIcons = (await panelEval(
      windows,
      `(() => ({
        programming: document.querySelectorAll('.icon-btn.domain,.icon-btn.check,.icon-btn.scan').length,
        files: document.querySelectorAll('input[type=file]').length,
        attach: document.body.innerText.includes('附加报错文件')
      }))()`
    )) as { programming: number; files: number; attach: boolean }
    assert(generalIcons.programming === 0, '通用模式出现了编程图标')
    assert(generalIcons.files === 0 && !generalIcons.attach, '面板仍有附加文件入口')
    log(`SELFTEST_GUI_GENERAL ${JSON.stringify(generalIcons)}`)
    await askAndWait('这段文字主要讲什么？')
    const generalAsk = lastMessage(mock)
    assert(
      generalAsk.user.indexOf('【用户当前的问题】') <
        generalAsk.user.indexOf('【可参考的选中文字】'),
      '通用提问没有把问题放在最前面'
    )
    assert(
      /当前问题才是主角|直接回答当前问题/.test(`${generalAsk.system}\n${generalAsk.user}`),
      '通用提问没有使用以问题为中心的提示词'
    )
    log('SELFTEST_GUI_ASK_CENTERED ok')
    windows.closePanel()
    await sleep(200)

    settings.update({
      domainMode: 'programming',
      answerDepth: 'standard',
      currentProjectPath: current,
      referenceProjectPath: reference,
      projectMode: 'retrieve',
      fullProjectDiagnosis: false
    })
    await openPanel(windows, 'missingSymbol')
    const programmingIcons = (await panelEval(
      windows,
      `(() => ({
        domain: Boolean(document.querySelector('.icon-btn.domain')),
        check: Boolean(document.querySelector('.icon-btn.check')),
        scan: Boolean(document.querySelector('.icon-btn.scan')),
        files: document.querySelectorAll('input[type=file]').length,
        attach: document.body.innerText.includes('附加报错文件')
      }))()`
    )) as { domain: boolean; check: boolean; scan: boolean; files: number; attach: boolean }
    assert(
      programmingIcons.domain && programmingIcons.check && programmingIcons.scan,
      '编程模式缺少编程/轻量/全盘图标'
    )
    assert(programmingIcons.files === 0 && !programmingIcons.attach, '编程面板仍有附加文件入口')
    log(`SELFTEST_GUI_PROGRAMMING ${JSON.stringify(programmingIcons)}`)

    const beforeConcept = mock.requests.length
    await askAndWait('这个变量是什么意思？')
    log(`SELFTEST_GUI_TURNS ${JSON.stringify({ step: 'concept', turns: getActiveAnnotation()?.turns.length })}`)
    assert(mock.requests.length > beforeConcept, '未派发概念提问')
    const concept = lastMessage(mock)
    assert(
      concept.user.indexOf('【用户当前的问题】') < concept.user.indexOf('【可参考的选中文字】'),
      '编程提问没有把问题放在最前面'
    )
    assert(
      !/编译命令|编译退出码/.test(`${concept.system}\n${concept.user}`),
      '未勾选检查时仍然执行了编译'
    )
    log('SELFTEST_GUI_NO_AUTO_COMPILE ok')

    await panelEval(windows, `window.zhujie.panelSetLightCheck(true)`)
    await sleep(150)
    let pressed = (await panelEval(
      windows,
      `({ check: document.querySelector('.icon-btn.check')?.getAttribute('aria-pressed'), scan: document.querySelector('.icon-btn.scan')?.getAttribute('aria-pressed') })`
    )) as { check: string | null; scan: string | null }
    assert(pressed.check === 'true' && pressed.scan === 'false', '轻量检查未开启')

    await panelEval(windows, `window.zhujie.panelSetFullDiagnosis(true)`)
    await sleep(150)
    pressed = (await panelEval(
      windows,
      `({ check: document.querySelector('.icon-btn.check')?.getAttribute('aria-pressed'), scan: document.querySelector('.icon-btn.scan')?.getAttribute('aria-pressed') })`
    )) as { check: string | null; scan: string | null }
    assert(pressed.check === 'false' && pressed.scan === 'true', '轻量与全盘未互斥')

    await panelEval(
      windows,
      `window.zhujie.panelSetFullDiagnosis(false); window.zhujie.panelSetLightCheck(true)`
    )
    if (canCompile) {
      await askAndWait('为什么编译失败？')
      log(`SELFTEST_GUI_TURNS ${JSON.stringify({ step: 'compile', turns: getActiveAnnotation()?.turns.length })}`)
      const compiled = lastMessage(mock)
      const combined = `${compiled.system}\n${compiled.user}`
      assert(combined.includes('编译命令'), '轻量检查未执行编译')
      assert(combined.includes('编译退出码'), '请求里没有编译退出码')
      assert(combined.includes('Broken.java:[5,') || combined.includes('Broken.java:[6,'), '没有解析到文件:行,列')
      assert(combined.includes('找不到符号'), '编译输出中文丢失或乱码')
      assert(!combined.includes('\uFFFD') && !combined.includes('锟斤拷'), '编译输出出现替换字符')
      log('SELFTEST_GUI_COMPILE_OUTPUT ok')
    } else {
      log('SELFTEST_GUI_COMPILE_OUTPUT skipped')
    }

    pressed = (await panelEval(
      windows,
      `({ check: document.querySelector('.icon-btn.check')?.getAttribute('aria-pressed'), scan: document.querySelector('.icon-btn.scan')?.getAttribute('aria-pressed') })`
    )) as { check: string | null; scan: string | null }
    assert(pressed.check === 'false' && pressed.scan === 'false', '检查开关没有在提问后自动关闭')

    await askAndWait('JwtService 和参考项目里的实现有什么不同？')
    log(`SELFTEST_GUI_TURNS ${JSON.stringify({ step: 'reference', turns: getActiveAnnotation()?.turns.length })}`)
    const referenceMessage = lastMessage(mock)
    const referenceAll = `${referenceMessage.system}\n${referenceMessage.user}`
    assert(referenceAll.includes('com.example.conduit'), '参考项目没有进入上下文')
    assert(referenceAll.includes('REFERENCE_IMPL_MARKER'), '参考实现内容没有进入上下文')
    assert(referenceAll.includes('com.example.demo.service'), '当前项目同文件没有进入上下文')
    log('SELFTEST_GUI_REFERENCE ok')

    await askAndWait('那第二点呢？')
    const reused = lastMessage(mock)
    assert(
      reused.user.includes('【项目上下文未加载】'),
      '短追问仍然带上了项目块，费用没有被控制'
    )
    log('SELFTEST_GUI_FOLLOWUP_CHEAP ok')

    // 诊断领域切换：先等待按钮可用，再记录点击前的 domain 与按钮状态，以有上限的轮询区分「点击未生效」与「IPC/渲染变慢」。
    // 按钮 enabled ⇔ renderer busy=false ⇔ 主进程 a.pending 已清，此时 click 才不会被 setPanelDomain 静默拒绝。
    type DomainButtonState = {
      existed: boolean
      disabled: boolean | null
      ariaPressed: string | null
      className: string | null
    }
    const readDomainButtonExpr = `(() => {
      const button = document.querySelector('.icon-btn.domain')
      if (!button) return { existed: false, disabled: null, ariaPressed: null, className: null }
      return {
        existed: true,
        disabled: button.disabled === true,
        ariaPressed: button.getAttribute('aria-pressed'),
        className: button.className
      }
    })()`

    let domainWaitEnabled = false
    let domainWaitLast: DomainButtonState = {
      existed: false,
      disabled: null,
      ariaPressed: null,
      className: null
    }
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = (await panelEval(windows, readDomainButtonExpr)) as DomainButtonState
      domainWaitLast = state
      log(
        `SELFTEST_GUI_DOMAIN_WAIT_ENABLED ${JSON.stringify({ attempt, existed: state.existed, disabled: state.disabled })}`
      )
      if (state.existed && state.disabled === false) {
        domainWaitEnabled = true
        break
      }
      await sleep(100)
    }
    if (!domainWaitEnabled) {
      log(
        `SELFTEST_GUI_DOMAIN_DIAG ${JSON.stringify({
          waitedEnabled: false,
          existed: domainWaitLast.existed,
          disabled: domainWaitLast.disabled,
          ariaPressed: domainWaitLast.ariaPressed,
          className: domainWaitLast.className
        })}`
      )
      throw new Error(
        `GUI 验收失败：等待领域按钮可用超时（existed=${domainWaitLast.existed} disabled=${domainWaitLast.disabled} ariaPressed=${domainWaitLast.ariaPressed}）`
      )
    }

    const domainBefore = getActiveAnnotation()?.domain
    const domainButtonBefore = (await panelEval(windows, readDomainButtonExpr)) as DomainButtonState
    log(
      `SELFTEST_GUI_DOMAIN_BEFORE ${JSON.stringify({ domain: domainBefore ?? null, ...domainButtonBefore })}`
    )

    await panelEval(windows, `document.querySelector('.icon-btn.domain')?.click()`)
    const domainPollStart = Date.now()
    let afterDomain = getActiveAnnotation()
    let domainElapsedMs = 0
    log(
      `SELFTEST_GUI_DOMAIN_POLL ${JSON.stringify({ attempt: 0, elapsedMs: 0, domain: afterDomain?.domain ?? null })}`
    )
    for (let attempt = 1; attempt <= 20 && afterDomain?.domain !== 'general'; attempt += 1) {
      await sleep(100)
      domainElapsedMs = Date.now() - domainPollStart
      afterDomain = getActiveAnnotation()
      log(
        `SELFTEST_GUI_DOMAIN_POLL ${JSON.stringify({ attempt, elapsedMs: domainElapsedMs, domain: afterDomain?.domain ?? null })}`
      )
    }
    log(
      `SELFTEST_GUI_DOMAIN_DIAG ${JSON.stringify({
        before: domainBefore ?? null,
        after: afterDomain?.domain ?? null,
        elapsedMs: domainElapsedMs,
        buttonExisted: domainButtonBefore.existed,
        buttonDisabled: domainButtonBefore.disabled,
        ariaPressed: domainButtonBefore.ariaPressed
      })}`
    )
    assert(afterDomain?.domain === 'general', '切换领域失败')
    // 防假绿复查：上次固定 200ms 断言失败，需确认 general 不是仅在轮询瞬间成立。
    await sleep(200)
    const domainAfter200Ms = getActiveAnnotation()?.domain
    log(
      `SELFTEST_GUI_DOMAIN_STABILITY ${JSON.stringify({ atPoll: afterDomain?.domain ?? null, after200Ms: domainAfter200Ms ?? null })}`
    )
    assert(domainAfter200Ms === 'general', '切换领域后 200ms 内 domain 被回滚')
    log(`SELFTEST_GUI_TURNS ${JSON.stringify({ step: 'domain', turns: afterDomain?.turns.length })}`)
    await askAndWait('再具体说说')
    log(`SELFTEST_GUI_TURNS ${JSON.stringify({ step: 'followup', turns: getActiveAnnotation()?.turns.length })}`)
    const followUp = lastMessage(mock)
    const followUpAll = `${followUp.system}\n${followUp.user}`
    assert(!followUpAll.includes('本次为增强模式'), '追问仍带深度模板后缀')
    assert(!followUpAll.includes('边界与例外') && !followUpAll.includes('先给出结论，再说明依据'), '追问仍带分节模板')
    assert(
      followUpAll.includes('用户是在追问') || followUpAll.includes('不要套用固定分节'),
      '追问没有使用去模板提示词'
    )
    log('SELFTEST_GUI_FOLLOWUP ok')

    const turnsBeforeModel = getActiveAnnotation()?.turns.length ?? 0
    assert(switchPanelModel(settings.get().defaultProviderId, 'mock-annotator-2'), '切换模型失败')
    await sleep(200)
    assert(
      getActiveAnnotation()?.turns.length === turnsBeforeModel,
      '切换模型后追问数量变化'
    )
    log('SELFTEST_GUI_MODEL_SWITCH ok')

    const turns = getActiveAnnotation()?.turns.length ?? 0
    await sleep(500)
    let favoriteResult: { ok: boolean; favorited?: boolean; error?: string } | null = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      favoriteResult = (await panelEval(
        windows,
        `window.zhujie.panelFavorite()`
      )) as { ok: boolean; favorited?: boolean; error?: string } | null
      if (favoriteResult?.ok) break
      await sleep(400)
    }
    await sleep(300)
    const favorite = favorites.list()[0]
    assert(Boolean(favorite), `收藏没有写入 result=${JSON.stringify(favoriteResult)}`)
    assert(
      favorite.thread?.length === turns,
      `收藏没有保存完整追问 turns=${turns} thread=${favorite.thread?.length ?? 'none'} count=${favorites.list().length} result=${JSON.stringify(favoriteResult)}`
    )
    log(`SELFTEST_GUI_FAVORITE ${JSON.stringify({ turns, thread: favorite.thread?.length })}`)

    clipboard.writeText('probe')
    const clipboardOk = clipboard.readText() === 'probe'
    log(`SELFTEST_GUI_CLIPBOARD ${JSON.stringify({ ok: clipboardOk })}`)
    const iconTitles = await panelEval(
      windows,
      `[...document.querySelectorAll('.icon-btn')].map((button) => button.title || '')`
    )
    log(`SELFTEST_GUI_ICONS ${JSON.stringify(iconTitles)}`)
    await panelEval(
      windows,
      `[...document.querySelectorAll('.icon-btn')].find((button) => (button.title || '').includes('复制'))?.click()`
    )
    await sleep(250)
    const copied = clipboard.readText()
    if (clipboardOk) {
      assert(copied.length > 40, '复制完整对话为空')
      assert(copied.includes('再具体说说'), '复制内容缺少追问')
      log(
        `SELFTEST_GUI_COPY ${JSON.stringify({ chars: copied.length, separators: (copied.match(/---/g) ?? []).length })}`
      )
    } else {
      log('SELFTEST_GUI_COPY skipped')
    }

    settings.update({
      domainMode: 'programming',
      currentProjectPath: slow,
      referenceProjectPath: '',
      answerDepth: 'standard',
      fullProjectDiagnosis: false
    })
    await openPanel(windows, 'missingSymbol')
    await panelEval(windows, `window.zhujie.panelSetLightCheck(true)`)
    void askPanelQuestion('慢编译取消测试')
    await sleep(1200)
    windows.closePanel()
    await sleep(6500)
    assert(!existsSync(join(slow, 'marker.txt')), '关闭面板没有中止编译')
    assert(getActiveAnnotation() === null, '关闭面板后仍保留编译状态')
    log('SELFTEST_GUI_COMPILE_CANCEL ok')

    settings.update({ domainMode: 'general', currentProjectPath: '', referenceProjectPath: '' })
    await openPanel(windows, '注意力机制让模型在处理每个词时，能够按相关性分配权重。')
    mock.delayMs = 3000
    void askPanelQuestion('关闭面板测试')
    await sleep(500)
    windows.closePanel()
    await sleep(1200)
    assert(getActiveAnnotation() === null, '关闭面板后仍保留活动注解')
    assert(windows.panel === null, '关闭面板后窗口仍存在')
    assert(!windows.chip?.isVisible(), '关闭面板后小框仍可见')
    mock.delayMs = 0
    log('SELFTEST_GUI_CLOSE ok')
    await sleep(1500)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
