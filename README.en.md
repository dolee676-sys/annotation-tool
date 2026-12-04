# Annotation · AI reading assistant

[简体中文](README.md) | English

[![CI](https://github.com/dolee676-sys/annotation-tool/actions/workflows/ci.yml/badge.svg)](https://github.com/dolee676-sys/annotation-tool/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%2F11-0078D4?logo=windows&logoColor=white)](#download-and-install-windows-1011)
[![Android](https://img.shields.io/badge/Android-11%2B-3DDC84?logo=android&logoColor=white)](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk)

**Select text in any app. AI explains it with the surrounding context. If the selection is a question, it answers first, then explains.**

Works in OneNote, Word, PDF readers, browsers, and editors. Use a local model or your own cloud API key. Costs stay visible. A companion Android tablet build is also available (personal use).

[**Download for Windows**](https://github.com/dolee676-sys/annotation-tool/releases/latest) · [**Android tablet download**](https://raw.githubusercontent.com/dolee676-sys/annotation-tool/main/android-release/zhujie-tablet-latest.apk) · [15-second demo](#demo) · [Three steps](#download-and-install-windows-1011) · [First run](docs/en/first-run-setup.md) · [All documentation](#documentation)

> Made by piona · MIT License · [GitHub repository](https://github.com/dolee676-sys/annotation-tool)

## Demo

![Select text → annotate → ask](docs/demo.en.gif)

Real UI demo: select text → Explain / Ask → context-aware answer → follow-up. The model shown in the screenshots is a self-test placeholder. The GIF uses a Chinese panel sample; the full app UI can be switched to English under Settings → Models → Language.

## Screenshots

| Settings and language | Prompt and answer order |
| --- | --- |
| ![Models settings](docs/en/models.png) | ![Prompt settings](docs/en/prompt.png) |
| ![App scope](docs/en/apps.png) | ![About](docs/en/about.png) |

## What it solves

Annotation focuses on the part of reading that takes the most effort: it sends more than the selected characters, reads the paragraph around them, routes the request as a word / question / paragraph, and keeps cost and history locally.

> If this saves you time, a star helps others find it. For bugs or ideas, open an [issue](https://github.com/dolee676-sys/annotation-tool/issues).

## Download and install (Windows 10/11)

Portable zip; no installer required. Download the latest release: **[Releases](https://github.com/dolee676-sys/annotation-tool/releases/latest)**.

### Three steps

1. Download `zhujie-win-x64.zip` and extract the whole folder to any drive, for example `D:\Apps\zhujie`.
2. Open the extracted `win-unpacked` folder and run `注解.exe` (the executable name is Chinese). If SmartScreen warns, click **More info → Run anyway**.
3. Set up a model as described in [First run](docs/en/first-run-setup.md), then select text in any app to explain or ask.

> Keep the whole folder. `注解.exe` needs the adjacent `resources` folder. Config, history, and usage live in `%APPDATA%\zhujie`.

Full steps, upgrade, and uninstall: [Windows install, upgrade, and uninstall](docs/en/install-windows.md). Android tablet build: [Android tablet build](docs/en/android-tablet.md).

## Core features

- Cross-app selection chip with **Annotate** and **Ask** actions; context-aware answers, including OneNote document-text fallback.
- Separate word / question / paragraph answer standards; multi-turn follow-ups with the last 4 turns kept in context.
- Local and cloud providers; per-model cost multipliers; bring your own key. History grouped by conversation, favorites, and token/cost statistics.
- Optional programming mode that binds the current project and a finished reference project, reads real source and compiler output, and compares missing or different implementations. See [Programming mode](docs/en/programming-mode.md).

## First run

The app starts in **Local only** mode. If you do not have Ollama / LM Studio installed, switch to **Cloud AI**, otherwise no model will be available. Full setup steps (cloud provider, local model, provider guides): [First run](docs/en/first-run-setup.md).

## Documentation

- [Windows install, upgrade, and uninstall](docs/en/install-windows.md)
- [Android tablet build (personal use)](docs/en/android-tablet.md)
- [First run: set up a model](docs/en/first-run-setup.md)
- [Programming mode (desktop)](docs/en/programming-mode.md)
- [Privacy, signing status, and limitations](docs/en/privacy-and-limitations.md)
- [Build from source](docs/en/development.md)
- [Credits and licenses](docs/en/credits.md)

## Code signing and privacy

- **Code signing:** Windows releases are applying to the [SignPath Foundation](https://signpath.org/) open-source signing program, so builds remain unsigned until the application is approved. See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).
- **Privacy:** the project has no developer account, telemetry, analytics, or cloud sync. Local mode does not send text off the device; cloud mode sends selected text, context, and questions only to the model provider you choose. See [PRIVACY.md](PRIVACY.md) and [Privacy, signing status, and limitations](docs/en/privacy-and-limitations.md).

## Build from source

Requirements: Node.js 24 and Windows.

```bash
npm install
npm run dev
```

Common commands, project structure, security boundaries, and verification records: [Build from source](docs/en/development.md).

## Status and limitations

- Windows 10/11 x64 only.
- The build is unsigned while the SignPath Foundation application is pending, so SmartScreen may warn on first launch.
- Context capture relies on Windows UI Automation. Some apps may not expose text; the app then sends only the selection.

Full list: [Privacy, signing status, and limitations](docs/en/privacy-and-limitations.md).

## Credits and licenses

This project is MIT. Direct runtime dependencies include [selection-hook](https://github.com/0xfullex/selection-hook) (MIT), Electron (MIT), React / React DOM (MIT), [marked](https://github.com/markedjs/marked) (MIT), and [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0 OR MPL-2.0). See [Credits and licenses](docs/en/credits.md) for the full reference table.

## License

MIT. See [LICENSE](LICENSE).
