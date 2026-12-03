# GUI 清单（可重复执行 · 不抢前台）

本清单是 `T-EVAL-20261130` 回信中承诺的落地物：把「必须看界面才能确认」的用例固化成表，
每条用例绑定一个可机读证据，由 `npm run test:gui-checklist` 一次性跑完并逐条判定。

## 执行方式

```powershell
npm run test:gui-checklist
```

- 脚本：`scripts/gui-checklist.cjs`
- 底层：`npm run selftest`（= `electron-vite build && electron . --selftest`），驱动真实渲染进程与真实 IPC，
  用内置 Mock 模型服务替代网络，逐页 `capturePage()` 出图。
- 产出目录：脚本自动探测两个候选位置，取本次产出最多的那个
  - 仓库根 `selftest/`（源码运行时常见）
  - `%TEMP%/zhujie-selftest/selftest/`（实测 `electron . --selftest` 下 `app.isPackaged` 为 true 时落在这里）
  - `result.json`：用量/历史/收藏/应用扫描/上下文探针的结构化结果
  - `*.png`：界面截图（最多 18 张；中途失败会少于 18 张）
  - `gui-checklist.log`：本次完整标准输出，含所有 `SELFTEST_*` 证据行
- 清理策略：只删上一次的截图、`result.json` 和日志，不会删除 `selftest/` 下其它受版本管理的文件
- 判定行：`[gui-checklist] SUMMARY pass=.. fail=.. skip=.. exit=..`

## 环境前置

| 条件 | 要求 | 缺失后果 |
| --- | --- | --- |
| Node | 22+（项目基线），`node --version` 可执行 | 无法 build |
| 依赖 | 已执行 `npm ci`，`node_modules/electron/dist/electron.exe` 存在 | 无法启动 Electron |
| 环境变量 | 不得残留 `ELECTRON_RUN_AS_NODE=1`（脚本会自动从子进程环境剔除） | Electron 被当成 Node 运行，直接退出 |
| 桌面会话 | 需要可见桌面会话；锁屏可以，纯 session 0 / 无桌面不行 | `capturePage()` 与窗口创建失败 |
| 网络 | 不需要外网（模型走本机 Mock） | — |
| Maven | `mvn -v` 可执行则编译类用例才有信息量 | 相关用例判为 SKIP，不算通过 |
| 剪贴板 | 锁屏时剪贴板不可用 | 复制类用例自动 SKIP |
| 前台 | **不需要**抢前台、不需要真实鼠标；用例通过 `sendInputEvent` 与 `executeJavaScript` 驱动自己的窗口 | — |

注意：运行期间会短暂创建面板/设置窗口（`showInactive`），但不抢前台、不弹模态框；
这就是「不依赖抢前台」的实现方式，也是它能进自动化的前提。

## 用例表

「离屏可跑」= 只需可见桌面会话，不需要解锁、不需要前台焦点。

### A. 选区与面板基础

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-01 | 应用白名单生效：非白名单应用选区不弹小框 | `SELFTEST_OK` 前置断言（无小框） | 离屏可跑 |
| G-02 | 小框 preload 只暴露 `chipClick/getLocale/onAppear` | `SELFTEST_OK` 前置断言 | 离屏可跑 |
| G-03 | 选区后小框出现，点击后打开注解面板 | `chip.png`、`panel.png` | 离屏可跑 |
| G-04 | 面板内切换模型后追问生效 | `panel-switch.png` | 离屏可跑 |
| G-05 | 小框「提问」按钮打开提问态面板 | `panel-ask.png` | 离屏可跑 |
| G-06 | 多轮追问记忆：连续两问后 `turns=2` | `SELFTEST_TURNS`（`turns=2`） | 离屏可跑 |
| G-07 | 收藏按钮写入当前问题 | `SELFTEST_FAVORITE` | 离屏可跑 |
| G-08 | 面板 preload 无敏感能力，且导航到外部 URL 被拦 | `SELFTEST_PANEL_SECURITY` | 离屏可跑 |
| G-09 | 固定面板（pin）状态可切换并渲染 | `panel-pinned.png` | 离屏可跑 |
| G-10 | 用量记账：4 次请求 / 1600 tokens / 2 个模型 | `SELFTEST_OK` 前置断言 | 离屏可跑 |

### B. 设置 / 历史 / 收藏 / 用量页

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-11 | 历史列表与费用估算正确 | `SELFTEST_HISTORY` | 离屏可跑 |
| G-12 | 写入成本样本可计算 | `SELFTEST_COST_SAMPLE` | 离屏可跑 |
| G-13 | 设置页 API Key 只回传遮蔽值，不回传明文 | `SELFTEST_SETTINGS_SECURITY` | 离屏可跑 |
| G-14 | 设置各页可渲染（模型/供应商/提示词/关于） | `models.png`、`models-cloud.png`、`provider-guide.png`、`prompt.png`、`about.png` | 离屏可跑 |
| G-15 | 历史线程详情与收藏页数据一致 | `SELFTEST_HISTORY_THREAD`、`SELFTEST_HISTORY_FAVORITE` | 离屏可跑 |
| G-16 | 历史文件落盘与超限压缩 | `SELFTEST_HISTORY_FILE`、`SELFTEST_HISTORY_COMPACT`、`SELFTEST_HISTORY_AFTER_COMPRESS`、`SELFTEST_COMPRESS` | 离屏可跑 |
| G-17 | 本地 Ollama 供应商可流式返回并列出模型 | `SELFTEST_OLLAMA`（`streamed>0`） | 离屏可跑 |

### C. 模式与提示词

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-18 | 增强（deep）模式已删除：面板拒绝 `panelSetDepth('deep')` | `SELFTEST_DEPTH` | 离屏可跑 |
| G-19 | 通用模式无编程图标、无附加文件入口 | `SELFTEST_GUI_GENERAL` | 离屏可跑 |
| G-20 | 通用提问把「用户当前的问题」放在选中文字之前 | `SELFTEST_GUI_ASK_CENTERED` | 离屏可跑 |
| G-21 | 编程模式出现编程/轻量/全盘三个图标 | `SELFTEST_GUI_PROGRAMMING` | 离屏可跑 |
| G-22 | 未勾选检查时不自动编译 | `SELFTEST_GUI_NO_AUTO_COMPILE` | 离屏可跑 |
| G-23 | 轻量检查与全盘诊断互斥，提问后自动关闭 | `SELFTEST_OK` 前置断言（`aria-pressed`） | 离屏可跑 |
| G-24 | 轻量检查真的执行编译，输出含退出码与 `文件:行,列`，中文不乱码 | `SELFTEST_GUI_COMPILE_OUTPUT` | 离屏 + `mvn`；无 `mvn` 判 SKIP |
| G-25 | 参考项目同文件与标记内容进入上下文 | `SELFTEST_GUI_REFERENCE` | 离屏可跑 |
| G-26 | 短追问不带项目块（`【项目上下文未加载】`）以控制费用 | `SELFTEST_GUI_FOLLOWUP_CHEAP` | 离屏可跑 |
| G-27 | 领域切换在 200ms 内不回滚 | `SELFTEST_GUI_DOMAIN_STABILITY` | 离屏可跑 |
| G-28 | 追问不带深度/分节模板，使用去模板提示词 | `SELFTEST_GUI_FOLLOWUP` | 离屏可跑 |
| G-29 | 切换模型不改变已有追问数量 | `SELFTEST_GUI_MODEL_SWITCH` | 离屏可跑 |
| G-30 | 收藏保存完整 `thread`（长度等于 turns） | `SELFTEST_GUI_FAVORITE` | 离屏可跑 |

### D. 剪贴板（需解锁）

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-31 | 剪贴板可读写探针 | `SELFTEST_GUI_CLIPBOARD`（`ok:true`） | **需解锁**；锁屏时判 SKIP |
| G-32 | 「复制完整对话」内容非空且包含追问与分隔符 | `SELFTEST_GUI_COPY` | **需解锁**；锁屏时判 SKIP |

### E. 生命周期与取消

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-33 | 编译进行中关闭面板会中止编译，且不残留活动注解 | `SELFTEST_GUI_COMPILE_CANCEL` | 离屏 + `mvn`；无 `mvn` 判 SKIP |
| G-34 | 回答进行中关闭面板会清空活动注解、销毁面板、隐藏小框 | `SELFTEST_GUI_CLOSE` | 离屏可跑 |

### F. 全流程收口

| ID | 场景 | 证据 | 前置 |
| --- | --- | --- | --- |
| G-35 | 应用扫描结果非空 | `SELFTEST_APPS`（`count>0`） | 离屏可跑 |
| G-36 | 上下文提示词构建（选中标记 + 文章片段） | `SELFTEST_CONTEXT`（`promptOk:true`） | 离屏可跑 |
| G-37 | 全流程无未捕获异常，进程以 0 退出 | `SELFTEST_OK` + 退出码 0 + `result.json` 可解析 | 离屏可跑 |

## 判定规则

- 一条用例的所有证据标记都出现 → `PASS`。
- 标记缺失 → `FAIL`（`selftest` 内部断言失败会直接打 `SELFTEST_FAIL` 并以 1 退出）。
- 标记存在但值为 `skipped`，或前置不满足（无 `mvn` / 剪贴板不可用）→ `SKIP`，**不计入通过**。
- `fail>0` 或 `SELFTEST_OK` 缺失时脚本以非 0 退出，可直接作为门禁。
- 任何「未执行」的用例必须在报告里写「未验证」，不得按通过计。

## 已知问题（2026-12-03 已修复）

首次运行 `pass=28 fail=7 skip=2`，唯一根因是 G-33，其余 6 条（G-01/G-02/G-10/G-23/G-34/G-37）均为级联失败。
两个原因叠加：

1. `taskkill /T /F` 只杀到 `java` 一层，`java → cmd → ping` 的孙进程成为孤儿继续跑完，产物照样生成；
2. 夹具用 `ping ... & echo` 串联，`&` 是无条件连接符，即使 `ping` 被杀，`cmd` 仍执行 `echo`。

修复后当前结果：`pass=37 fail=0 skip=0`（锁屏环境下剪贴板两条会自动 SKIP，为 35/0/2）。
