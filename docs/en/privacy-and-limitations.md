# Privacy, signing status, and limitations

## Privacy

- **Local mode**: no network requests; selected text stays on the machine.
- **Cloud mode**: the selected text and context are sent to the provider you choose.
- API keys are encrypted with Electron `safeStorage` when available.
- History and usage are stored locally under `%APPDATA%\zhujie`.
- The app does not run a remote server.

## Code signing and privacy

- **Code signing:** Windows releases are applying to the [SignPath Foundation](https://signpath.org/) open-source signing program. The certificate is issued to SignPath Foundation, not to the maintainer; builds remain unsigned until the application is approved. See [CODE_SIGNING_POLICY.md](../../CODE_SIGNING_POLICY.md).
- **Privacy:** the project has no developer account, telemetry, analytics, or cloud sync. Local mode does not send text off the device; cloud mode sends selected text, context, and questions only to the model provider you choose. Programming mode may send relevant source, configuration, dependency manifests, and compiler output when project evidence or full diagnosis is needed; full diagnosis asks for confirmation first and attempts to redact passwords, tokens, and private keys. Error logs are written only to `logs/main.log` in the local user data folder and are never uploaded. See [PRIVACY.md](../../PRIVACY.md).

## Status and limitations

- Windows 10/11 x64 only.
- The UI can be switched between Chinese and English under Settings → Models → Language.
- The build is unsigned while the SignPath Foundation application is pending, so SmartScreen may warn on first launch.
- Context capture relies on Windows UI Automation. Some apps (Chromium PDF viewers, elevated windows, remote desktop, exclusive-fullscreen games) may not expose text; the app then sends only the selection.
- Early-stage project. Issues and feedback are welcome.
