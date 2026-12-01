import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildProjectContext, extractErrorReferences, redactSecrets } from '../src/main/projectContext.ts'

function makeProject(root: string, opts: { extra?: boolean; yml: string }): string {
  mkdirSync(join(root, 'src', 'main', 'java'), { recursive: true })
  mkdirSync(join(root, 'src', 'main', 'resources'), { recursive: true })
  writeFileSync(
    join(root, 'src', 'main', 'java', 'BookService.java'),
    'public class BookService {\n  public void borrowBook(Long id) { /* borrow */ }\n}\n',
    'utf8'
  )
  writeFileSync(join(root, 'src', 'main', 'resources', 'application.yml'), opts.yml, 'utf8')
  if (opts.extra) {
    writeFileSync(join(root, 'src', 'main', 'resources', 'application-extra.yml'), 'extra: true\n', 'utf8')
  }
  return root
}

test('项目上下文：配置全量 + 检索相关代码 + 参考差异', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), {
      yml: 'spring:\n  datasource:\n    url: jdbc:mysql://localhost/db\n'
    })
    const reference = makeProject(join(base, 'reference'), {
      extra: true,
      yml: 'spring:\n  datasource:\n    url: jdbc:mysql://localhost/db\n    username: root\n'
    })
    const { text, info } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      question: 'borrowBook 报错，是不是 yml 少配置了 username？',
      selection: 'borrowBook'
    })
    assert.equal(info.ok, true)
    assert.ok(info.fileCount >= 2)
    assert.ok(info.configCount >= 1)
    assert.ok(info.missing.includes('src/main/resources/application-extra.yml'))
    assert.ok(info.changed.includes('src/main/resources/application.yml'))
    assert.match(text, /application\.yml/)
    assert.match(text, /username: root/)
    assert.match(text, /BookService\.java/)
    assert.match(text, /参考有而当前缺少/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('普通模式读取参考项目对应源码、缺失文件和关联实现', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const reference = makeProject(join(base, 'reference'), { yml: 'app: test\n' })
    writeFileSync(
      join(current, 'src', 'main', 'java', 'BookService.java'),
      'public class BookService {\n  public void borrowBook(Long id) {}\n}\n',
      'utf8'
    )
    writeFileSync(
      join(reference, 'src', 'main', 'java', 'BookService.java'),
      'import org.example.ReturnValidator;\npublic class BookService {\n  public void returnBook(Long id) {\n    new ReturnValidator().validate(id);\n    REFERENCE_RETURN_IMPLEMENTATION;\n  }\n}\n',
      'utf8'
    )
    writeFileSync(
      join(reference, 'src', 'main', 'java', 'ReturnValidator.java'),
      'package org.example;\nclass ReturnValidator { void validate(Long id) { RETURN_VALIDATOR_IMPLEMENTATION; } }\n',
      'utf8'
    )
    writeFileSync(
      join(reference, 'src', 'main', 'java', 'MissingReturnService.java'),
      'class MissingReturnService { void returnBook() { MISSING_FILE_IMPLEMENTATION; } }\n',
      'utf8'
    )
    const { text } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      question: `BookService.java:2 和 ${join(current, 'src', 'main', 'java', 'MissingReturnService.java')}:2 报错`,
      selection: '',
      fullDiagnosis: false
    })
    assert.match(text, /参考项目对照源码（真实实现，不是示例）/)
    assert.match(text, /REFERENCE_RETURN_IMPLEMENTATION/)
    assert.match(text, /RETURN_VALIDATOR_IMPLEMENTATION/)
    assert.match(text, /MISSING_FILE_IMPLEMENTATION/)
    assert.match(text, /报错指向的文件仅存在于参考项目，当前项目缺失/)
    assert.match(text, /已从参考项目读取 src\/main\/java\/MissingReturnService\.java/)
    assert.ok(text.indexOf('[参考项目对照源码') < text.indexOf('[当前项目配置]'))
    assert.doesNotMatch(text, /NODE_MODULES_SECRET/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('混合未定位路径逐条说明参考项目是否读到', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const reference = makeProject(join(base, 'reference'), { yml: 'app: test\n' })
    writeFileSync(
      join(reference, 'src', 'main', 'java', 'OnlyReference.java'),
      'class OnlyReference { REFERENCE_ONLY_PATH; }\n',
      'utf8'
    )
    const missing = join(current, 'src', 'main', 'java', 'OnlyReference.java')
    const outside = join(base, 'Outside.java')
    const { text } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      question: `${missing}:1 和 ${outside}:1`,
      selection: ''
    })
    assert.match(text, /OnlyReference\.java:1：当前项目未定位，已从参考项目读取/)
    assert.match(text, /Outside\.java:1：当前项目和参考项目均未定位/)
    assert.match(text, /REFERENCE_ONLY_PATH/)
    assert.doesNotMatch(text, /Outside\.java:1：当前项目未定位/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('包路径不同但文件名唯一的参考实现也会被读取', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const reference = makeProject(join(base, 'reference'), { yml: 'app: test\n' })
    const currentFile = join(current, 'src', 'main', 'java', 'com', 'example', 'demo', 'web', 'AuthController.java')
    const referenceFile = join(reference, 'src', 'main', 'java', 'com', 'example', 'conduit', 'web', 'AuthController.java')
    mkdirSync(join(current, 'src', 'main', 'java', 'com', 'example', 'demo', 'web'), { recursive: true })
    mkdirSync(join(reference, 'src', 'main', 'java', 'com', 'example', 'conduit', 'web'), { recursive: true })
    writeFileSync(
      currentFile,
      'class AuthController { void register() { String token = jwtService.createToken(user.getId()); } }\n',
      'utf8'
    )
    writeFileSync(
      referenceFile,
      'class AuthController { void register() { User user = userService.register(); DIFFERENT_PACKAGE_REFERENCE_IMPLEMENTATION; } }\n',
      'utf8'
    )
    const { text } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      question: '为什么 user 爆红了',
      selection: 'user',
      attachments: [currentFile],
      fullDiagnosis: false
    })
    assert.match(text, /DIFFERENT_PACKAGE_REFERENCE_IMPLEMENTATION/)
    assert.match(text, /同名（包路径不同）/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('普通模式按提问符号检索没有直接报错路径的参考源码', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const reference = makeProject(join(base, 'reference'), { yml: 'app: test\n' })
    writeFileSync(
      join(reference, 'src', 'main', 'java', 'ReturnPolicy.java'),
      'class ReturnPolicy { void validateReturnBook() { SEARCHED_REFERENCE_IMPLEMENTATION; } }\n',
      'utf8'
    )
    const { text } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      question: 'returnBook 应该怎么实现？',
      selection: 'returnBook',
      fullDiagnosis: false
    })
    assert.match(text, /SEARCHED_REFERENCE_IMPLEMENTATION/)
    assert.match(text, /源码包含提问、选中文本或报错中的类名\/方法名/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('参考项目路径失效时明确说明没有对照', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const missing = join(base, 'missing-reference')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      referencePath: missing,
      include: [],
      mode: 'retrieve',
      question: 'borrowBook 报错',
      selection: ''
    })
    assert.equal(info.ok, true)
    assert.match(text, /参考项目不可用/)
    assert.match(text, /本次没有读取参考项目/)
    assert.match(text, /不要假装已经做过项目对照/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('项目上下文：填过的路径不存在时报错，不悄悄换成别的项目', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const gone = join(base, 'moved-away')
    const { text, info } = await buildProjectContext({
      currentPath: gone,
      referencePath: '',
      include: [],
      mode: 'retrieve',
      question: 'borrowBook 报错',
      selection: 'borrowBook'
    })
    assert.equal(info.ok, false)
    assert.match(text, /项目资料不可用/)
    assert.match(text, /不要假装已经读取项目文件/)
    assert.match(info.error ?? '', /不存在/)
    assert.match(info.error ?? '', /moved-away/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('项目上下文会隐藏配置里的密码和令牌', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), {
      yml: 'spring:\n  datasource:\n    password: SUPER_SECRET_PASSWORD\n    api-key: TOKEN_VALUE\n'
    })
    const { text } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: '配置对吗',
      selection: ''
    })
    assert.doesNotMatch(text, /SUPER_SECRET_PASSWORD/)
    assert.doesNotMatch(text, /TOKEN_VALUE/)
    assert.match(text, /\[已隐藏\]/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('脱敏只隐藏密钥值，不破坏 null 或环境变量调用', () => {
  assert.equal(redactSecrets('this.token = null'), 'this.token = null')
  assert.equal(
    redactSecrets('String apiKey = System.getenv("API_KEY");'),
    'String apiKey = System.getenv("API_KEY");'
  )
  assert.match(redactSecrets('password: "hunter2"'), /password: "\[已隐藏\]"/)
  assert.match(redactSecrets('token = sk-1234567890abcdef'), /token = \[已隐藏\]/)
  assert.match(redactSecrets('password: SUPER_SECRET_PASSWORD'), /password: \[已隐藏\]/)
})

test('当前项目路径指向文件时明确报错', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const file = join(base, 'not-a-project.txt')
    writeFileSync(file, 'not a directory', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: file,
      include: [],
      mode: 'retrieve',
      question: '',
      selection: ''
    })
    assert.equal(info.ok, false)
    assert.match(text, /不存在或不是文件夹/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('项目上下文：没填路径时直接报错，不做自动识别', async () => {
  const { text, info } = await buildProjectContext({
    currentPath: '',
    referencePath: '',
    include: [],
    mode: 'retrieve',
    question: 'borrowBook 报错',
    selection: 'borrowBook'
  })
  assert.equal(info.ok, false)
  assert.match(text, /未指定当前项目/)
  assert.match(text, /不要假装已经读取项目文件/)
})

test('报错引用：支持 Windows、Unix、Python、相对路径和裸文件名', () => {
  const refs = extractErrorReferences([
    String.raw`at run(C:\repo\src\BookService.java:42:5)`,
    'at run(/repo/src/BookService.java:42:5)',
    'File "/repo/src/app.py", line 17',
    'at src/main/java/BookService.java:42:5',
    'BookService.java:42',
    '/D:/repo/src/main/java/AuthController.java:[80,1]',
    'src/main/java/UserService.java:[37,12]',
    'UserMapper.java:[12,3]'
  ].join('\n'))
  assert.ok(refs.some((ref) => ref.raw === String.raw`C:\repo\src\BookService.java` && ref.line === 42 && ref.column === 5))
  assert.ok(refs.some((ref) => ref.raw === '/repo/src/BookService.java' && ref.line === 42))
  assert.ok(refs.some((ref) => ref.raw === '/repo/src/app.py' && ref.line === 17))
  assert.ok(refs.some((ref) => ref.raw === 'src/main/java/BookService.java' && ref.line === 42))
  assert.ok(refs.some((ref) => ref.raw.trim() === 'BookService.java' && ref.line === 42))
  assert.ok(refs.some((ref) => ref.raw === 'D:/repo/src/main/java/AuthController.java' && ref.line === 80 && ref.column === 1))
  assert.ok(refs.some((ref) => ref.raw === 'src/main/java/UserService.java' && ref.line === 37 && ref.column === 12))
  assert.ok(refs.some((ref) => ref.raw === 'UserMapper.java' && ref.line === 12 && ref.column === 3))
})

test('报错文件优先于通用检索，并保留完整文件内容', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const service = join(current, 'src', 'main', 'java', 'BookService.java')
    const lines = Array.from({ length: 140 }, (_, index) => `// line ${index + 1}`)
    lines[41] = 'throw new IllegalStateException("MISSING_BOOK");'
    writeFileSync(service, lines.join('\n'), 'utf8')
    writeFileSync(join(current, 'src', 'main', 'java', 'BorrowBook.java'), 'borrowBook borrowBook borrowBook\n', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: `borrowBook 报错：${service}:42:5`,
      selection: '',
    })
    assert.ok(info.evidenceFiles.includes('src/main/java/BookService.java'))
    assert.ok(text.indexOf('[报错定位文件') < text.indexOf('[相关代码]'))
    assert.match(text, /BookService\.java:42/)
    assert.match(text, /42 \| throw new IllegalStateException/)
    assert.match(text, /140 \| \/\/ line 140/)
    assert.doesNotMatch(text, /省略前|省略后/)
    assert.doesNotMatch(text, /项目上下文已截断/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('Maven 方括号行号能把编译错误文件加入证据', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const file = join(current, 'src', 'main', 'java', 'BookService.java')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: `[ERROR] ${file.replace(/\\/g, '/')}:[2,5] cannot find symbol`,
      selection: '',
      buildOutput: `[ERROR] ${file.replace(/\\/g, '/')}:[2,5] cannot find symbol`
    })
    assert.ok(info.evidenceFiles.includes('src/main/java/BookService.java'))
    assert.match(text, /BookService\.java:2/)
    assert.match(text, /borrowBook/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('全盘扫描可通过 AbortSignal 立即取消', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      buildProjectContext({
        currentPath: current,
        include: [],
        mode: 'all',
        fullDiagnosis: true,
        question: '',
        selection: '',
        signal: controller.signal
      }),
      (error: unknown) => error instanceof Error && error.name === 'AbortError'
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('全盘诊断不会静默丢掉超过 300KB 的单文件', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    writeFileSync(
      join(current, 'src', 'main', 'java', 'Huge.java'),
      `// HUGE_FILE_MARKER\n${'x'.repeat(350 * 1024)}\n`,
      'utf8'
    )
    const { text } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'all',
      fullDiagnosis: true,
      question: '',
      selection: ''
    })
    assert.match(text, /HUGE_FILE_MARKER/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('全盘诊断不会把二进制文件当源码读入', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    writeFileSync(join(current, 'app.jar'), Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.from('BINARY_SECRET_MARKER')]))
    const { text } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'all',
      fullDiagnosis: true,
      question: '',
      selection: ''
    })
    assert.doesNotMatch(text, /BINARY_SECRET_MARKER/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('项目外路径不会作为证据读取', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const outside = join(base, 'Secret.java')
    writeFileSync(outside, 'TOP_SECRET_OUTSIDE_PROJECT', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: `at run(${outside}:1)`,
      selection: '',
    })
    assert.deepEqual(info.evidenceFiles, [])
    assert.ok(info.unresolvedFiles.includes(outside))
    assert.doesNotMatch(text, /TOP_SECRET_OUTSIDE_PROJECT/)
    assert.match(text, /未能定位的报错文件/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('裸文件名有歧义时不猜测读取', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    writeFileSync(join(current, 'src', 'main', 'java', 'Helper.java'), 'FIRST_HELPER', 'utf8')
    writeFileSync(join(current, 'Helper.java'), 'SECOND_HELPER', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: 'Helper.java:2',
      selection: '',
    })
    assert.deepEqual(info.evidenceFiles, [])
    assert.match(info.unresolvedFiles[0], /Helper\.java/)
    assert.match(text, /未能定位的报错文件/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('报错文件关联的导入文件会一并提供', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    writeFileSync(join(current, 'src', 'main', 'java', 'BookMapper.java'), 'class BookMapper {}\n', 'utf8')
    writeFileSync(join(current, 'src', 'main', 'java', 'BookService.java'), 'import org.example.BookMapper;\nclass BookService {}\n', 'utf8')
    const { text } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: 'BookService.java:2',
      selection: '',
    })
    assert.match(text, /报错相关调用文件/)
    assert.match(text, /BookMapper\.java/)
    assert.match(text, /被 src\/main\/java\/BookService\.java 导入/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('单次追问附件作为最高优先级证据，项目外附件明确列为未读取', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const attachment = join(current, 'src', 'main', 'java', 'BookService.java')
    const outside = join(base, 'outside.java')
    writeFileSync(outside, 'OUTSIDE_ATTACHMENT_SECRET', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'retrieve',
      question: 'borrowBook 报错',
      selection: '',
      attachments: [attachment, outside],
    })
    assert.ok(info.evidenceFiles.includes('src/main/java/BookService.java'))
    assert.ok(info.unresolvedFiles.includes(outside))
    assert.match(text, /BookService\.java/)
    assert.doesNotMatch(text, /OUTSIDE_ATTACHMENT_SECRET/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('指定包含拒绝通过目录链接读取项目外文件', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const outside = join(base, 'outside-dir')
    const link = join(current, 'linked-dir')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.txt'), 'LINK_OUTSIDE_SECRET', 'utf8')
    symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    const { text } = await buildProjectContext({
      currentPath: current,
      include: ['linked-dir/secret.txt'],
      mode: 'all',
      question: '',
      selection: ''
    })
    assert.doesNotMatch(text, /LINK_OUTSIDE_SECRET/)
    assert.doesNotMatch(text, /指定包含/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('环境秘密文件不会进入项目上下文', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    writeFileSync(join(current, '.env'), 'API_KEY=DO_NOT_SEND_THIS_SECRET', 'utf8')
    writeFileSync(join(current, '.env.local'), 'PASSWORD=DO_NOT_SEND_THIS_EITHER', 'utf8')
    const { text, info } = await buildProjectContext({
      currentPath: current,
      include: ['.env'],
      mode: 'all',
      question: '',
      selection: '',
    })
    assert.equal(info.ok, true)
    assert.doesNotMatch(text, /DO_NOT_SEND_THIS_SECRET|DO_NOT_SEND_THIS_EITHER/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('全部源码不受旧的 16000 字预算影响', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const large = 'largeSourceMarker\n'.repeat(1600)
    writeFileSync(join(current, 'src', 'main', 'java', 'Large.java'), large, 'utf8')
    const { text } = await buildProjectContext({
      currentPath: current,
      include: [],
      mode: 'all',
      question: '',
      selection: '',
    })
    assert.ok(text.length > 16000)
    assert.equal(text.split('largeSourceMarker').length - 1, 1600)
    assert.doesNotMatch(text, /项目上下文已截断/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('全盘诊断：真实编译输出优先，读取全部源码、依赖和参考缺失内容', async () => {
  const base = mkdtempSync(join(tmpdir(), 'zhujie-proj-test-'))
  try {
    const current = makeProject(join(base, 'current'), { yml: 'app: test\n' })
    const reference = makeProject(join(base, 'reference'), { yml: 'app: reference\n' })
    const service = join(current, 'src', 'main', 'java', 'BookService.java')
    const unrelated = join(current, 'src', 'main', 'java', 'Unrelated.java')
    const large = 'fullScanMarker\n'.repeat(20000)
    writeFileSync(join(current, 'src', 'main', 'java', 'Large.java'), large, 'utf8')
    writeFileSync(unrelated, 'UNRELATED_FULL_SCAN_SOURCE', 'utf8')
    writeFileSync(join(current, 'package.json'), '{"name":"full-scan-dependency-marker"}', 'utf8')
    mkdirSync(join(current, '.mvn', 'wrapper'), { recursive: true })
    writeFileSync(join(current, '.mvn', 'wrapper', 'maven-wrapper.properties'), 'distributionUrl=FULL_SCAN_MAVEN_WRAPPER', 'utf8')
    mkdirSync(join(current, 'node_modules'), { recursive: true })
    writeFileSync(join(current, 'node_modules', 'should-not-send.js'), 'NODE_MODULES_SECRET', 'utf8')
    writeFileSync(join(current, '.env'), 'FULL_SCAN_SECRET_DO_NOT_SEND', 'utf8')
    writeFileSync(join(reference, 'src', 'main', 'java', 'MissingReference.java'), 'REFERENCE_MISSING_FULL_CONTENT', 'utf8')
    const buildOutput = `[ERROR] ${service}:42:5 cannot find symbol\n[ERROR] second cascade error`

    const { text, info } = await buildProjectContext({
      currentPath: current,
      referencePath: reference,
      include: [],
      mode: 'retrieve',
      fullDiagnosis: true,
      buildOutput,
      question: 'IDEA 爆红，为什么编译不过？',
      selection: 'borrowBook'
    })

    assert.equal(info.ok, true)
    assert.ok(info.evidenceFiles.includes('src/main/java/BookService.java'))
    assert.ok(text.indexOf('[真实编译输出') < text.indexOf('[报错定位文件'))
    assert.match(text, /全盘源码、配置与依赖/)
    assert.match(text, /UNRELATED_FULL_SCAN_SOURCE/)
    assert.match(text, /full-scan-dependency-marker/)
    assert.match(text, /FULL_SCAN_MAVEN_WRAPPER/)
    assert.doesNotMatch(text, /NODE_MODULES_SECRET/)
    assert.equal(text.split('fullScanMarker').length - 1, 20000)
    assert.equal(text.split('--- src/main/resources/application.yml ---').length - 1, 1)
    assert.match(text, /REFERENCE_MISSING_FULL_CONTENT/)
    assert.doesNotMatch(text, /FULL_SCAN_SECRET_DO_NOT_SEND/)
    assert.doesNotMatch(text, /项目上下文已截断/)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})