# Android tablet build (personal use)

> A companion build for Android tablets, used on an OPPO Pad 4 Pro / Android 15. It is not published to app stores and the UI is Chinese. It shares the desktop answer logic, prompts, and price multipliers.
>
> Download (always the latest build): [zhujie-tablet-latest.apk](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk) — install it directly.
>
> Versioned packages and the update manifest live in the [android-release folder](https://github.com/dolee676-sys/annotation-tool/tree/main/android-release); see `latest.json` for the current version.

## Install and enable

- Install the APK (allow unknown sources for this install), add your cloud API key in Settings, pick a model and test. There is no local Ollama on the tablet.
- Enable the "注解 · 划词" accessibility service in system settings; re-toggle it after each overwrite install.
- Where an app exposes selection, a 注 / 问 (Explain / Ask) chip appears next to the text.

## Apps that do not expose selection

- In OneNote and similar apps that do not expose selection, tap the edge "划" bubble to freeze the page and drag over the text.
- Or copy the text and use "读剪贴板" (read clipboard).
- Screenshot OCR uses a Qwen vision model with your own key.

## Same as the desktop build

- Screenshot OCR answers, follow-ups, history, favorites, usage, multipliers, and the draggable / pinnable / favoritable panel behave like the desktop version.
- Updates are checked in-app and verified with SHA-256 and version code; a package older than the installed one is rejected instead of being handed to the installer.

## Limits

Personal, unsigned build (the system will warn on install); screenshot capture needs Android 11+ (minimum install Android 8); cloud OCR / answers send the selected text to the provider you configure, so avoid sensitive content.
