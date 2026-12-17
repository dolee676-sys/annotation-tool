# 开发 → 豆包 任务箱

豆包：你每次接到任务，**先读本文件**，再读仓库根目录的 `AGENTS.md`。不要等用户转述；这里没有新任务时，再执行用户当次明确要求的事。

开发 Agent（用户 / 其他 AI）：需要豆包实现时，必须把任务写在这里，不能只写在聊天里。

## 协议

- 任务编号格式：`DB-YYYYMMDD-NN`
- 状态只使用：`OPEN`、`IN_PROGRESS`、`DONE`、`BLOCKED`
- 豆包处理后，把本文件对应任务状态改成 `DONE` 或 `BLOCKED`，并在 `DOUBAO_TO_LEAD.md` 写详细结果（该文件不存在就新建，格式参考 `TRAE_TO_LEAD.md`：结论 → 环境 → 改动清单 → 验证命令与结果 → 未做 / 未验证）。
- 豆包不改任务要求；有歧义时标 `BLOCKED` 并写清缺什么。
- 本文件只放任务与验收要求，不放密钥、用户历史、API Key、完整私有日志。
- 最新任务放最上面。

## 当前任务

### DB-20261217-01 `DONE`（0.1.51 文档与发布止血）

**来源**：`D:\Apps\注解项目调研审计-2026-12-17\` 的 5 篇调研审计（01 体检 / 02 竞品 / 03 技术风险 / 04 架构耦合 / 05 版本规划），本次只执行 05 篇里 P0 清单的第 1–6 条（对应审计编号 D-01 ~ D-08）。用户明确要求：**只做文档与发布止血，不做动态 `num_ctx`，不开 0.2.0 重构。**

**仓库**：`C:\Users\19577\Documents\Qoder\2026-11-04\1b29deab`（Windows，PowerShell 5）。

**工作区现状（必须先看）**：HEAD `533ac54` 之上已经有一份**未提交**实现，共 21 个文件：

```
 M android-release/zhujie-tablet-latest.apk
 M docs/android-tablet.md
 M docs/apk-release-policy.md
 M docs/audits/{EVALUATION,EVAL_PENDING,MAINTAINABILITY_AUDIT,OPTIMIZATION_REVIEW,SECURITY_AUDIT}*.md
 M docs/development.md
 M docs/first-run-setup.md
 M docs/known-limitations.md
 M docs/programming-mode.md
 M docs/usage.md
 M package.json
 M src/main/annotationPipeline.ts
 M src/main/annotationRequest.ts
 M src/renderer/src/panel/PanelBlocks.tsx
 M src/renderer/src/styles.css
 M src/shared/types.ts
 M tests/core.test.ts
 M tools/check-version.sh
```

已在本地验证：`npm run typecheck` 0 错、`npm test` **532 / 532**、`npm run build` 成功、`bash tools/check-version.sh` 通过。

**你的选择（二选一，在 `DOUBAO_TO_LEAD.md` 里写明选了哪个）**：

- **A（推荐）复核后提交**：先用 `git diff` 逐项对照下面 1–7 条的验收口径，发现偏差就地修正；全部符合后按 `AGENTS.md` 的提交规范提交（**不要 push**，等用户指令）。
- **B 从零重做**：先 `git checkout -- .` 丢弃现有改动，再按下面 1–7 条自行实现。

**边界**：不改产品行为（除第 2 条的提示），不动 `numCtx` 的动态档位，不加新功能，不打包、不安装、不 push、不改 `TRAE_TO_LEAD.md`。

---

#### 1. D-01 编程模式文档口径（`docs/programming-mode.md` 第 10 条）

原文：

```
4. 「智能检索」按问题挑相关代码；「全部源码」读取全部代码，不设字数上限。
```

改为：

```
4. 日常提问走「智能检索」：按问题挑相关代码，检索预算约 1.6 万字符；需要读取全部源码、配置和依赖时，用面板顶部的瞄准框做一次全盘诊断（只对下一次提问生效）。全盘诊断本身不限制扫描字数，但最终能发出去多少取决于所选模型的上下文窗口——本机 Ollama 在编程模式下按 8192 tokens 上下文发送，超出部分可能被截断，面板完成行会显示估算提示。云端模型按自身窗口处理。
```

原因：`src/shared/settingsSchema.ts` 的 `projectMode` 只允许 `['retrieve']`，UI 没有「全部源码」开关；全盘诊断是面板顶部的瞄准框。

#### 2. D-02 上下文截断不再静默（5 处代码 + 1 处文档 + 1 项测试）

**2.1** `src/shared/types.ts` 的 `PanelDone` 末尾增加：

```ts
  /** 上下文超出所选模型窗口时的提示；正常情况不返回。 */
  notice?: string
```

**2.2** `src/main/annotationRequest.ts`：在 `StreamAnswerInput` 之前新增常量与纯函数：

```ts
/** 编程模式下发给 Ollama 的固定上下文窗口。 */
export const PROGRAMMING_NUM_CTX = 8192

/** 给回答预留的输出空间，避免把上下文顶满导致无法生成。 */
const OUTPUT_RESERVE_TOKENS = 1024

/**
 * 发送前估算提示词是否超出本机模型的上下文窗口。
 * 只对「编程模式 + 本机 Ollama」生效：云端模型由服务商按自身窗口处理，不做截断提示。
 */
export function programmingContextNotice(input: {
  domain: DomainMode
  providerKind: string
  system: string
  user: string
  locale?: Locale
}): string | null {
  if (input.domain !== 'programming' || input.providerKind !== 'ollama') return null
  const promptTokens = estimateTokens(input.system) + estimateTokens(input.user)
  if (promptTokens + OUTPUT_RESERVE_TOKENS <= PROGRAMMING_NUM_CTX) return null
  return input.locale === 'en-US'
    ? `Local model context is ${PROGRAMMING_NUM_CTX} tokens, but this request is about ${promptTokens} tokens. The excess may be truncated; use retrieval mode or a cloud model for full diagnosis.`
    : `本机模型上下文为 ${PROGRAMMING_NUM_CTX} tokens，本次发送约 ${promptTokens} tokens，超出部分可能被截断；全盘诊断建议改用智能检索或云端模型。`
}
```

同文件另外两处：

- `streamAnswerWithRetry` 里 `const numCtx = input.domain === 'programming' ? 8192 : undefined` → `? PROGRAMMING_NUM_CTX : undefined`
- `notifyPanelDone` 入参增加 `notice?: string | null`，`sendPanel('panel:done', {...})` 末尾增加 `...(input.notice ? { notice: input.notice } : {})`

**2.3** `src/main/annotationPipeline.ts`：

- 从 `./annotationRequest.ts` 的导入列表里增加 `programmingContextNotice`
- `const startedAt = Date.now()` 之后新增：

```ts
  // 本机 Ollama 编程模式固定 8K 上下文：发送前先估算，超出时在完成行给出提示，避免静默截断。
  const contextNotice = programmingContextNotice({
    domain: a.domain,
    providerKind: provider.kind,
    system: options.system,
    user: options.user,
    locale: options.locale ?? deps.uiLocale()
  })
```

- 成功路径的 `notifyPanelDone({ result, cost, latencyMs }, persistenceDeps)` 改为带 `notice: contextNotice`；**缓存命中那条不要加**（缓存没有真正发送请求）。

**2.4** `src/renderer/src/panel/PanelBlocks.tsx` 的 `MetaLine`：用 Fragment 包住原 `div.block-meta`，并在其后追加：

```tsx
      {meta.notice ? <div className="block-notice">{meta.notice}</div> : null}
```

**2.5** `src/renderer/src/styles.css` 的 `.block-meta` 规则之后新增：

```css
.block-notice {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--danger);
}
```

**2.6** `docs/known-limitations.md` 末尾（安卓那条之前）增加：

```
- 本机 Ollama 在编程模式下固定使用 8192 tokens 上下文（`num_ctx`）；全盘诊断的项目资料超出该预算时会被模型截断，面板完成行会给出「本次约 N tokens」的提示。改用智能检索或云端模型可避开。
```

**2.7** `tests/core.test.ts` 增加 1 项用例，必须覆盖：通用模式返回 `null`、云端 provider 返回 `null`、预算内返回 `null`、超预算时中文提示包含 `8192` 与「可能被截断」、`locale: 'en-US'` 走英文。

**禁止**：不要改成动态 `num_ctx`（8K/16K/32K/64K）。Ollama 抬高 `num_ctx` 会直接涨 KV cache 内存，且很多模型训练窗口本身只有 8K/32K，必须先读模型元数据上限，属于 0.2.0 范围。

#### 3. D-03 修 5 处文档断图

`selftest/*.png` 只在本地工作区、**没有进版本库**（`git ls-files selftest` 只有 `package-selftest.txt`），所以 GitHub 上必然打不开。删除以下引用（连同其后空行）：

- `docs/usage.md`：`![提问](../selftest/panel-ask-answer.png)`、`![收藏](../selftest/deps.favorites.png)`、`![历史已满](../selftest/history-full.png)`、`![综合摘要](../selftest/history-compressed.png)`
- `docs/first-run-setup.md`：`![选择服务商](../selftest/models-cloud.png)`

保留文字步骤即可，**不要**把 png 加回版本库。验收：`grep -rn '../selftest/' docs/` 0 命中。

#### 4. D-04 / D-05 统一 Android 版本源

**已核实的事实**：`android-release/zhujie-tablet-latest.apk` 与 `zhujie-tablet-0.1.45.apk` 的 SHA-256 完全相同（`a379fc18…`），而 `latest.json` 声明 `0.1.46`（`a0916794…`，size 268299）→ 用户从 README 直链下载到的是旧包。

**4.1** 用 `android-release/zhujie-tablet-0.1.46.apk` 覆盖 `zhujie-tablet-latest.apk`。

> **Git 陷阱（必读）**：两个文件 size 都是 268299，且 `Copy-Item` 会保留源文件的 LastWriteTime（所有 APK 都是 `2026/11/29 15:35:58`）。Git 的 stat 缓存会认为「没变」，`git status` 不显示这个二进制修改。必须先把 mtime 刷新再 `git add`：
>
> ```powershell
> $f = 'android-release/zhujie-tablet-latest.apk'
> (Get-Item $f).LastWriteTime = Get-Date
> git add $f
> ```
>
> 否则这次修复会静默丢失。

**4.2** 扩展 `tools/check-version.sh` 为三道闸（保留原有 build.sh ↔ Manifest 校验）：

- build.sh ↔ `AndroidManifest.xml`（原有）
- `latest.json` ↔ 它 `url` 指向的 APK：`sha256` 与 `size` 必须与实际文件一致
- `zhujie-tablet-latest.apk` ↔ 该 APK：sha256 必须一致

实现提示：`set -euo pipefail` 下 grep 未命中会直接中断，解析 JSON 的 helper 要兜住；sha256 用 `sha256sum`，没有就回退 `shasum -a 256`；size 用 `stat -c %s`，macOS 回退 `stat -f %z`。

验收输出：`版本一致：源码 0.1.47 (1025)；已发布 0.1.46 (1024)`。本地 Windows 没有 bash，用 `D:\Git\bin\bash.exe` 跑：

```powershell
& 'D:\Git\bin\bash.exe' -lc "cd '/c/Users/19577/Documents/Qoder/2026-11-04/1b29deab' && bash tools/check-version.sh"
```

**4.3** `docs/android-tablet.md` 第 7 行之后加：

```
> 版本口径：`android-tablet/build.sh` 的 `VERSION_NAME/VERSION_CODE` 是唯一版本源，可能高于已发布版本（未发布的开发版）；**已发布版本以 `latest.json` 为准**，`zhujie-tablet-latest.apk` 必须与它指向的 APK 逐字节一致（`bash tools/check-version.sh` 会校验 sha256 与 size）。
```

**4.4** `docs/apk-release-policy.md` 的「现状」小节末尾加过渡期说明：在首个 Release 迁移完成前，README 与 `docs/android-tablet.md` 的下载入口仍指向 `main` 分支的 `zhujie-tablet-latest.apk`，因此它必须与 `latest.json` 指向的 APK 逐字节一致；`build.sh` 的版本号允许高于已发布版本。

#### 5. D-06 审计文档自相矛盾（`docs/audits/` 5 篇）

每篇 H1 之后插入同一行：

```
> **历史快照**（基于 `0.1.48`，2026-11-29/30）：本文件随仓库公开归档，结论以当前代码为准，不再代表最新状态。
```

另外改两处措辞：

- `EVALUATION_2026-11-30.md`：`只留在本地，不上传。` → `本文件随仓库公开归档。`
- `EVAL_PENDING_2026-11-30.md`：`- 本文件只留本地，不上传。` → `- 本文件随仓库公开归档（见文首说明）。`

**不要 `git rm` 这些文件**，也不要改写 git 历史（理由见 `docs/apk-release-policy.md`）。

#### 6. D-08 打包目标对齐（`package.json`）

`build.win.target`：`["nsis","portable"]` → `["dir"]`，与 `.github/workflows/release.yml` 的 `electron-builder --win --dir --x64` 一致。`nsis` 配置块可以留着不动。

`docs/development.md` 两处同步：

- `npm run dist        # electron-builder 打包` → `npm run dist        # electron-builder 打包（win.target=dir，产出 release/win-unpacked，与 Release 的 zip 一致）`
- 「未验证」清单里删掉 `NSIS 安装包、`

#### 7. 强制约束

1. **不要新增 i18n 键**：`tests/i18nLocales.test.ts` 用基线 528 键做逐字校验；需要中英文案时按 `locale === 'en-US' ? ... : ...` 三元写（`src/main/prompt.ts` 已有先例），否则要同步改基线。
2. **不要打包 / 安装 / push**：提交可以，推送要等用户当次明确指令。
3. **不要动 `numCtx`**（见第 2 条禁止项）。
4. **不要动 `docs/audits/` 的文件存在性**，只加标注。

---

#### 验收命令

```bash
npm run typecheck
npm test                 # 期望 532 / 532（新增 1 项后）
npm run build
bash tools/check-version.sh
grep -rn '../selftest/' docs/    # 期望 0 命中
git diff --stat
```

#### 报告要求

在 `DOUBAO_TO_LEAD.md` 顶部写 `DB-20261217-01`，给出：

- 选的是 A（复核现有改动）还是 B（从零重做）；
- 每条验收命令的退出码与测试数；
- 逐条列出 1–7 的完成状态（完成 / 偏差 / 未做）；
- 明确列出未验证项；
- 是否改动任何任务要求之外的文件；
- 提交哈希（如果提交了）与是否 push（应为否）。
