# 「注解」可维护性审计报告（Trae → 开发/Qoder）

> **历史快照**（基于 `0.1.48`，2026-11-29/30）：本文件随仓库公开归档，结论以当前代码为准，不再代表最新状态。

- 审计时间：2026-11-29
- 对象：本仓库 `0.1.48`（桌面端 + `android-tablet/`）
- 方式：只读代码审计，未改任何代码
- 实测规模：79 个 TS/TSX 文件 14,457 行；含 Android 端共 89 文件 18,513 行；`catch` 171 处（**54 处无参数空 catch**）；`console.*` 50 处；`any` 1 处
- 未确认的结论均标「需验证」，行号为本地文件真实行号

## 健康度裁决

**档位：勉强能改，接近「改一处崩三处」。**

底子存在：`types.ts` 当契约源、`settings.ts` 用 tmp+rename 原子写、历史有上限与原子重写、13 个测试文件 93 例、覆盖率门槛 80%、IPC 有发送方校验。

三个系统性缺陷：

1. **状态靠 7 个布尔标志拼**（`annotationFlow.ts:111-136`），没有状态机。
2. **契约靠三处手写字面量对齐**：主进程 42 处 `handle('...')`、preload 41 处 `invoke('...')`、`api.d.ts` 再写一遍。
3. **Windows 与 Android 是两套并行实现**，Android 端 3,341 行 IIFE 把 prompt、thread、费用逻辑又写一遍。

## 目录与依赖

```
src/main/     26 文件 7,842 行
  annotationFlow.ts 1307  划词→上下文→编译→请求→追问→收藏→面板状态
  index.ts           740  生命周期 + 42 个 IPC（registerIpc 357 行）
  projectContext.ts  677  扫描+检索+参考项目 diff
  prompt.ts          525  中英双份提示词常量
  selftest.ts        573  自测（打包进生产）
  ai.ts              345  本地/云端两套请求分支
  settings.ts        355  schema 校验 + 原子写
  history.ts         239  JSONL 追加 + 超限批量重写
src/preload/  3 文件，ipcRenderer 透传
src/renderer/ 23 文件，Annotation.tsx 827（Panel 组件 719 行）+ 6 个 tab
src/shared/   14 文件，types/prompts/settingsSchema/pricing/i18n(685)/presets
android-tablet/app/assets/js/  app.js 1153 · capture 649 · core 633 · panel 507 · update 399
```

依赖方向干净：`renderer → preload → IPC → main`，`main` 单向引用 `shared`，无跨层 import。扇出问题在 `index.ts`：一个文件持有 8 个模块实例并编排调用顺序。**循环依赖未用工具验证（需验证）**。

---

## 缺陷清单（按接手痛点排序）

### M-01 架构 · 上帝文件 + 7 个布尔状态，没有状态机

- 位置：`src/main/annotationFlow.ts:111-136`；`:900`（`openAnnotationFromChip` 190 行）；`src/renderer/src/Annotation.tsx:109`（`Panel` 719 行）
- 证据：

```typescript
interface ActiveAnnotation {
  mode: PanelMode
  runId: number
  started: boolean
  pending: boolean
  diagnosing: boolean
  lightCheck: boolean
  pinned: boolean
  focusedOnce: boolean
  contextPending: boolean
  turns: ConversationTurn[]
```

- 描述：会话生命周期拆成 7 个互不约束的布尔量，互斥关系靠调用方自觉；竞态修复只能在 12 处手写 `activeAnnotation !== a` 比对（`:547`、`:596`、`:620`）。
- 触发：新增任一状态（如「正在读参考项目」）都要加布尔并回头核对现有分支；漏一处即状态卡死。
- 影响：维护者需通读 1,300 行判断组合；用户侧偶发「气泡不消失 / 诊断转圈」且不可复现。
- 可归责性：实现选择缺陷
- 修复：改用 discriminated union `Phase = idle | selected | context | requesting | streaming | done | error`，`lightCheck/pinned/focusedOnce` 移出 phase。
- 置信度：确认

### M-02 状态 · 同一份配置 4 个副本

- 位置：`src/shared/types.ts`（`SettingsView`/`PanelInit`）、`src/shared/settingsSchema.ts`、`src/main/settings.ts:214-235`
- 证据：

```typescript
return JSON.parse(JSON.stringify(rest)) as SettingsView
```

- 描述：`SettingsView`≈`StoredSettings`，`PanelInit` 再抄 14 个字段；JSON 深拷贝转型让类型系统失效。
- 触发：新增配置项需同步改 5 处，漏 `PanelInit` 时「设置开了但面板不生效」，typecheck 全绿。
- 影响：最常见的坑；「设置不生效」类 bug 温床。
- 可归责性：实现选择缺陷
- 修复：`PanelInit` 改 `{ settings: SettingsView; selection: SelectionPayload }`，`getView()` 改显式字段映射。
- 置信度：确认

### M-03 契约 · 42 + 41 处 IPC 通道裸字符串

- 位置：`src/main/index.ts`（42 个 `handle`）、`src/preload/index.ts` + `panel.ts`（41 个 `invoke`）、`src/preload/api.d.ts`
- 证据：`handle('history:clear', ...)` 与 `invoke('history:clear')` 各写一次，`api.d.ts` 第三次声明。事件通道有 `EVENT_CHANNELS` 常量，invoke 通道没有。
- 触发：通道改名漏改 preload，运行时静默走错/无响应。
- 影响：重构无法依赖类型兜底。
- 可归责性：实现选择缺陷
- 修复：新增 `src/shared/channels.ts` 常量表，main/preload 共用，由 `keyof` 生成 `api.d.ts`。
- 置信度：确认

### M-04 架构 · Windows 与 Android 两套完整实现

- 位置：`android-tablet/app/assets/js/{app,capture,core,panel,update}.js`（3,341 行）对比 `src/main/prompt.ts` + `src/renderer/src/Annotation.tsx` + `src/shared/pricing.ts`
- 证据：Android `core.js` 自带 `threadHtml`；`panel.js:262` 自行 `innerHTML`；`ScreenshotOcr.java:400` 自行读 `apiKey` 拼请求。
- 触发：改提示词/追问截断/费用倍率时只改桌面端，两端行为漂移。
- 影响：同一个 bug 修两次；长期最大债务。
- 可归责性：实现选择缺陷（UI 层差异可解释，prompt 与费用重复不可解释）
- 修复：prompt 组装、thread 结构、pricing 抽为无平台依赖模块，Android 消费构建产物；短期至少共用一个 `shared/prompts.json`。
- 置信度：确认

### M-05 错误处理 · 54 处空 catch 静默吞异常

- 位置：`context.ts` 10、`annotationFlow.ts` 6、`projectContext.ts` 6、`ai.ts` 5、`ideContext.ts` 4
- 证据：

```typescript
} catch { }
```

- 触发：OneNote 等应用拿不到 TextPattern → 静默降级 → 再失败 → 面板显示「没有上下文」，无法定位卡点。
- 影响：排障靠加日志重编；用户侧「时好时坏」。
- 可归责性：实现选择缺陷
- 修复：降级点保留但必须 `diag.warn(stage, err)`；lint 禁止新增空 catch。
- 置信度：确认

### M-06 错误处理 · 171 处 catch 无分类，靠正则猜错误

- 位置：`src/main/updates.ts:46-59`、`src/main/index.ts:236-244`
- 证据：

```typescript
if (/fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network|socket|terminated|aborted/i.test(raw)) {
```

- 触发：非英文系统错误、供应商改文案（Node 22+ 的 fetch 错误措辞变化）→ 分类失效，用户看到原始英文堆栈。
- 修复：`class AppError { code: 'network'|'auth'|'disk'|'contract'|'cancelled'; userMessageKey }`，边界处包装一次。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-07 持久化 · 无 schema 版本，只有损坏兜底没有迁移

- 位置：`src/main/settings.ts:140-172`；`src/main/history.ts`；`src/shared/types.ts`（`HistoryRecord` 无 `version`）
- 证据：

```typescript
} catch {
  const backup = `${file}.broken-${Date.now()}`
  try { renameSync(file, backup) } catch { /* keep original if backup fails */ }
  const d = defaults()
  this.writeNow(d)
  return d
}
```

- 描述：对格式损坏有效，对字段演进无效；缺字段不报错，`undefined` 一路传到 UI。
- 触发：字段改名后旧记录静默丢值，不触发损坏分支。
- 修复：加 `v: number` + `migrate(data, from, to)` 表。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-08 并发资源 · 每次划词起两个 powershell.exe

- 位置：`src/main/context.ts:57-61`（timeout 4000）、`:266-270`（timeout 6000）
- 证据：

```typescript
const { stdout } = await run('powershell.exe',
  ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
  { timeout: 4000, windowsHide: true })
```

- 触发：连续划词时进程数线性增长，CPU 尖峰；叠加在途请求未取消（M-09）。
- 影响：卡顿、EDR 误报、每加字段再起进程。
- 修复：常驻 helper 进程（stdin/stdout JSON 行协议），启动加载一次 UIA。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-09 并发资源 · 普通 AI 请求取消路径不完整

- 位置：`src/main/annotationFlow.ts:590-638`（诊断有 `AbortController`）
- 证据：

```typescript
const controller = new AbortController()
a.diagnosing = true
a.diagnosisController = controller
```

- 描述：诊断有主动 abort + kill 子进程；普通请求仅靠 `runId` 事后丢弃结果，旧流仍在读、仍在计费。
- 触发：划词 A 发请求后立即划词 B。
- 影响：用户多付钱（真实资损）、面板偶发串答。
- 修复：`AbortController` 提升到 `ActiveAnnotation`，`runId` 变化即 abort。
- 可归责性：实现选择缺陷（**需验证**：`annotationRequest.ts` 是否内部已有 abort）
- 置信度：中

### M-10 正确性 · 按 UTF-16 code unit 截断，切断 emoji

- 位置：`src/main/prompt.ts:446-449`；`annotationFlow.ts:833`、`:837`；`context.ts:78`
- 证据：

```typescript
return clean.length > max ? `${clean.slice(0, max)}…` : clean
```

- 触发：选中文本超长且截断点落在代理对上 → 半字符进 prompt 与历史。
- 修复：统一 `truncateByCodePoint` / `Intl.Segmenter`，替换全部 `.slice(0, n)` 截断点。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-11 契约 · 模型响应缺字段校验，undefined 向下游传播

- 位置：`src/main/ai.ts:167-280`
- 描述：SSE 分帧后直接取 `choices[0].delta.content`、`usage.*`，无形状校验；缺字段进入 `UsageRecord` 后污染用量统计（`NaN`）。
- 触发：接入新兼容网关、供应商流末不发 `usage`。
- 修复：解析边界显式归一，`typeof` 判断后再赋值。
- 可归责性：实现选择缺陷（**需验证** `annotationRequest.ts` 是否有兜底）
- 置信度：中

### M-12 工程卫生 · 573 行自测代码打进生产包

- 位置：`src/main/selftest.ts`；`src/main/index.ts:82`
- 证据：`npm run build` 产物 `out/main/selftest-*.js` 为独立 chunk，说明被静态引用无法 tree-shake。
- 修复：`await import('./selftest')` 动态引入 + 构建 external，或移到 `scripts/`。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-13 工程卫生 · 魔法数字散落 6 个文件

- 位置：`prompt.ts:424`（`slice(-4)`）、`prompt.ts:428`（`800`）、`projectContext.ts:7-11`（`4000/300KB/6/3/16000`）、`context.ts:78`（`4000`）、`context.ts:216` / `annotationFlow.ts:216`（`200000`）、`ai.ts`（`2500`）
- 描述：成本与上下文阈值无集中层，单位不统一（字符/字节/token）。
- 修复：`src/shared/limits.ts` 集中导出并注明单位。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-14 可测试性 · 覆盖率门槛不含最高风险模块

- 位置：`package.json:14`
- 证据：

```
c8 ... --include=src/shared/**/*.ts --include=src/renderer/src/logic/**/*.ts --check-coverage --lines=80
```

- 描述：`annotationFlow.ts`（1,307 行）、`projectContext.ts`（677）、`ai.ts`（345）不在统计内，「覆盖率 97.95%」是局部数字。
- 触发：看 CI 绿就认为核心路径有保障，但改 `annotationFlow` 时 93 个测试无一失败。
- 修复：先把 `prompt.ts`、`annotationFlowLogic.ts`、`usageSummary.ts` 纳入 include；`annotationFlow` 先继续抽纯函数（`annotationFlowLogic.ts` 已是正确方向）。
- 可归责性：实现选择缺陷
- 置信度：确认

### M-15 文档 · 新人跑不起来

- 位置：`package.json`（无 `engines`）、`README.md`（面向用户）、`AGENTS.md`（面向 AI agent）
- 描述：Node 24 硬要求只在 `AGENTS.md` 文本里；无 `.nvmrc`、无 `CHANGELOG.md`；版本历史只有中文 git 摘要。
- 修复：`"engines": {"node": ">=24"}` + `.nvmrc` + `CHANGELOG`。
- 可归责性：实现选择缺陷
- 置信度：确认

---

## 系统性模式

| 模式 | 次数 | 代表位置 |
| --- | --- | --- |
| 无参数/空 catch | 54 | `context.ts` 10、`annotationFlow.ts` 6、`projectContext.ts` 6、`ai.ts` 5 |
| catch 只转字符串 | 171 总计 | `updates.ts:46`、`index.ts:236` |
| 布尔量拼状态 | 7 个布尔/会话 | `annotationFlow.ts:111-136` |
| IPC 裸字符串 | 42 + 41 | `index.ts` / `preload/*.ts` |
| 契约字段重复 | 3 层 | `types.ts` / `api.d.ts` / `PanelInit` |
| 平台双份实现 | 2 套 3,341 行 | `android-tablet/assets/js` vs `src/renderer` |
| 魔法数字 | ≥10 处 / 6 文件 | `prompt.ts:424,428`、`projectContext.ts:7-11` |
| 各拼一套请求 | 3 处 | `ai.ts`、`ScreenshotOcr.java`、`compress.ts` |
| code unit 截断 | ≥4 处 | `prompt.ts:448`、`annotationFlow.ts:833,837` |

---

## Top 10 最长函数（实测行数）

| # | 行数 | 位置 | 职责 | 风险 |
| --- | --- | --- | --- | --- |
| 1 | 1153 | `android-tablet/app/assets/js/app.js:1` | Android 整页逻辑 | 单文件即应用 |
| 2 | 719 | `src/renderer/src/Annotation.tsx:109` `Panel` | 面板全部 UI+状态+IPC | 组件承担控制器，无法单测 |
| 3 | 649 | `android-tablet/app/assets/js/capture.js:1` | 截屏 OCR 流程 | 与 Java 层职责交叉 |
| 4 | 633 | `android-tablet/app/assets/js/core.js:1` | prompt/thread/渲染工具 | 与 `prompt.ts` 平行 |
| 5 | 524 | `src/main/selftest.ts:37` | 全量自测 | 打包进生产 |
| 6 | 507 | `android-tablet/app/assets/js/panel.js:1` | 面板渲染 | `innerHTML` 直插 |
| 7 | 443 | `src/renderer/src/tabs/HistoryTab.tsx:46` | 历史+压缩+收藏+分页 | 一组件 4 职责 |
| 8 | 399 | `android-tablet/app/assets/js/update.js:18` | Android 更新 | 与 `updates.ts` 平行 |
| 9 | 357 | `src/main/index.ts:247` `registerIpc` | 42 个 IPC 注册 | 校验+编排+副作用混在一起 |
| 10 | 312 | `src/main/projectContext.ts:366` | 扫描+检索+diff+拼装 | 4 种模式共用一条主路径 |

---

## 如果只改三处

1. **拆 `annotationFlow.ts`，7 个布尔换 phase**（M-01）。成本最高，但同时消除状态互斥靠自觉、请求取消不完整、新交互必改上帝文件；`runId` 比对点从 12 处收敛到 reducer 内 1 处。
2. **建 `shared/channels.ts` + 类型化 invoke**（M-03）。成本约半天，消掉 83 处字面量一致性风险，`api.d.ts` 改为生成。
3. **统一错误出口 `diag` + `AppError`，空 catch 收敛白名单**（M-05/M-06）。把「静默失败」变成可观测，顺手删掉 9 关键词正则。

做完这三处，M-01/M-02/M-03/M-05/M-06/M-09 连带消失或缩小。M-04（双端重复）建议单独立项。

---

## 未覆盖 / 需验证

1. 循环依赖：未跑 `madge`/`dependency-cruiser`，人工判断无环，置信度中。
2. `annotationRequest.ts`（274 行）内部取消与 usage 兜底：只读调用点，M-09/M-11 定级依赖其实现。
3. 退出时 `history/usage/favorites` 是否强制 flush：未逐行确认 `before-quit`。
4. `context.log` 仅 512KB 截断，未见按天切分。
5. Android `Store.appendSync` 并发写是否加锁未验证。
6. 未执行 `npm audit` / `npm outdated`，`marked@15`、`dompurify@3` 维护状态未核。
