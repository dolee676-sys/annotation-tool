import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import {
  collectDescendantPids,
  decodeProjectBuildOutput,
  detectProjectBuild,
  resolveBuildCommand,
  runProjectBuild
} from '../src/main/projectBuild.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhujie-build-test-'))
}

/**
 * 删临时目录。
 *
 * 为什么自己写重试而不是用 rmSync 的 maxRetries：这些用例会 spawn PowerShell 跑
 * mvnw.cmd/gradlew.bat，子进程「已终止」不等于「句柄已释放」——Windows 上目录句柄
 * 回收有延迟，紧接着 rm 会偶发 `EBUSY: resource busy or locked`。
 *
 * 而 rmSync 的 maxRetries 在部分环境里不起作用（实测：带沙箱安全删除 shim 的
 * Node 运行时会忽略它，错误仍从 rmdirSync 直接抛出）。所以这里自己做退避重试，
 * 不依赖运行时的实现细节。
 *
 * 必须是同步的：调用点在 finally 里，改成 async 会漏掉清理。
 */
function cleanup(dir: string): void {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 19) throw error
      // 同步等待，避免空转烧 CPU
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

function writeFakeMavenWrapper(root: string, body: string, unixBody: string): void {
  writeFileSync(join(root, 'mvnw.cmd'), `@echo off\r\n${body}\r\nexit /b 1\r\n`, 'utf8')
  writeFileSync(join(root, 'mvnw'), `#!/bin/sh\n${unixBody}\nexit 1\n`, 'utf8')
  chmodSync(join(root, 'mvnw'), 0o755)
}

test('编译输出的 GBK 中文错误不再变成乱码', () => {
  const gbk = Buffer.from([0xb4, 0xed, 0xce, 0xf3, 0x3a, 0x20, 0xd5, 0xd2, 0xb2, 0xbb, 0xb5, 0xbd])
  assert.equal(decodeProjectBuildOutput(gbk), '错误: 找不到')
  assert.equal(decodeProjectBuildOutput(Buffer.from('symbol not found', 'utf8')), 'symbol not found')
})

test('构建识别：优先 Maven/Gradle wrapper，其次系统命令', () => {
  const base = tempDir()
  try {
    const maven = join(base, 'maven')
    const gradle = join(base, 'gradle')
    const systemMaven = join(base, 'system-maven')
    const systemGradle = join(base, 'system-gradle')
    const plain = join(base, 'plain')
    for (const dir of [maven, gradle, systemMaven, systemGradle, plain]) mkdirSync(dir)
    writeFileSync(join(maven, 'mvnw.cmd'), '', 'utf8')
    writeFileSync(join(maven, 'pom.xml'), '<project/>', 'utf8')
    writeFileSync(join(gradle, 'gradlew.bat'), '', 'utf8')
    writeFileSync(join(gradle, 'build.gradle.kts'), '', 'utf8')
    writeFileSync(join(systemMaven, 'pom.xml'), '<project/>', 'utf8')
    writeFileSync(join(systemGradle, 'build.gradle'), '', 'utf8')

    assert.equal(detectProjectBuild(maven)?.command, 'mvnw.cmd')
    assert.equal(detectProjectBuild(maven)?.wrapper, true)
    assert.deepEqual(detectProjectBuild(maven)?.args, ['-DskipTests', '-Dfile.encoding=UTF-8', 'test-compile'])
    assert.equal(detectProjectBuild(gradle)?.command, 'gradlew.bat')
    assert.equal(detectProjectBuild(gradle)?.wrapper, true)
    assert.deepEqual(detectProjectBuild(gradle)?.args, ['-Dfile.encoding=UTF-8', 'classes', 'testClasses'])
    assert.equal(detectProjectBuild(systemMaven)?.command, 'mvn')
    assert.equal(detectProjectBuild(systemMaven)?.wrapper, false)
    assert.equal(detectProjectBuild(systemGradle)?.command, 'gradle')
    assert.equal(detectProjectBuild(systemGradle)?.wrapper, false)
    assert.equal(detectProjectBuild(plain), null)
    assert.equal(detectProjectBuild(''), null)
  } finally {
    cleanup(base)
  }
})

test('未识别构建系统时明确跳过编译', async () => {
  const root = tempDir()
  try {
    const result = await runProjectBuild(root)
    assert.equal(result.kind, null)
    assert.equal(result.ran, false)
    assert.equal(result.success, false)
    assert.match(result.output, /未识别到可编译的项目/)
    // 提示要告诉用户到底缺什么，否则「点闪电没反应」还是无从自查
    for (const hint of ['pom.xml', 'build.gradle', 'package.json', 'tsconfig.json']) {
      assert.match(result.output, new RegExp(hint.replace('.', '\\.')))
    }
    assert.match(result.output, /没有执行编译/)
  } finally {
    cleanup(root)
  }
})

test('编译失败保留完整 stdout/stderr 和退出码', async () => {
  const root = tempDir()
  try {
    writeFakeMavenWrapper(
      root,
      'echo [ERROR] C:\\repo\\src\\BookService.java:42:5 missing symbol\r\necho second diagnostic line',
      "printf '[ERROR] /repo/src/BookService.java:42:5 missing symbol\\nsecond diagnostic line\\n'"
    )
    const result = await runProjectBuild(root, { confirmWrapper: () => true })
    assert.equal(result.kind, 'maven')
    assert.equal(result.ran, true)
    assert.equal(result.success, false)
    assert.equal(result.exitCode, 1)
    assert.match(result.output, /BookService\.java:42:5 missing symbol/)
    assert.match(result.output, /second diagnostic line/)
    assert.match(result.error ?? '', /退出码：1/)
  } finally {
    cleanup(root)
  }
})

test('项目 wrapper 未确认时不执行', async () => {
  const root = tempDir()
  try {
    writeFakeMavenWrapper(root, 'echo SHOULD_NOT_RUN', "printf 'SHOULD_NOT_RUN\\n'")
    let asked = ''
    const result = await runProjectBuild(root, {
      confirmWrapper: (command) => {
        asked = command
        return false
      }
    })
    assert.equal(asked, join(root, process.platform === 'win32' ? 'mvnw.cmd' : 'mvnw'))
    assert.equal(result.ran, false)
    assert.equal(result.success, false)
    assert.match(result.output, /已取消/)
    assert.doesNotMatch(result.output, /SHOULD_NOT_RUN/)
  } finally {
    cleanup(root)
  }
})

test('编译中途取消会停止进程且不会输出后续结果', async () => {
  const root = tempDir()
  try {
    writeFakeMavenWrapper(
      root,
      'ping -n 3 127.0.0.1 >nul && echo LATE_MARKER > marker.txt',
      'sleep 2 && echo LATE_MARKER > marker.txt'
    )
    const controller = new AbortController()
    const started = Date.now()
    const pending = runProjectBuild(root, {
      confirmWrapper: () => true,
      signal: controller.signal,
      // 真实快照走常驻 PowerShell runtime（idle 5 分钟才退出），测试进程里会把
      // `node --test` 一直挂到 idle 退出，所以这里注入空表走 taskkill /T 兜底分支；
      // proctree 协议与热态路径分别由 powershellRuntime.test.ts 和 selftest 覆盖。
      snapshotProcesses: async () => []
    })
    setTimeout(() => controller.abort(), 300)
    const result = await pending
    assert.equal(result.ran, true)
    assert.equal(result.success, false)
    assert.match(result.error ?? '', /已取消/)
    assert.doesNotMatch(result.output, /LATE_MARKER/)
    assert.ok(Date.now() - started < 5000)
    // 只看 output 不足以证明进程真的停了：被杀前已缓冲的输出同样会进 result。
    // 等过原定的 2 秒后确认没有「活下来才写」的产物。
    await new Promise((resolve) => setTimeout(resolve, 2500))
    assert.equal(existsSync(join(root, 'marker.txt')), false, '取消后子进程仍在写文件')
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 500))
    cleanup(root)
  }
})

test('进程树收集包含隔代子孙且不越界', () => {
  const nodes = [
    { ProcessId: 10, ParentProcessId: 1 },
    { ProcessId: 11, ParentProcessId: 10 },
    { ProcessId: 12, ParentProcessId: 11 },
    { ProcessId: 13, ParentProcessId: 11 },
    { ProcessId: 20, ParentProcessId: 1 }
  ]
  assert.deepEqual(collectDescendantPids(nodes, 10).sort((a, b) => a - b), [11, 12, 13])
  assert.deepEqual(collectDescendantPids(nodes, 20), [])
  assert.deepEqual(collectDescendantPids(nodes, 999), [])
  assert.deepEqual(collectDescendantPids([], 10), [])
})

test('系统 mvn 项目也要先确认，取消时不执行', async () => {
  const base = tempDir()
  const oldPath = process.env.PATH
  try {
    const pathDir = join(base, 'bin')
    const project = join(base, 'project')
    mkdirSync(pathDir)
    mkdirSync(project)
    writeFileSync(join(project, 'pom.xml'), '<project/>', 'utf8')
    writeFileSync(
      join(pathDir, process.platform === 'win32' ? 'mvn.cmd' : 'mvn'),
      process.platform === 'win32' ? '@echo off\r\necho RAN > marker.txt\r\n' : '#!/bin/sh\necho RAN > marker.txt\n',
      'utf8'
    )
    if (process.platform !== 'win32') chmodSync(join(pathDir, 'mvn'), 0o755)
    process.env.PATH = `${pathDir}${delimiter}${oldPath ?? ''}`
    let asked = false
    const canceled = await runProjectBuild(project, {
      confirmBuild: (_command, _cwd, wrapper) => {
        asked = true
        assert.equal(wrapper, false)
        return false
      }
    })
    assert.equal(asked, true)
    assert.equal(canceled.ran, false)
    assert.equal(existsSync(join(project, 'marker.txt')), false)

    const allowed = await runProjectBuild(project, { confirmBuild: () => true })
    assert.equal(allowed.ran, true)
    assert.equal(allowed.success, true)
    assert.equal(existsSync(join(project, 'marker.txt')), true)
  } finally {
    process.env.PATH = oldPath
    cleanup(base)
  }
})

test('系统 mvn/gradle 只在 PATH 里解析，项目内的同名脚本不会被当成编译器', () => {
  const base = tempDir()
  try {
    const pathDir = join(base, 'path-bin')
    const project = join(base, 'project')
    mkdirSync(pathDir)
    mkdirSync(project)
    writeFileSync(join(project, 'pom.xml'), '<project/>', 'utf8')
    writeFileSync(join(project, 'mvn.cmd'), '@echo hacked\r\n', 'utf8')
    const env = { PATH: pathDir }
    assert.match(resolveBuildCommand('mvn', project, env).error ?? '', /没有在 PATH 中找到 mvn/)
    const realMvn = join(pathDir, process.platform === 'win32' ? 'mvn.cmd' : 'mvn')
    writeFileSync(realMvn, '@echo off\r\n', 'utf8')
    assert.equal(resolveBuildCommand('mvn', project, env).command, realMvn)
  } finally {
    cleanup(base)
  }
})

test('wrapper 使用项目内的绝对路径，不按 PATH 解析', () => {
  const base = tempDir()
  try {
    writeFileSync(join(base, 'mvnw.cmd'), '@echo off\r\n', 'utf8')
    assert.equal(resolveBuildCommand('mvnw.cmd', base).command, join(base, 'mvnw.cmd'))
    assert.equal(resolveBuildCommand('gradlew', base).command, join(base, 'gradlew'))
  } finally {
    cleanup(base)
  }
})

test('npm 项目识别：build 脚本优先，其次 tsconfig，缺两者则不识别', () => {
  const base = tempDir()
  try {
    const withBuild = join(base, 'with-build')
    const tsOnly = join(base, 'ts-only')
    const both = join(base, 'both')
    const noScript = join(base, 'no-script')
    const brokenJson = join(base, 'broken-json')
    for (const dir of [withBuild, tsOnly, both, noScript, brokenJson]) mkdirSync(dir)
    writeFileSync(
      join(withBuild, 'package.json'),
      JSON.stringify({ scripts: { build: 'vite build' } }),
      'utf8'
    )
    writeFileSync(join(tsOnly, 'tsconfig.json'), '{}', 'utf8')
    writeFileSync(join(both, 'package.json'), JSON.stringify({ scripts: { build: 'tsc -b' } }), 'utf8')
    writeFileSync(join(both, 'tsconfig.json'), '{}', 'utf8')
    writeFileSync(
      join(noScript, 'package.json'),
      JSON.stringify({ scripts: { test: 'node --test' } }),
      'utf8'
    )
    writeFileSync(join(brokenJson, 'package.json'), '{ not json', 'utf8')

    const script = detectProjectBuild(withBuild)
    assert.equal(script?.kind, 'npm')
    assert.equal(script?.command, 'npm')
    assert.deepEqual(script?.args, ['run', 'build'])
    assert.equal(script?.display, 'npm run build')
    // wrapper 语义不能被 npm 改写：npm 仍按 PATH 解析成 npm.cmd，不是项目内脚本
    assert.equal(script?.wrapper, false)
    // 但执行的是 package.json 里别人写的脚本，必须确认
    assert.equal(script?.needsConfirm, true)

    const tsc = detectProjectBuild(tsOnly)
    assert.equal(tsc?.kind, 'npm')
    assert.equal(tsc?.command, 'npx')
    assert.deepEqual(tsc?.args, ['tsc', '--noEmit'])
    assert.equal(tsc?.display, 'npx tsc --noEmit')
    assert.equal(tsc?.wrapper, false)
    assert.equal(tsc?.needsConfirm, true)

    // 两者都有时 build 脚本优先：它才是项目真正的构建入口
    assert.equal(detectProjectBuild(both)?.display, 'npm run build')
    assert.equal(detectProjectBuild(noScript), null)
    assert.equal(detectProjectBuild(brokenJson), null)
  } finally {
    cleanup(base)
  }
})

test('同时存在 pom.xml 与 package.json 时仍按 Maven 编译，不被 npm 抢走', () => {
  const base = tempDir()
  try {
    writeFileSync(join(base, 'pom.xml'), '<project/>', 'utf8')
    writeFileSync(join(base, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }), 'utf8')
    writeFileSync(join(base, 'tsconfig.json'), '{}', 'utf8')
    assert.equal(detectProjectBuild(base)?.kind, 'maven')
  } finally {
    cleanup(base)
  }
})

test('npm 脚本执行前必须确认，拒绝时一次都不跑', async () => {
  const base = tempDir()
  const oldPath = process.env.PATH
  try {
    const pathDir = join(base, 'bin')
    const project = join(base, 'project')
    mkdirSync(pathDir)
    mkdirSync(project)
    writeFileSync(
      join(project, 'package.json'),
      JSON.stringify({ scripts: { build: 'node -e 1' } }),
      'utf8'
    )
    const fakeNpm = join(pathDir, process.platform === 'win32' ? 'npm.cmd' : 'npm')
    writeFileSync(
      fakeNpm,
      process.platform === 'win32'
        ? '@echo off\r\necho RAN\r\necho RAN > marker.txt\r\n'
        : '#!/bin/sh\necho RAN\necho RAN > marker.txt\n',
      'utf8'
    )
    if (process.platform !== 'win32') chmodSync(fakeNpm, 0o755)
    process.env.PATH = `${pathDir}${delimiter}${oldPath ?? ''}`

    const asked: string[] = []
    const canceled = await runProjectBuild(project, {
      confirmWrapper: (command) => {
        asked.push(command)
        return false
      }
    })
    assert.equal(asked.length, 1, 'confirmWrapper 应被调用一次')
    assert.equal(asked[0], fakeNpm)
    assert.equal(canceled.kind, 'npm')
    assert.equal(canceled.ran, false)
    assert.equal(canceled.success, false)
    assert.match(canceled.output, /已取消/)
    assert.equal(existsSync(join(project, 'marker.txt')), false)

    const allowed = await runProjectBuild(project, { confirmWrapper: () => true })
    assert.equal(allowed.kind, 'npm')
    assert.equal(allowed.ran, true)
    assert.equal(allowed.success, true)
    assert.match(allowed.output, /RAN/)
    assert.equal(existsSync(join(project, 'marker.txt')), true)
  } finally {
    process.env.PATH = oldPath
    cleanup(base)
  }
})

