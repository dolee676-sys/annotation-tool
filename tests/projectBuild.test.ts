import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { decodeProjectBuildOutput, detectProjectBuild, runProjectBuild } from '../src/main/projectBuild.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'zhujie-build-test-'))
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
    assert.deepEqual(detectProjectBuild(maven)?.args, ['-DskipTests', '-Dfile.encoding=UTF-8', 'test-compile'])
    assert.equal(detectProjectBuild(gradle)?.command, 'gradlew.bat')
    assert.deepEqual(detectProjectBuild(gradle)?.args, ['-Dfile.encoding=UTF-8', 'classes', 'testClasses'])
    assert.equal(detectProjectBuild(systemMaven)?.command, 'mvn')
    assert.equal(detectProjectBuild(systemGradle)?.command, 'gradle')
    assert.equal(detectProjectBuild(plain), null)
    assert.equal(detectProjectBuild(''), null)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('未识别构建系统时明确跳过编译', async () => {
  const root = tempDir()
  try {
    const result = await runProjectBuild(root)
    assert.equal(result.kind, null)
    assert.equal(result.ran, false)
    assert.equal(result.success, false)
    assert.match(result.output, /未识别到 Maven 或 Gradle/)
  } finally {
    rmSync(root, { recursive: true, force: true })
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
    const result = await runProjectBuild(root)
    assert.equal(result.kind, 'maven')
    assert.equal(result.ran, true)
    assert.equal(result.success, false)
    assert.equal(result.exitCode, 1)
    assert.match(result.output, /BookService\.java:42:5 missing symbol/)
    assert.match(result.output, /second diagnostic line/)
    assert.match(result.error ?? '', /退出码：1/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
