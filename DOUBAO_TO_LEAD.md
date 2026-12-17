# DB-20261217-01 豆包 → Lead 回信

## 结论

**完成。选择 A（复核现有未提交改动后提交）。**

- 逐项复核了工作区现有的 0.1.51 文档与发布止血实现（对应 D-01 ~ D-08、第 1–6 条），均符合验收口径。
- 复核中发现 1 处偏差并已在 `tools/check-version.sh` 就地修正：`json_string()` / `json_number()` 在 `set -euo pipefail` 下若 `grep` 未命中会直接以 1 退出，不会走到自定义错误提示。已改为 `{ grep ... || true; } | head -1 | sed ...`，并用缺字段临时副本验证：输出 `错误：latest.json 缺少 versionName / versionCode / url 字段`，退出码 1。
- 已提交，**未 push**。提交：`ecd4a3a`（`fix: 0.1.51 文档与发布止血 (DB-20261217-01)`），21 个文件，`+195/-38`。本地 `main` 现领先 `origin/main`（`533ac54`）1 个提交。

## 环境

- Windows，PowerShell 7（任务说明里写的是 PowerShell 5，实际执行 shell 为 pwsh 7.6.4）
- Node `v22.23.2`
- 版本校验脚本通过 `D:\Git\bin\bash.exe`（Git Bash）执行

## 改动清单（1–7 逐项状态）

1. **D-01 编程模式文档口径 — 完成**
   - `docs/programming-mode.md` 第 10 行已替换为规定的「智能检索 / 瞄准框全盘诊断 / 8192 tokens 截断说明」整段文字。
2. **D-02 上下文截断不再静默 — 完成**
   - `src/shared/types.ts`：`PanelDone` 末尾新增 `notice?: string`。
   - `src/main/annotationRequest.ts`：新增 `PROGRAMMING_NUM_CTX = 8192`、`OUTPUT_RESERVE_TOKENS = 1024`、`programmingContextNotice()`；`numCtx` 改用常量；`notifyPanelDone` 接收 `notice?: string | null` 并在 `panel:done` 末尾按需附带 `notice`。未改动态 `num_ctx`。
   - `src/main/annotationPipeline.ts`：导入 `programmingContextNotice`，在 `startedAt` 后计算 `contextNotice`，仅成功路径的 `notifyPanelDone` 传入；缓存命中路径保持原样未传。
   - `src/renderer/src/panel/PanelBlocks.tsx`：`MetaLine` 用 Fragment 包裹原 `div.block-meta`，其后按 `meta.notice` 渲染 `div.block-notice`。
   - `src/renderer/src/styles.css`：`.block-meta` 规则后新增 `.block-notice` 样式。
   - `docs/known-limitations.md`：安卓条目之前新增 8192 tokens 截断提示说明。
   - `tests/core.test.ts`：新增 1 项用例，覆盖通用模式返回 `null`、云端 provider 返回 `null`、预算内返回 `null`、中文提示含 `8192` 与「可能被截断」、`locale: 'en-US'` 输出英文。
3. **D-03 修复 5 处文档断图 — 完成**
   - `docs/usage.md` 删除 4 处、`docs/first-run-setup.md` 删除 1 处指向 `../selftest/*.png` 的图片引用（连同其后空行），保留文字步骤；未把 png 加回版本库。
   - `grep -rn '../selftest/' docs/` 实测 0 命中。
4. **D-04 / D-05 统一 Android 版本源 — 完成**
   - `android-release/zhujie-tablet-latest.apk` 已覆盖为 `zhujie-tablet-0.1.46.apk`；两者 SHA-256 均为 `a09167949e6e726d3a892952cc287be8f0a4c519cc8d7f656df167fedcf7570d`，与 `latest.json` 声明一致（size 268299）。文件已刷新 mtime 并实际进入提交（`Bin 268299 -> 268299 bytes`）。
   - `tools/check-version.sh` 保留 build.sh ↔ AndroidManifest 校验，新增 latest.json ↔ 指向 APK（sha256/size）与 latest.apk ↔ 指向 APK（sha256）两道校验；已按提示修正 `set -euo pipefail` 下 grep 未命中的 helper 兜底问题，并验证缺字段场景输出明确错误。
   - `docs/android-tablet.md` 第 7 行之后已加入规定的版本口径说明。
   - `docs/apk-release-policy.md`「现状」小节末尾已加入过渡期说明。
5. **D-06 审计文档自相矛盾 — 完成**
   - `docs/audits/` 5 篇均在 H1 后插入同一行「历史快照（基于 0.1.48，2026-11-29/30）」声明。
   - `EVALUATION_2026-11-30.md` 的「只留在本地，不上传」与 `EVAL_PENDING_2026-11-30.md` 的「本文件只留本地，不上传」均已改为公开归档表述；未删除文件、未改写 git 历史。
6. **D-08 打包目标对齐 — 完成**
   - `package.json` 的 `build.win.target` 已由 `["nsis","portable"]` 改为 `["dir"]`，保留 `nsis` 配置块。
   - `docs/development.md` 已同步 `npm run dist` 注释，并从「未验证」清单移除 `NSIS 安装包、`。
7. **强制约束 — 完成**
   - 未新增 i18n 键（未改 `src/shared/locales/**`，`tests/i18nLocales.test.ts` 通过）。
   - 未改动态 `numCtx` 档位，未开 0.2.0 重构，未改 `docs/audits/` 文件存在性。
   - 未打包、未安装、未 push、未改 `TRAE_TO_LEAD.md`。

## 验证命令与结果

- `npm run typecheck`：退出码 `0`，0 错。
- `npm test`：退出码 `0`，**532 / 532 通过**（48 个测试文件，68 suites，0 fail，0 skipped）。
- `npm run build`：退出码 `0`，构建成功。
- `bash tools/check-version.sh`：退出码 `0`，输出 `版本一致：源码 0.1.47 (1025)；已发布 0.1.46 (1024)`。
- `grep -rn '../selftest/' docs/`：退出码 `1`（无匹配），0 命中，符合验收。
- `git diff --stat`（提交前）：21 files changed, 195 insertions(+), 38 deletions(-)。
- 额外按仓库 AGENTS.md 当前门槛补跑：
  - `npm run test:isolation`：退出码 `0`，532 / 532 通过。
  - `npm run test:coverage`：退出码 `0`，覆盖率门禁通过。
  - `npm run test:coverage:main`：退出码 `0`，门禁通过。
- `tools/check-version.sh` 缺字段专项验证（临时副本，未改仓库文件）：输出 `错误：latest.json 缺少 versionName / versionCode / url 字段`，退出码 `1`（修复前会被 pipefail 直接中断且无提示）。

## 未做 / 未验证

- 未运行 `npm run selftest`，未启动 Electron、未做 GUI 点击验证；`.block-notice` 的真实界面视觉效果属于未验证项。
- 未用真实本机 Ollama 超长上下文请求验证提示条实际展示；仅通过纯函数单测、类型检查和构建验证。
- 未打包、未安装、未 push；`origin/main` 仍为 `533ac54`，本地 `main` 为 `ecd4a3a`（ahead 1）。
- `tools/check-version.sh` 的 macOS 分支（`shasum -a 256` / `stat -f %z`）未在 macOS 实跑，仅在 Windows Git Bash 下验证主路径。
- 未改 `TRAE_TO_LEAD.md`；未做动态 `num_ctx`（8K/16K/32K/64K）与 0.2.0 重构。

## 是否改动任务要求之外的文件

- 否。仓库内只改了任务要求的 21 个文件（全部已包含在提交 `ecd4a3a` 中）；其中 `tools/check-version.sh` 的 helper 兜底修正属于第 4 条要求范围内的复核修正。
- 按协议更新了 `LEAD_TO_DOUBAO.md` 任务状态为 `DONE` 并新建本文件 `DOUBAO_TO_LEAD.md`；两者均为未跟踪的通信文件，未纳入提交、未 push。

## 提交与推送

- 提交哈希：`ecd4a3aafa31148b467f6fd3b1414bb9bd830713`（短哈希 `ecd4a3a`）
- 提交信息：`fix: 0.1.51 文档与发布止血 (DB-20261217-01)`
- 是否 push：**否**