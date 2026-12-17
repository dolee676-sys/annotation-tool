# 从源码运行（开发者）

> 普通用户不需要看这一节。下载绿色版即可使用，安装方式见 [Windows 安装、升级与卸载](install-windows.md)。

要求：Node.js ≥ 20、Windows 10/11；单元测试和 CI 使用 Node 24。

## 安装与启动

```bash
npm install
npm run dev
```

如果 npm 11 拦截安装脚本：

```bash
npm approve-scripts electron esbuild selection-hook
```

国内网络下载 Electron 较慢时：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
```

## 常用命令

```bash
npm run typecheck   # 主进程 + 渲染进程类型检查
npm test            # 单元测试与 LLM 客户端错误分支测试
npm run build       # 生产构建到 out/
npm run selftest    # 用本地 mock 模型跑通全链路，截图写入 selftest/
npm run dist        # electron-builder 打包（win.target=dir，产出 release/win-unpacked，与 Release 的 zip 一致）
```

## 打包与安装到本机

```bash
npm run build
npx electron-builder --win --dir --x64 --config.win.signAndEditExecutable=false
powershell -ExecutionPolicy Bypass -File scripts/install-shortcut.ps1
# 如需改安装位置：
# powershell -ExecutionPolicy Bypass -File scripts/install-shortcut.ps1 -InstallDir 'D:\Apps\zhujie'
```

`signAndEditExecutable=false` 是为了绕开本机 Windows 无法创建符号链接、导致签名工具解压失败的问题。安装脚本会先调用 `scripts/patch-exe.ps1`，把 `build/icon.ico` 和版本信息写入 exe，再复制到安装目录；如果只打包不安装，需要手动运行一次 `scripts/patch-exe.ps1`。

## 项目结构

```text
src/main/index.ts        应用生命周期、IPC 编排、流式请求与用量落库
src/main/selection.ts    全局取词、鼠标/键盘钩子、物理像素 → DIP
src/main/selectionCore.ts 取词服务启动/停止/失败重试
src/main/context.ts      从划词窗口读取前后文，支持文档全文定位
src/main/windows.ts      小框 / 注解面板 / 设置窗口 / 托盘
src/main/ai.ts           Ollama 原生 + OpenAI 兼容流式客户端、token 统计
src/main/settings.ts     配置持久化、应用白名单、密钥加密、提示词迁移
src/main/usage.ts        JSONL 用量记录
src/main/history.ts      JSONL 历史对话与综合摘要
src/main/favorites.ts    收藏存储
src/main/compress.ts     历史分批归纳与最终综合摘要
src/main/updates.ts      更新检查、SHA-256 校验、安装失败回滚
src/main/updateSafety.ts 更新校验、安装结果解析与校验失败清理
src/main/applyUpdateScript.ts 更新时替换文件/备份/回滚的 PowerShell 脚本
src/main/security.ts     本地页面信任判断（导航 / IPC 共用）
src/shared/presets.ts    服务商预设、免费模型标识、配置/充值教程
src/shared/pricing.ts    内置人民币价目与费用估算
src/shared/version.ts    版本号比较
src/preload/index.ts     设置窗口的 IPC 桥
src/preload/panel.ts     注解面板的最小权限 IPC 桥
src/preload/chip.ts      划词小框的最小权限 IPC 桥
src/renderer/            React 界面（单入口按 hash 分流）
src/shared/types.ts      主进程 / 渲染进程共享契约
tests/core.test.ts       纯函数、提示词、提问/注解模式、导航安全单元测试
tests/ai.test.ts         OpenAI / Ollama 解析、401、坏行、中止测试
tests/selection.test.ts  取词服务启动失败、错误保留与重试测试
tests/updates.e2e.test.ts 更新包校验失败删除、替换成功、替换失败回滚
tests/history.test.ts    历史压缩/删除/清空失败回滚
tests/settings.test.ts   设置写盘失败、密钥加密与读取
tests/compress.test.ts   压缩提交失败时旧记录保留
```

## 安全边界

- 小框、注解面板、设置窗口分别使用独立的 preload：小框只有 `chipClick`，面板只有 `panel:*` 与复制，只有设置窗口能读写配置、历史和用量。
- 三个窗口都启用 `sandbox`、`contextIsolation`，关闭 `nodeIntegration`。
- 拦截 `will-navigate` / `will-redirect` / `will-frame-navigate`：非应用自身页面的导航一律阻止，http/https 链接交给系统浏览器打开。
- 所有 IPC handler 校验发送方 URL，非本地应用页面直接拒绝。
- 生产构建 CSP 使用 `connect-src 'self'`，并禁用 `object`、`base`、`frame`。

## 数据与隐私

- 默认「仅本机」：只允许 `localhost` / `127.0.0.1` / `::1` 的地址；关闭后才会访问你配置的云端接口
- 无账号、无遥测、无云同步
- 自定义接口填写的输入/输出价格会优先用于费用估算，不会被内置价目覆盖
- 数据文件明细、备份与卸载见 [数据位置、备份与卸载](data-backup.md)，完整说明见 [PRIVACY.md](../PRIVACY.md)

## 验证记录

<details>
<summary>开发验证记录（2026-11-05，点开）</summary>

- `npm run typecheck`：通过
- `npm test`：39 项通过（价目、消耗倍率、百炼模型排序与分组、百炼版标识、面板/设置页模型同步、非对话模型过滤、语言解析与英文提示词、设置语言迁移、免费标识、选区标记、多轮追问、提问先作答、选中问题先回答再解释、词/问题/段落分流、导航信任、版本比较与发布页版本解析、更新包校验/结果解析、更新脚本成功替换、失败回滚、历史压缩提交/失败回滚/清空回滚、设置写盘失败与密钥加密、压缩提交失败保留旧记录、旧用量 latencyMs 守卫、OpenAI SSE、Ollama NDJSON、401、坏行、中止、模型列表、取词服务生命周期）
- `npm run build`：通过（主进程 / 3 个 preload / 渲染进程）
- Release 工作流现在会先跑 `npm test`，再构建和发布，测试失败不会出包
- `npm run selftest`：通过
  - 模拟划词 → 小框 → 面板 → 流式输出 → 入库
  - 注解 2 次、提问 2 次，加历史压缩等共 7 次请求 / 4260 tokens；`turns=2`，验证追问带上了上一轮回答
  - 历史记录按会话合并：自测生成 2 个对话，每个显示「2 轮问答」，详情能展开全部问答
  - 历史收藏：逐条收藏后收藏数 +1，再次点击取消收藏后恢复
  - 更新器 E2E：临时目录模拟替换成功；故意让复制失败，确认旧文件回滚；校验和不匹配时删除下载文件
  - 历史压缩：模拟 1000 条 → 压缩最早 800 条 → 保留 200 条、生成 1 份摘要
  - 历史上限：文件 1004 行，压缩后重写为 200 行
  - 安全边界：面板 preload 只暴露面板能力；设置窗口不暴露面板/小框能力；面板导航到本地非应用页面后 URL 仍停留在 `#panel`
  - 模型教程：设置页展开服务商教程并截图 `selftest/provider-guide.png`
  - 超长选中：上限 100 字时面板显示「已截断，仅发送前 100 字」
  - 取词服务：自测主动停止全局钩子，避免真实桌面划词干扰；单独的生命周期测试覆盖启动失败与重试
- 更新：GitHub Actions CI 与 Release 均成功；v0.1.13 安装包附带 SHA-256 校验文件，并与 Release 资产 digest 一致
- 打包版：安装到 `D:\Apps\zhujie` 后执行 `--selftest`，exit=0、requests=7

未验证：真实 Ollama / LM Studio 推理、真实第三方应用中的系统级鼠标点击、macOS / Linux。

</details>
