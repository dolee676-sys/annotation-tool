/**
 * 给 `node --test` 进程装两个 resolve hook，让「相对 import 不带 .ts 扩展名」的
 * 生产模块能在纯 Node 下被加载，且把 `electron` 换成假实现。
 *
 * 背景（为什么需要 hook 而不是改生产代码）：
 * 1. `src/main/annotationFlow.ts` 有 26 处 `from './annotationPipeline'` 这种
 *    **不带扩展名**的相对 import。Node 的 ESM 解析要求相对 specifier 带扩展名，
 *    否则抛 ERR_MODULE_NOT_FOUND —— 于是该文件至今没有任何测试。
 *    全仓同类写法有 263 处，`src/main/index.ts`、`selftest.ts`、所有 `.tsx` 都因此零测试。
 * 2. 第一行 `import { app, BrowserWindow, screen } from 'electron'` —— Node 下
 *    `electron` 是 CJS，没有命名导出，报 `Named export 'screen' not found`。
 *
 * 两个 hook 的行为边界（刻意收窄，避免影响其他 33 个测试文件）：
 * - 只重定向 **恰好等于** `electron` 的 specifier（不做前缀/子路径匹配）。
 * - 只对以 `./` 或 `../` 开头、且**没有扩展名**的 specifier 尝试补 `.ts` / `.tsx` /
 *   `/index.ts`，逐个试，第一个能解析的胜出；全都不行就原样交还给 Node 报错。
 * - 其他 specifier（包括所有本来就带 `.ts` 的仓库内 import，以及 node: 内置模块）
 *   一律 `nextResolve` 原样透传，解析结果与没装 hook 时逐字节相同。
 *
 * 幂等：`--experimental-test-isolation=none` 下整个进程共享一次模块表，
 * 这里用模块级开关保证 registerHooks 只装一次（重复装会把 hook 串成多层）。
 */
import { createRequire } from 'node:module'

/** Node ESM resolve hook 的最小子集（只描述本文件用到的字段，避免依赖 @types/node 版本）。 */
interface ResolveContext {
  conditions?: readonly string[]
  parentURL?: string
}

/** 解析结果：Node 只要求 url，其余字段原样透传。 */
interface ResolveResult {
  url: string
  format?: string | null
  shortCircuit?: boolean
}

/** 下一个 resolve：调用它等于「按 Node 默认规则继续解析」。 */
type NextResolve = (specifier: string, context: ResolveContext) => ResolveResult

/** registerHooks 需要的形状。 */
interface ResolveHooks {
  resolve?: (specifier: string, context: ResolveContext, nextResolve: NextResolve) => ResolveResult
}

/** 需要按顺序尝试的扩展名候选。`/index.ts` 覆盖目录式相对 import。 */
const EXTENSION_CANDIDATES = ['.ts', '.tsx', '/index.ts'] as const

/** 判断 specifier 是否已经带扩展名（`./a.ts`、`../b.json` 都算）。 */
const HAS_EXTENSION = /\.[a-zA-Z0-9]+$/

/** 假 electron 的绝对 URL（由本文件位置推导，不依赖 cwd）。 */
const ELECTRON_STUB_URL = new URL('./electronStub.ts', import.meta.url).href

/** 是否已经装过 hook（单进程模式下所有测试文件共享这次安装）。 */
let installed = false

/**
 * 安装 resolve hook。必须在任何 `import` 生产模块之前调用，
 * 所以测试文件里只能用动态 `import()` 加载被测模块。
 *
 * @throws 当前 Node 没有 `module.registerHooks`（需要 Node 22.15+）时抛错，
 *         而不是静默降级——静默降级会让测试文件以「找不到模块」的假原因失败。
 */
export function installModuleResolveHooks(): void {
  if (installed) return
  const require = createRequire(import.meta.url)
  const nodeModule = require('node:module') as { registerHooks?: (hooks: ResolveHooks) => void }
  if (typeof nodeModule.registerHooks !== 'function') {
    throw new Error(
      `当前 Node ${process.version} 不支持 module.registerHooks（需要 22.15+），` +
        '无法在不改生产代码的前提下加载 annotationFlow.ts'
    )
  }
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'electron') {
        return { url: ELECTRON_STUB_URL, shortCircuit: true }
      }
      const isRelative = specifier.startsWith('./') || specifier.startsWith('../')
      if (isRelative && !HAS_EXTENSION.test(specifier)) {
        for (const extension of EXTENSION_CANDIDATES) {
          try {
            return nextResolve(`${specifier}${extension}`, context)
          } catch {
            /* 该候选不存在，试下一个 */
          }
        }
      }
      return nextResolve(specifier, context)
    }
  })
  installed = true
}

/** 仅用于测试/诊断：本进程是否已经装过 hook。 */
export function areModuleResolveHooksInstalled(): boolean {
  return installed
}
