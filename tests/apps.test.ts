import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeAppEntries, parseAppJson } from '../src/main/apps.ts'

test('应用列表合并安装项和运行项，过滤系统工具并优先运行中', () => {
  const items = mergeAppEntries(
    [
      { Name: 'chrome', Title: '文章 - Chrome', Path: 'C:/Chrome/chrome.exe' },
      { Name: 'Notepad', Title: ' 笔记 ', Path: 'C:/Windows/notepad.exe' },
      { Name: 'powershell', Title: '终端' },
      { Name: '注解', Title: '注解' }
    ],
    [
      { Name: 'Google Chrome', Path: 'C:/Chrome/chrome.exe' },
      { Name: '重复 Chrome', Path: 'c:/chrome/CHROME.EXE' },
      { Name: '卸载工具', Path: 'C:/app/uninstall.exe' },
      { Name: 'Bad', Path: 'C:/Windows/System32/node.exe' },
      { Name: '无路径' }
    ]
  )
  assert.deepEqual(
    items.map((item) => ({
      processName: item.processName,
      name: item.name,
      running: item.running,
      installed: item.installed,
      title: item.title
    })),
    [
      {
        processName: 'chrome.exe',
        name: 'Google Chrome',
        running: true,
        installed: true,
        title: '文章 - Chrome'
      },
      {
        processName: 'Notepad.exe',
        name: 'Notepad',
        running: true,
        installed: false,
        title: '笔记'
      }
    ]
  )
})

test('应用列表 JSON 兼容空值、数组、单对象和坏数据', () => {
  assert.deepEqual(parseAppJson('   '), [])
  assert.deepEqual(parseAppJson('[{"Name":"a"}]'), [{ Name: 'a' }])
  assert.deepEqual(parseAppJson('{"Name":"b"}'), [{ Name: 'b' }])
  assert.deepEqual(parseAppJson('null'), [])
  assert.deepEqual(parseAppJson('"text"'), [])
  assert.deepEqual(parseAppJson('{bad json'), [])
})

test('空输入返回空列表，运行项可补齐路径', () => {
  assert.deepEqual(mergeAppEntries([], []), [])
  const [entry] = mergeAppEntries(
    [{ Name: 'Code', Title: '项目 - VS Code' }],
    [{ Name: 'Visual Studio Code', Path: 'C:/VS Code/Code.exe' }]
  )
  assert.equal(entry.processName, 'Code.exe')
  assert.equal(entry.path, 'C:/VS Code/Code.exe')
  assert.equal(entry.running, true)
})
