import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  isIdeProgram,
  isJetBrainsProgram,
  isVscodeProgram,
  readIdeContext,
  readIdeFileContext,
  vscodeRecentProjects,
  vscodeTitleFile,
  vscodeTitleProject
} from '../src/main/ideContext.ts'

test('JetBrains IDE 程序名识别', () => {
  assert.equal(isIdeProgram('idea64.exe'), true)
  assert.equal(isIdeProgram('pycharm64.exe'), true)
  assert.equal(isIdeProgram('chrome.exe'), false)
})

test('VSCode 家族程序名识别，JetBrains 判定不受影响', () => {
  for (const name of ['Code.exe', 'code.exe', 'Code - Insiders.exe', 'VSCodium.exe', 'Cursor.exe']) {
    assert.equal(isVscodeProgram(name), true, `${name} 应识别为 VSCode 家族`)
    assert.equal(isIdeProgram(name), true, `${name} 应走 IDE 回落链路`)
    assert.equal(isJetBrainsProgram(name), false, `${name} 不是 JetBrains`)
  }
  assert.equal(isVscodeProgram('Code Helper.exe'), false)
  assert.equal(isVscodeProgram('chrome.exe'), false)
  for (const name of ['idea64.exe', 'pycharm64.exe', 'AndroidStudio64.exe']) {
    assert.equal(isJetBrainsProgram(name), true, `${name} 的 JetBrains 判定不能回归`)
    assert.equal(isVscodeProgram(name), false)
  }
})

/** 真实路径 → VSCode 的 file:/// 形式 URI（盘符冒号、空格、中文都会被编码）。 */
function toFileUri(target: string): string {
  return `file:///${target.split(/[\\/]/).map(encodeURIComponent).join('/')}`
}

test('VSCode 窗口标题解析：项目名在最后、文件名在第一', () => {
  assert.equal(vscodeTitleProject('App.tsx - myapp - Visual Studio Code'), 'myapp')
  assert.equal(vscodeTitleFile('App.tsx - myapp - Visual Studio Code'), 'App.tsx')
  // 没打开文件：只有项目名
  assert.equal(vscodeTitleProject('myapp - Visual Studio Code'), 'myapp')
  assert.equal(vscodeTitleFile('myapp - Visual Studio Code'), '')
  // Cursor / VSCodium / Insiders 的应用名后缀同样要去掉
  assert.equal(vscodeTitleProject('a.ts - demo - Cursor'), 'demo')
  assert.equal(vscodeTitleFile('a.ts - demo - Cursor'), 'a.ts')
  assert.equal(vscodeTitleProject('a.ts - demo - VSCodium'), 'demo')
  assert.equal(vscodeTitleProject('a.ts - demo - Visual Studio Code - Insiders'), 'demo')
  // 未保存圆点
  assert.equal(vscodeTitleFile('● main.py - 中文 项目 - Visual Studio Code'), 'main.py')
  assert.equal(vscodeTitleProject('● main.py - 中文 项目 - Visual Studio Code'), '中文 项目')
  // 空标题不能造出假项目名
  assert.equal(vscodeTitleProject(''), '')
  assert.equal(vscodeTitleFile(''), '')
})

test('VSCode 最近项目：folder/workspace 两种形态都能还原，坏数据只跳过', () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-vscode-test-'))
  try {
    const plain = join(root, 'proj', 'myapp')
    const spaced = join(root, 'proj', '中文 项目')
    const multi = join(root, 'proj', 'multi-root')
    for (const dir of [plain, spaced, multi]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(multi, 'team.code-workspace'), '{}', 'utf8')

    const appData = join(root, 'appdata')
    const storage = join(appData, 'Code', 'User', 'globalStorage', 'storage.json')
    mkdirSync(join(appData, 'Code', 'User', 'globalStorage'), { recursive: true })
    writeFileSync(
      storage,
      JSON.stringify({
        windowsState: {
          openedWindows: [
            { folder: toFileUri(plain) },
            { folder: toFileUri(spaced) },
            { workspace: toFileUri(join(multi, 'team.code-workspace')) },
            // 已被删除的项目目录要过滤掉
            { folder: toFileUri(join(root, 'proj', 'gone')) },
            // 结构异常条目不能炸
            { folder: 42 },
            null
          ]
        }
      }),
      'utf8'
    )

    const badJson = join(appData, 'Cursor', 'User', 'globalStorage', 'storage.json')
    mkdirSync(join(appData, 'Cursor', 'User', 'globalStorage'), { recursive: true })
    writeFileSync(badJson, '{ not json', 'utf8')
    const noState = join(appData, 'VSCodium', 'User', 'globalStorage', 'storage.json')
    mkdirSync(join(appData, 'VSCodium', 'User', 'globalStorage'), { recursive: true })
    writeFileSync(noState, JSON.stringify({ other: true }), 'utf8')

    const projects = vscodeRecentProjects([storage, badJson, noState, join(root, 'missing.json')])
    const paths = projects.map((project) => project.path)
    assert.deepEqual(paths, [plain, spaced, multi])
    assert.deepEqual(
      projects.map((project) => project.title),
      ['myapp', '中文 项目', 'multi-root']
    )
    // 坏文件不应阻断其它文件的结果
    assert.equal(vscodeRecentProjects([badJson]).length, 0)
    assert.equal(vscodeRecentProjects([noState]).length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('VSCode 窗口按标题从最近项目里找到文件并读取上下文', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-vscode-test-'))
  try {
    const project = join(root, 'proj', '中文 项目')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(
      join(project, 'src', 'app.ts'),
      'export function greet(name: string): string {\n  return `hello ${name}`\n}\n',
      'utf8'
    )
    const storage = join(root, 'storage.json')
    writeFileSync(
      storage,
      JSON.stringify({ windowsState: { openedWindows: [{ folder: toFileUri(project) }] } }),
      'utf8'
    )
    const windowTitle = 'app.ts - 中文 项目 - Visual Studio Code'
    const context = await readIdeContext('Code.exe', windowTitle, 'hello ${name}', 80, [], [storage])
    assert.ok(context)
    assert.match(context, /export function greet/)
    const fileContext = await readIdeFileContext('Code.exe', windowTitle, 'hello ${name}', 80, [], [storage])
    assert.equal(fileContext?.path, join(project, 'src', 'app.ts'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('VSCode 标题里没有文件名时不做全盘猜测，返回空', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-vscode-test-'))
  try {
    const project = join(root, 'proj', 'myapp')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, 'app.ts'), 'const a = 1\n', 'utf8')
    const storage = join(root, 'storage.json')
    writeFileSync(
      storage,
      JSON.stringify({ windowsState: { openedWindows: [{ folder: toFileUri(project) }] } }),
      'utf8'
    )
    const context = await readIdeContext(
      'Code.exe',
      'myapp - Visual Studio Code',
      'const a = 1',
      80,
      [],
      [storage]
    )
    assert.equal(context, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('IDEA 无 UIA 文本时按窗口标题从磁盘取上下文', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-ide-test-'))
  const oldAppData = process.env.APPDATA
  try {
    const project = join(root, 'projects', 'demo')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(
      join(project, 'src', 'App.java'),
      'public class App {\n  public static void main(String[] args) {\n    System.out.println("hello");\n  }\n}\n',
      'utf8'
    )
    const config = join(root, 'JetBrains', 'IntelliJIdea2026.1', 'options')
    mkdirSync(config, { recursive: true })
    const projectKey = project.replace(/\\/g, '/')
    writeFileSync(
      join(config, 'recentProjects.xml'),
      `<application><component name="RecentProjectsManager"><option name="additionalInfo"><map>` +
        `<entry key="${projectKey}"><value><RecentProjectMetaInfo frameTitle="demo – App.java" />` +
        `</value></entry></map></option></component></application>`,
      'utf8'
    )
    process.env.APPDATA = root
    const context = await readIdeContext(
      'idea64.exe',
      'demo – App.java',
      'System.out.println("hello");',
      80
    )
    assert.ok(context)
    assert.match(context, /System\.out\.println\("hello"\)/)
    assert.match(context, /public static void main/)
    const fileContext = await readIdeFileContext(
      'idea64.exe',
      'demo – App.java',
      'System.out.println("hello");',
      80
    )
    assert.equal(fileContext?.path, join(project, 'src', 'App.java'))
    assert.match(fileContext?.text ?? '', /System\.out\.println\("hello"\)/)
  } finally {
    if (oldAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = oldAppData
    rmSync(root, { recursive: true, force: true })
  }
})

test('IDEA 文件里找不到选中文字时返回空', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-ide-test-'))
  const oldAppData = process.env.APPDATA
  try {
    const project = join(root, 'projects', 'demo')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, 'App.java'), 'class App {}\n', 'utf8')
    const config = join(root, 'JetBrains', 'IntelliJIdea2026.1', 'options')
    mkdirSync(config, { recursive: true })
    const projectKey = project.replace(/\\/g, '/')
    writeFileSync(
      join(config, 'recentProjects.xml'),
      `<entry key="${projectKey}"><value><RecentProjectMetaInfo frameTitle="demo – App.java" /></value></entry>`,
      'utf8'
    )
    process.env.APPDATA = root
    const context = await readIdeContext('idea64.exe', 'demo – App.java', 'not-in-file', 80)
    assert.equal(context, null)
  } finally {
    if (oldAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = oldAppData
    rmSync(root, { recursive: true, force: true })
  }
})

test('窗口标题匹配不到最近项目时，用锁定的项目路径兜底读上下文', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhujie-ide-test-'))
  const oldAppData = process.env.APPDATA
  try {
    const project = join(root, 'locked', 'demo1')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(
      join(project, 'src', 'BookService.java'),
      'public class BookService {\n  public void borrowBook(Long id) { /* borrow */ }\n}\n',
      'utf8'
    )
    process.env.APPDATA = join(root, 'empty-appdata')
    const context = await readIdeContext(
      'idea64.exe',
      '别的标题 – BookService.java',
      'public void borrowBook(Long id)',
      80,
      [project]
    )
    assert.ok(context)
    assert.match(context, /borrowBook/)
  } finally {
    if (oldAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = oldAppData
    rmSync(root, { recursive: true, force: true })
  }
})