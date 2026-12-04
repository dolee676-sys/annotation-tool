# Windows 安装、升级与卸载（10/11）

> 适用于 Windows 10/11 64 位。绿色免安装版，解压即用。
>
> 下载最新版：[Releases](https://github.com/dolee676-sys/annotation-tool/releases/latest)。

## 安装步骤

1. 打开 [Releases](https://github.com/dolee676-sys/annotation-tool/releases)，下载 `zhujie-win-x64.zip`。
2. 解压到 `D:\Apps\zhujie`（或任意目录）。
3. 进入解压后的 `win-unpacked` 文件夹，双击 `注解.exe`。
4. 如果 Windows 提示“已保护你的电脑”，点「更多信息」→「仍要运行」。当前版本未做代码签名，这是正常提示。
5. 首次启动会自动打开设置窗口；点右上角 × 直接退出程序（─ 为最小化）。划词注解在程序运行期间生效。
6. 想放桌面：右键 `注解.exe` → 发送到 → 桌面快捷方式。

## 注意事项

- 解压后请保留整个文件夹，不要只复制 `注解.exe`，同目录的 `resources` 等文件是程序运行必需的。
- 程序放哪个盘都行；配置、历史、用量默认在 `%APPDATA%\zhujie`，详见 [数据位置、备份与卸载](data-backup.md)。

## 升级

退出应用，替换程序文件夹即可，数据会保留。

应用内检查更新、下载校验和安装失败回滚的机制见 [更新与回滚](update-and-rollback.md)。

## 卸载

1. 退出应用。
2. 删除程序文件夹和桌面快捷方式。
3. 再删除 `%APPDATA%\zhujie`，删除后配置、历史、用量和收藏都会消失；如需保留请先备份。

## 安装提示与 SmartScreen

当前版本没有代码签名，首次运行出现「已保护你的电脑」属于正常提示。点「更多信息」→「仍要运行」即可。请只从本仓库 Releases 下载，不要用来路不明的压缩包。

签名的申请进度见 [CODE_SIGNING_POLICY.md](../CODE_SIGNING_POLICY.md)。
