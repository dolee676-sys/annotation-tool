# First run: set up a model

The app starts in **Local only** mode. If you do not have Ollama / LM Studio installed, switch to **Cloud AI**, otherwise no model will be available.

## Option A: Cloud provider

1. Open **Settings → Models**.
2. Choose **Cloud AI**.
3. Pick a provider: DeepSeek, Qwen / Alibaba Cloud Bailian, Kimi, GLM, OpenAI, or any OpenAI-compatible endpoint.
4. Paste your API key, choose a model, then click **Save and test**.
5. Each provider card includes a setup guide (in Chinese) for creating a key and topping up.

> For Alibaba Cloud Bailian, the app filters out models that cannot handle text chat and marks third-party models hosted by Bailian as **"· 百炼版"** (Bailian edition), because they are billed through your Bailian account.

## Option B: Local model

1. Install Ollama or LM Studio.
2. In the app, choose **Local model → Ollama / LM Studio**.
3. Click **Detect local models and enable**.

> Local mode only connects to `127.0.0.1`; selected text never leaves the machine.

## Provider guides

Provider tutorials are currently written in Chinese. For the full step-by-step walkthroughs, see the [Chinese README](../../README.md) and [第一次使用：配置 AI](../first-run-setup.md).
