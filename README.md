# 注解 · 划词 AI 助手

[English](README.en.md) | 简体中文

[![CI](https://github.com/dolee676-sys/annotation-tool/actions/workflows/ci.yml/badge.svg)](https://github.com/dolee676-sys/annotation-tool/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%2F11-0078D4?logo=windows&logoColor=white)](#下载安装windows-1011)
[![Android](https://img.shields.io/badge/Android-11%2B-3DDC84?logo=android&logoColor=white)](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk)

**在任意应用里选中文字，AI 结合上下文解释；选中问题先给答案，再解释。**

OneNote、Word、PDF、浏览器、编辑器都能用。支持本机模型和云端模型，费用透明。另有 Android 平板配套版（自用）。

[**下载 Windows 版**](https://github.com/dolee676-sys/annotation-tool/releases/latest) · [**安卓版下载**](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk) · [15 秒演示](#演示) · [3 步上手](#下载安装windows-1011) · [第一次配置](docs/first-run-setup.md) · [全部文档](#更多文档)

> 制作：piona · MIT License · [GitHub 仓库](https://github.com/dolee676-sys/annotation-tool)

## 演示

![选中文字 → 注解 → 追问](docs/demo.zh.gif)

真实界面演示：选中文字 → 注 → 结合上下文回答 → 追问。截图里的模型是自测占位模型。

## 它解决什么问题

注解关注阅读里最费劲的一步：不只把选中的几个字发给 AI，还会读取它所在段落，按「词 / 问题 / 段落」分别回答，并把每次费用和历史留下来。

> 如果这个项目对你有帮助，欢迎点一个 Star；遇到问题请开 [Issue](https://github.com/dolee676-sys/annotation-tool/issues)。

## 下载安装（Windows 10/11）

绿色免安装版，解压即用。下载页：[Releases](https://github.com/dolee676-sys/annotation-tool/releases/latest)。

### 3 步上手

1. 打开 [Releases](https://github.com/dolee676-sys/annotation-tool/releases)，下载 `zhujie-win-x64.zip`，解压到 `D:\Apps\zhujie`（或任意目录）。
2. 进入解压后的 `win-unpacked` 文件夹，双击 `注解.exe`；如果提示“已保护你的电脑”，点「更多信息」→「仍要运行」。
3. 按 [第一次使用：配置 AI](docs/first-run-setup.md) 配好一个模型，然后在任意应用里选中文字即可注解或提问。

> 解压后请保留整个文件夹，不要只复制 `注解.exe`。配置、历史、用量默认在 `%APPDATA%\zhujie`。

详细步骤、升级和卸载：[Windows 安装、升级与卸载](docs/install-windows.md)。安卓平板版见 [安卓平板版（自用）](docs/android-tablet.md)。

## 核心能力

- **真的读上下文**：在 OneNote、Word、PDF 里选中词，读取它所在段落；不是只看选中的几个字。细节见 [使用详解](docs/usage.md)。
- **注 / 问分开**：注解按「词义 → 当前语境 → 作用」；问题先给答案再解释；都支持多轮追问。
- **本机 / 云端都行**：Ollama、LM Studio 免费不联网；云端用你自己的 Key，倍率、费用、历史可见。
- **编程模式**：绑定当前项目和参考项目，按需读取代码，用真实编译输出和文件行号排错。见 [编程模式](docs/programming-mode.md)。

## 第一次使用：配置 AI

应用默认是「仅本机」模式。**如果你没有安装 Ollama / LM Studio，请选「云端 AI」**，否则会提示没有可用模型。完整步骤（含免费试用 GLM-4-Flash、本机模型、其他云端服务商）：[第一次使用：配置 AI](docs/first-run-setup.md)。

模型列表的过滤规则见 [百炼模型过滤与排序](docs/bailian-filter.md)，倍率口径见 [模型消耗倍率与费用估算](docs/model-pricing.md)。

## 更多文档

- [Windows 安装、升级与卸载](docs/install-windows.md)
- [安卓平板版（自用）](docs/android-tablet.md)
- [第一次使用：配置 AI](docs/first-run-setup.md)
- [使用详解](docs/usage.md)（划词注解 / 提问、面板操作、上下文、历史与用量）
- [编程模式](docs/programming-mode.md)
- [进阶设置](docs/advanced-settings.md)
- [更新与回滚](docs/update-and-rollback.md)
- [数据位置、备份与卸载](docs/data-backup.md)
- [常见问题](docs/faq.md)
- [已知限制](docs/known-limitations.md)
- [从源码运行（开发者）](docs/development.md)
- [参考项目与许可证](docs/credits.md)

## 代码签名与隐私

- **代码签名**：Windows 发布包正在申请 [SignPath Foundation](https://signpath.org/) 免费开源签名，申请通过前发布包仍未签名。详见 [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)。
- **隐私**：本应用没有开发者账号、遥测、分析或云同步；本地模式不联网，云端模式只把选中文字、上下文和问题发送给你自己选择的模型服务商。详见 [PRIVACY.md](PRIVACY.md)，数据文件与备份见 [数据位置、备份与卸载](docs/data-backup.md)。

## 从源码运行（开发者）

普通用户不需要看这一节，下载绿色版即可使用。要求 Node.js ≥ 20、Windows 10/11；安装、常用命令、项目结构、安全边界和验证记录见 [从源码运行（开发者）](docs/development.md)。

```bash
npm install
npm run dev
```

## 已知限制

部分应用不向系统无障碍接口暴露选中文本、全屏独占场景下置顶小框可能不可见、发布包未做 Authenticode 签名等。完整列表见 [已知限制](docs/known-limitations.md)。

## 参考项目与许可证

本项目以 MIT 发布。直接依赖的开源代码主要是 MIT 的 `selection-hook`，以及 Electron、React、marked、DOMPurify 等常用库。完整清单、各自许可证和调研说明见 [参考项目与许可证](docs/credits.md)。

## License

MIT. See [LICENSE](LICENSE).
