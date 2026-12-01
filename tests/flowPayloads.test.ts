import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeAskPayload, normalizeSwitchModelPayload } from '../src/main/ipcPayloads.ts'
import {
  formatCompileOutput,
  formatDiagnosisOutput,
  projectFailureBlock
} from '../src/main/projectFlowLogic.ts'

test('panel:ask 载荷兼容字符串和对象并过滤非法附件', () => {
  assert.deepEqual(normalizeAskPayload('问题'), {
    question: '问题',
    files: [],
    replaceLast: false
  })
  assert.deepEqual(
    normalizeAskPayload({ question: '问题', files: ['a.java', '', 'b.java'], replaceLast: true }),
    { question: '问题', files: ['a.java', '', 'b.java'], replaceLast: true }
  )
  assert.deepEqual(normalizeAskPayload(undefined), {
    question: '',
    files: [],
    replaceLast: false
  })
})

test('切换模型载荷缺字段时归一为空串', () => {
  assert.deepEqual(normalizeSwitchModelPayload({ providerId: 'p', model: 'm' }), {
    providerId: 'p',
    model: 'm'
  })
  assert.deepEqual(normalizeSwitchModelPayload(undefined), { providerId: '', model: '' })
})

test('编译输出拼接保留命令、错误、退出码，诊断输出只在真正执行时给退出码', () => {
  const build = {
    ran: true,
    display: 'mvn test-compile',
    error: '退出码：1',
    output: 'Broken.java:[5,21] 找不到符号',
    exitCode: 1
  }
  assert.match(formatCompileOutput(build), /编译命令：mvn test-compile/)
  assert.match(formatCompileOutput(build), /编译退出码：1/)
  assert.match(formatDiagnosisOutput(build), /找不到符号/)
  assert.doesNotMatch(
    formatDiagnosisOutput({ ...build, ran: false, exitCode: null }),
    /编译退出码/
  )
  assert.match(projectFailureBlock(true), /全盘诊断失败/)
  assert.match(projectFailureBlock(false), /项目资料读取失败/)
})
