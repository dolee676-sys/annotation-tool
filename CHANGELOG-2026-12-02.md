# 注解桌面端变更说明：删除 Web 端 + 主进程覆盖率门禁收尾

日期：2026-12-02　|　提交：`f4836f5`（已推送 main）　|　状态：工作区干净

## 一句话结论

这次把遗留的 Web 端整套从版本库删干净了（8 个文件 + `test:web` 脚本），同时补了回调路径测试、把主进程函数覆盖率门禁从 67 抬到 70（实测 70.79%，441/623），并修掉一个 favorites 测试的类型错误。代码已提交并推送（commit `f4836f5` → main），六道门禁全绿、工作区干净。**但还没打 tag、没发 Release、没升版本号**：公开安装的 v0.1.48 仍是删除前的代码，这次改动要等下次发版才进正式安装包。

## 一、变更清单（做了什么，以及为什么）

**1. 删除 Web 端（用户明确指令「web端可以完全删除了」）**

- 删掉的 8 个 git 追踪文件：
  - `annotation-web/.注解.qoder.site`
  - `annotation-web/app.js`
  - `annotation-web/dist/app.js`
  - `annotation-web/dist/index.html`
  - `annotation-web/dist/styles.css`
  - `annotation-web/index.html`
  - `annotation-web/styles.css`
  - `tools/check-web-rules.js`
- `package.json` 移除 `scripts.test:web`（原本是 `node tools/check-web-rules.js`），其余脚本（`test:shared` 等）不动。
- 为什么：桌面端才是主线，Web 端是早期遗留，留着只带来维护成本（一条专门脚本 + 一套规则检查 + 两份 dist 产物），而 CI 本来就不跑它。用户要彻底删除，所以不做归档——之前提过的「归档到 archive/」方案作废。
- 为什么能删干净（关联核查）：`check-web-rules.js` 只读 `annotation-web/app.js`，没有其他引用；全仓源码/配置层对 `test:web`、`check-web-rules` 的活引用为 0（历史 md 里的提及是记录，不改）；`ci.yml` 七步里没有 Web 门禁。

**2. 测试补强（给门禁上调提供真实依据）**

- `tests/appBootstrap.test.ts`：本轮补装配层的回调路径（updater 的 onProgress/onStatus、selection 的 onWheel/onEscape、window-all-closed 不退出、IPC 信任校验、ensureSettingsSaved 失败带原因、本地模型补拉等），appBootstrap 语句覆盖到 540/562 = 96%。
- `tests/windows.test.ts`：补充 77 行。
- `tests/favorites.test.ts`：新增 159 行。
- 用例数变化：上一轮 398 → 本轮 421（+23），52 suites，fail 0；isolation 守卫 matched 39 → 40。
- 为什么：门禁要从 67 抬到 70，必须有真实多出来的覆盖撑着，不能靠调低分母虚高。补的都是只在运行时才暴露的回调分支——这些恰恰是之前失败路径（abort / reject / return false）翻车的结构性缺口。

**3. 覆盖率门禁上调 67 → 70**

- `scripts/coverage-truth.cjs` 阈值从 67 改到 70。
- 实测函数覆盖 70.79%（441/623，AST 全函数分母）≥ 70，留了约 0.79 个百分点余量。
- 为什么：棘轮式上调（只升不降），锁住已经拿到的覆盖，防止后续改动把它悄悄退回去。

**4. 修复 favorites 测试类型错误**

- `tests/favorites.test.ts` 的 `record()` 工厂补 `totalTokens: 0`、`cost: 0`。
- 根因：`src/shared/types.ts:224-242` 的 `FavoriteRecord` 把这两个字段定义为必填 `number`，工厂漏填，加上 `Partial` 展开让类型推断变成 `number | undefined`，触发 TS2322。
- 为什么：这是 QA 首轮查出的唯一红灯，typecheck 过不了。只改了测试工厂两行，`src/` 生产代码一行没动。

## 二、验证结果（六道门禁，逐条 exit=0）

- `npm run typecheck` → exit=0，两个 tsconfig 无报错，TS2322 已消失。
- `npm test` → exit=0，守卫 matched=40；421 例 / 52 suites / pass 421 / fail 0。
- `npm run test:isolation` → exit=0，matched=40，421/421 通过。
- `npm run test:coverage` → exit=0，四个维度：Stmts 96.95% / Branch 84.63% / Funcs 92.66% / Lines 96.95%，均 ≥ 80。
- `npm run test:coverage:main` → exit=0，函数 70.79%（441/623，AST 全函数分母）≥ 阈值 70；参考口径 87.33%（441/505）；Stmts 85.90%、Branch 80.84%。
- `npm run build` → exit=0，main / preload / renderer 三段全部 built。

补充：日志里出现的 `EPERM`、`[history]` / `[settings]` 写入失败、`MODULE_TYPELESS_PACKAGE_JSON`，都是故障注入用例的预期输出，不是失败——依据是对应命令 fail=0、exit=0。另有只读核查：`node -e JSON.parse(package.json)` 通过；`test:web` 与 `check-web-rules` 无活引用。以上数字均为本次实测，不是估算。（提交前未重跑门禁，依据是 13:35 的这轮六道全绿报告；提交内容纯版本控制操作，没改源码。）

## 三、版本与仓库状态

- commit `f4836f5`（chore: 移除 Web 端并完成主进程覆盖率门禁收尾）：13 files changed, 291 insertions(+), 1879 deletions(-)。
- 已 push 到 main，远端 main 指针已确认更新到 `f4836f5182a24cb445da434fad12979cd9076694`。
- `git status --short` 为空，工作区干净；协作文档按规则不进 git。
- 当前 `package.json` version 仍是 0.1.48；已发布的 v0.1.48 / Release #29 是删除前的代码。
- 未打新 tag、未发 Release、未升版本号、未打包、未安装、未启动窗口。本次删除要等下次发版（建议升 0.1.49）才会进正式安装包。

## 四、影响范围与兼容性

- 桌面端行为不变：`src/` 生产代码一行没动，改的只有测试、脚本阈值和文件删除。
- Android 端未动：`android-tablet/`、`android-release/` 原样保留，`shared/model-data.json`（桌面↔安卓共享）保留；`test:shared` 等脚本不动。
- CI 不受影响：本来就不跑 `test:web`，门禁七步与删除项无关。
- 三端分叉缩为两端：现在是桌面端（TS）↔ 安卓端（Java + WebView JS），仍共享 model-data.json。

## 五、已知项与下一步（如实，不粉饰）

未解决、别当已经好了：

- 更新链未签名：`CODE_SIGNING_POLICY.md` 写明 SignPath Foundation 申请仍在进行，发布构建目前是 unsigned，只靠 zip 的 SHA-256 保传输完整性，exe 没有 Authenticode 签名。
- 真实鼠标划词只有合成验证：selftest 用的是合成选区，hook 状态是 `stopped`；真机上在 Word / 浏览器里选中文字能否弹出小框，仍未被真实鼠标事件验证过。
- 全盘模式 token 成本无护栏：实测 `projectMode='all'` 约 373k tok/请求、全盘诊断约 422k tok，是持久设置不是一次性开关，没有预算护栏，用户一开账单可能失控。内容「不截断」的红线满足了，但成本没收口。
- `index.ts` 14 个函数 0 覆盖：其中 12 个是 `(path) => new XxxStore(path)` 这类表达式体，V8 内联后判定不了；入口模块一 import 就抢单实例锁，结构上不可单测，要覆盖得动启动流程，风险高于收益。
- actions v4 弃用警告：`actions/checkout@v4`、`actions/setup-node@v4` 目标 Node 20 已被 GitHub 强制跑在 Node 24 上，需升到 v5（本次不影响，但以后要处理）。

下一步建议（按投入产出排序）：

- 下次发版带上这次删除：打 tag（建议 0.1.49）触发 release.yml，让 Web 端删除真正进安装包；顺手把 actions 升到 v5 消掉警告。
- 真实划词静默验证清单：整理一份真机（Word / 浏览器）手动验证步骤，不干扰用户桌面的前提下把最后一块未验证路径补上。
- 成本分片：给全盘做一个「内容一份不少、分几次发」的分片方案，这是唯一同时满足不截断红线和成本控制的路。

## 六、附：本会话 push 用的代理 workaround（给接手的 Agent 照抄）

- 现象：会话环境变量 `HTTPS_PROXY=http://127.0.0.1:9931` 指向的代理对 GitHub 返回空回复（git push 报 Empty reply from server）；git 自身没配 proxy（`CODEBUDDY_DISABLE_PROXY_CONFIG_FILE=1`），实际走了这个坏代理。curl 走 9931 返回 000，直连 `--noproxy` 返回 200，但 git 直连超时（疑似 IPv6 优先），走本机 7897 代理正常。
- 解决（单次命令临时去掉代理变量 + 显式指定 7897，不改任何系统/用户级代理配置）：

```
env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy \
  git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push origin main
```

- 以后这个会话里 push / pull GitHub 都要带这两个 `-c` 参数，否则仍会走坏代理；可用 `git ls-remote origin` 核验远端 main 指针与本地一致。
