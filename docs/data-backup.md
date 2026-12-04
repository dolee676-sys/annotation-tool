# 数据位置、备份与卸载

应用没有开发者账号、遥测、分析或云同步，所有数据都保存在本机 `%APPDATA%\zhujie`。

## 数据目录

- 配置、历史、用量：`%APPDATA%\zhujie`。
- 程序本体可以放在任意盘符，与数据目录分开；升级替换程序文件夹不会影响数据。

## 备份

- 复制 `%APPDATA%\zhujie` 整个文件夹即可。
- 历史对话和摘要是明文文件，没有额外加密。如果电脑多人共用，请自行保护用户目录。
- 备份前建议退出应用，避免写入中的文件被复制到一半。

## 卸载

1. 退出应用。
2. 删除程序文件夹和桌面快捷方式。
3. 再删除 `%APPDATA%\zhujie`。

只删程序文件夹、保留 `%APPDATA%\zhujie` 相当于保留全部配置和历史，重新安装后可以直接继续用。

## 数据文件明细

- 配置：`%APPDATA%\zhujie\settings.json`
- 用量：`%APPDATA%\zhujie\usage.jsonl`（最多保留 20000 条，超出后按批整理）
- 历史对话：`%APPDATA%\zhujie\history.jsonl`（最多 1000 条）
- 历史综合摘要：`%APPDATA%\zhujie\history-summaries.json`（最多 50 份）
- 收藏：`%APPDATA%\zhujie\favorites.json`（最多 500 条）
- 错误日志：`%APPDATA%\zhujie\logs\main.log`，只写入本机，不会上传
- API Key：Electron `safeStorage` 加密后写入配置；渲染进程只能看到“是否已保存”，拿不到明文

## 隐私提醒

- 本地模式不联网，选中的文字不会离开电脑。
- 云端模式只把选中文字、上下文和问题发送给你自己选择的模型服务商。
- 历史对话和摘要是明文 JSONL / JSON，只保存在本机。

完整说明见 [PRIVACY.md](../PRIVACY.md)。
