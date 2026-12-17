# 安卓平板版（自用）

> 面向 Android 平板的配套版本，在 OPPO Pad 4 Pro / Android 15 上自用验证；不上架应用商店，界面为中文。与桌面版共用同一套回答逻辑、提示词和价目倍率。
>
> 下载（始终为最新构建）：[zhujie-tablet-latest.apk](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk)，下载后直接安装。
>
> 各版本安装包与更新清单都在 [android-release 目录](https://github.com/dolee676-sys/annotation-tool/tree/main/android-release)；当前版本号见 `latest.json`。
>
> 版本口径：`android-tablet/build.sh` 的 `VERSION_NAME/VERSION_CODE` 是唯一版本源，可能高于已发布版本（未发布的开发版）；**已发布版本以 `latest.json` 为准**，`zhujie-tablet-latest.apk` 必须与它指向的 APK 逐字节一致（`bash tools/check-version.sh` 会校验 sha256 与 size）。

## 安装与开启

1. 下载 APK 并安装；系统提示「允许安装未知应用」时允许本次安装。
2. 打开「注解」，在设置里填云端 API Key（通义千问 / DeepSeek 等），选模型并测试。平板版不含本机 Ollama。
3. 到系统「设置 → 无障碍 → 注解 · 划词」开启服务；每次覆盖安装后建议关一次再开一次。
4. 在会暴露选区的应用里选中文字，旁边出现「注 / 问」，点按即可注解或提问。

## OneNote 等不暴露选区的应用

- 点屏幕边缘的「划」：定格当前页面，在原文上拖选文字，松手后只识别选区并弹出「注 / 问」。
- 或选中后点「复制」，再长按「划」→「读剪贴板」。
- 截图识别走通义千问视觉模型，需要你的 Key 有相应额度；失败时会提示原因，不会静默卡住。

## 与桌面版一致的部分

- 注 / 问分开，词 / 问题 / 段落分流，多轮追问；提示词与桌面版同步。
- 小框可拖动、可钉住、可收藏；模型倍率、历史、收藏、用量都只保存在本机。
- 应用内检查更新：校验 SHA-256 与版本号，不会安装比当前更旧的包。

## 限制

- 仅自用、未上架；APK 未做商店签名，安装时系统会有提示。
- 截屏取词需要 Android 11+；最低安装版本 Android 8。
- OneNote / 部分文档应用不向无障碍接口暴露选区，自动小框不出现时用「划」或复制取词。
- 云端识别 / 回答会把选中文字发送给你配置的服务商，不要用于敏感内容。
