import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isIdeProgram, readIdeContext, readIdeFileContext } from '../src/main/ideContext.ts'

test('JetBrains IDE 程序名识别', () => {
  assert.equal(isIdeProgram('idea64.exe'), true)
  assert.equal(isIdeProgram('pycharm64.exe'), true)
  assert.equal(isIdeProgram('chrome.exe'), false)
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