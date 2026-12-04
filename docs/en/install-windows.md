# Windows install, upgrade, and uninstall (10/11)

> Windows 10/11 x64. The release is a portable zip; no installer required.
>
> Download the latest release: **[Releases](https://github.com/dolee676-sys/annotation-tool/releases/latest)**.

## Install steps

1. Download `zhujie-win-x64.zip`.
2. Extract the whole folder to any drive, for example `D:\Apps\zhujie`.
3. Open the extracted `win-unpacked` folder and run `注解.exe` (the executable name is Chinese).
4. If Windows SmartScreen says "Windows protected your PC", click **More info → Run anyway**. The build is currently unsigned; this warning is expected.
5. The settings window opens on first launch. Click × to quit the app (─ minimizes). Selection annotation works while the app is running.
6. Optional: right-click `注解.exe` → Send to → Desktop (create shortcut).

## Notes

- Keep the whole folder. `注解.exe` needs the adjacent `resources` folder.
- Config, history, and usage live in `%APPDATA%\zhujie`; the program can live on any drive. See [数据位置、备份与卸载](../data-backup.md) (in Chinese).

## Upgrade

Quit the app, replace the program folder; data is preserved. In-app update checks, SHA-256 verification, and rollback on failed install are described in [更新与回滚](../update-and-rollback.md) (in Chinese).

## Uninstall

1. Quit the app.
2. Delete the program folder and the desktop shortcut.
3. Delete `%APPDATA%\zhujie` as well; this removes config, history, usage, and favorites, so back it up first if you want to keep them.

## SmartScreen

The build is currently unsigned, so "Windows protected your PC" is expected on first launch. Click **More info → Run anyway**. Only download from this repository's Releases.

Signing status: [CODE_SIGNING_POLICY.md](../../CODE_SIGNING_POLICY.md).
