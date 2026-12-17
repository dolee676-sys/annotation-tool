# APK 发布仓库策略

> 维护者须知：本文档说明 `android-release/` 目录的来历、当前策略，以及未来若要给仓库瘦身可选的技术路径。结论先行：**今后新 APK 不再提交进仓库，只发 GitHub Releases**。

## 现状

- `android-release/` 目录下当前有 **36 个历史 APK**（`zhujie-tablet-0.1.9.apk` 到 `zhujie-tablet-0.1.46.apk`，含两个 0.1.22 变体），外加 `latest.json` 和两个符号链接性质的通用名 APK（`zhujie-tablet.apk`、`zhujie-tablet-latest.apk`）。
- 这些 APK **已经全部进入 git 历史**。即使现在把工作区里的 APK 文件删掉，历史提交里仍然保留着每一个版本的全量二进制，仓库克隆体积不会因此变小。
- `latest.json` 指向 `raw.githubusercontent.com` 上 `main` 分支的 APK 直链，是 Android 端应用内检查更新（OTA 提示）的数据源。
- 仓库里保留 APK 的历史原因：项目早期没有 GitHub Releases 发布流程，`raw.githubusercontent.com` 直链是最简单的分发方式，于是每次发版都把新 APK 提交进来。

> **过渡期说明**：在首个 Release 迁移完成前，README 与 `docs/android-tablet.md` 的下载入口仍指向 `main` 分支上的 `zhujie-tablet-latest.apk`。因此该文件必须与 `latest.json` 指向的 APK **逐字节一致**（由 `bash tools/check-version.sh` 校验 sha256 与 size）。源码里的 `android-tablet/build.sh` 版本号允许高于已发布版本，那代表尚未发布的开发版，不代表用户能下载到。

## 策略（自即日起）

1. **新 APK 只上 GitHub Releases**：每次发版把 APK 作为 Release 附件上传，仓库里不再提交新的 APK 文件。
2. **`latest.json` 由发布流程更新**：`url` 字段改为指向对应 GitHub Release 的附件地址（形如 `https://github.com/<owner>/<repo>/releases/download/<tag>/<file>.apk`），`sha256`、`size`、`notes` 随发版脚本一并生成。`latest.json` 本身继续留在仓库，它是唯一的版本元数据入口。
3. **存量 36 个 APK 保持不动**：不从工作区删除、不做 `git rm`（删除工作区文件只会让 clone 更慢、且对 raw 直链造成断链风险）。它们继续作为 0.1.10~0.1.46 的历史版本可下载存档存在。
4. **回滚需要旧版本时**：优先从对应的历史 tag / Release 找；历史 tag 缺失的版本，从仓库里的历史 APK 取。

## 为什么现在不改写 git 历史

有人会想：把历史里的 APK 全部 `git filter-repo` 掉，clone 体积立刻减下来，多好。**不建议现在做，原因如下：**

1. **改写历史 = 强制推送**。所有协作者、所有 fork、所有已有 clone 的本地历史都会与远端分叉，需要每个人重新 clone 或做复杂的变基，任何一个人漏掉就会把带 APK 的旧历史 push 回来，前功尽弃。
2. **破坏旧链接**。`latest.json` 历史版本曾指向 `raw.githubusercontent.com/.../main/android-release/xxx.apk` 直链；改写历史后这些 raw 地址全部失效，已安装的旧版 Android 应用走 raw 直链检查更新会直接 404。
3. **风险收益不成比例**。36 个 APK 总量约 10MB 级别，对日常 push/pull 速度的实际影响很小；而强推操作的失误成本（丢提交、丢签名历史、打乱 CI 缓存）很高。
4. **shallow clone 已足够缓解**。CI 和新协作者如果只关心最新代码，`git clone --depth 1` 或 `--filter=blob:none` 就能跳过 APK blob，不需要动历史。

## 未来若要瘦身历史（可选路径，需用户明确授权）

如果未来仓库膨胀到确实无法接受（例如 APK 增长到数百 MB），可以走以下路径。**这是危险操作，执行前必须获得仓库所有者的明确授权，并在团队公告后选择停机窗口进行：**

1. 备份远端仓库（GitHub 上 fork 一份或导出完整 bundle）。
2. 用 `git filter-repo --path android-release --invert-paths` 从全部历史中剔除该目录；或用 `--path-glob '*.apk'` 只剔除 APK。
3. 保留一个从历史 APK 迁移到 Releases 的映射文档（版本号 → Release URL），放 `docs/` 下。
4. 强制推送（`git push --force`），随后通知所有协作者删除本地 clone 重新 clone。
5. 在 GitHub 上联系支持请求触发仓库 GC（GitHub 不自动立即回收被过滤的 blob）。

⚠️ 再次强调：上述操作会让所有基于旧历史的 PR、issue 引用的 commit SHA、本地分支全部失效或悬空，且 raw 直链断链。没有仓库所有者的书面/明确口头授权，任何人都不要执行。

## 发布流程对照（今后的新版本）

- 桌面端（Electron）：沿用现有构建流程，产物发 GitHub Releases。
- Android 端：`android-tablet/` 构建产出 APK → 上传 Release 附件 → 更新 `android-release/latest.json`（只更新这一个 JSON 文件进仓库）→ 提交、推送、打 tag。
- `android-release/` 目录今后只承载 `latest.json`，不再新增任何二进制。
