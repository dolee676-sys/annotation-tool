/**
 * en-US · Settings — 设置 / 语言 / 模型服务 / 服务商 / 提示词与上下文
 *
 * 键为中文原文，值为英文译文。键名与文案逐字保持拆分前的原文。
 * 共 171 个键。
 */
export const settings: Record<string, string> = {
  '语言': 'Language',
  '界面语言': 'Interface language',
  '跟随系统': 'Follow system',
  '中文': 'Chinese',
  '回答语言': 'Answer language',
  '跟随界面': 'Follow interface',
  '语言说明':
    'English UI covers all pages. Use the selectors above to switch interface and answer language.',
  '切换语言后，界面会立即更新。': 'The interface updates immediately after switching.',
  '用哪家 AI': 'Which AI?',
  '先选本机还是云端，再选服务商、选模型、填 API Key。接口地址不用管。':
    'Choose local or cloud, then a provider, a model, and paste your API key. You do not need to manage the endpoint URL.',
  '当前使用': 'Current',
  '还没有选择模型': 'No model selected',
  '云端': 'Cloud',
  '已切到云端模式，但当前仍用本机模型；选一家云端服务并保存后生效。':
    'Cloud mode is on, but the current model is local. Choose a cloud provider and save.',
  '已切到本机模式，云端模型会被拦截；请选择一个本机模型。':
    'Local-only mode is on. Cloud models are blocked; choose a local model.',
  '本机模型': 'Local model',
  'Ollama / LM Studio · 文字不离开电脑': 'Ollama / LM Studio · text stays on your computer',
  '云端 AI': 'Cloud AI',
  'DeepSeek / 通义 / Kimi 等 · 需要 API Key': 'DeepSeek / Qwen / Kimi and more · API key required',
  '选择服务商': 'Choose a provider',
  '已配置': 'Configured',
  '未配置': 'Not configured',
  '免费': 'Free',
  '标有「免费」的服务商或模型由服务商提供免费额度，具体额度和有效期以服务商页面为准。':
    'Providers or models marked Free offer a free tier from the provider. Limits and expiry are set by the provider.',
  '设置': 'Settings',
  '不用填 Key': 'No API key needed',
  '需要 API Key': 'API key required',
  '已保存，留空表示不修改': 'Saved. Leave blank to keep it.',
  '粘贴 API Key': 'Paste your API key',
  '没有 Key？去 {name} 获取': 'No key? Get one from {name}',
  '模型': 'Model',
  '（当前）': '(current)',
  '请选择模型': 'Choose a model',
  '还没检测到本机模型。点下面的按钮，会读取你已经下载的模型。':
    'No local models detected. Click the button below to read the models you have downloaded.',
  '这个服务商没有预置模型，请手动填写模型名。': 'This provider has no preset models. Enter a model ID manually.',
  '模型旁的倍率以 deepseek-flash 为 1.00×，精确到 0.01×；按每百万 tokens 输入+输出价格估算，数字越小越省，仅用于横向比较，实际费用以用量页为准。':
    'Multipliers use deepseek-flash as 1.00×, rounded to 0.01×. They are estimated from input + output prices per million tokens; lower is cheaper. Use them for comparison only; actual charges come from your provider.',
  '百炼返回的图片、语音、向量等不能用于文字对话的模型已自动过滤，列表只保留文字对话模型。':
    'Bailian models that cannot handle text chat (image, audio, vector, and similar models) are filtered out automatically; only text chat models are listed.',
  '免费或轻量模型响应快，适合简单注解；复杂提问和连续追问建议选能力更强的模型。':
    'Free or light models are faster and good for simple annotations. Use a stronger model for complex questions and follow-ups.',
  '列表里没有我要的模型？手动填写': 'Model not listed? Enter it manually',
  '直接输入模型名，例如 deepseek-flash': 'Enter a model ID, e.g. deepseek-flash',
  '处理中…': 'Working…',
  '保存并使用': 'Save and use',
  '检测本机模型并启用': 'Detect local models and enable',
  '保存并测试': 'Save and test',
  '重新检测模型': 'Detect again',
  '只访问本机端口，文字不离开电脑。': 'Only connects to localhost; text stays on your computer.',
  '选中的文字会发送给 {name}，请勿用于敏感内容。':
    'Selected text is sent to {name}. Do not use it for sensitive content.',
  '怎么配置 {name}': 'How to set up {name}',
  '、怎么购买 tokens': ' and buy tokens',
  '获取 API Key': 'Get an API key',
  '充值 / 购买 tokens': 'Top up / buy tokens',
  '高级：手动填写接口地址（一般不用）': 'Advanced: enter the endpoint manually (usually not needed)',
  '只有在使用公司内网、自建代理，或上面的服务商里没有你要的接口时，才需要改这里。':
    'Only change this for a company network, a self-hosted proxy, or an endpoint not listed above.',
  '怎么配置自定义接口、怎么购买 tokens': 'How to set up a custom endpoint and buy tokens',
  '向服务商获取三样东西：Base URL、API Key、模型名。':
    'Get three things from the provider: Base URL, API key, and model ID.',
  'Base URL 一般以 /v1 结尾；不确定时看服务商文档。':
    'The Base URL usually ends with /v1; check the provider docs if unsure.',
  '在服务商控制台充值或购买 tokens 后，把 Key 和模型名填到上面的表单。':
    'Top up or buy tokens in the provider console, then fill in the key and model ID above.',
  '保存后点「测试」，能拉到模型列表就说明配置成功。': 'After saving, click Test. If the model list loads, the setup works.',
  '如果是中转或聚合服务，确认它兼容 OpenAI 协议；不要购买来源不明的低价 Key。':
    'For a relay or aggregator, make sure it is OpenAI-compatible. Do not buy suspiciously cheap keys.',
  '编辑服务': 'Edit provider',
  '添加服务': 'Add provider',
  '取消': 'Cancel',
  '执行': 'Run',
  '执行项目编译脚本': 'Run project build script',
  '执行项目编译': 'Run project build',
  '将使用系统的 Maven/Gradle 编译该项目': 'The system Maven/Gradle will build this project.',
  '该项目包含自己的 Maven/Gradle 启动脚本': 'This project contains its own Maven/Gradle launcher script',
  '将执行：{command}\n项目目录：{cwd}\n\n只有在你信任这个项目时继续。':
    'Command: {command}\nProject folder: {cwd}\n\nContinue only if you trust this project.',
  '全盘诊断会发送项目资料': 'Full diagnosis sends project data',
  '本次会把项目源码和配置发送到 {name}': 'This run will send project source and configuration to {name}',
  '服务地址：{url}\n将发送源码、配置文件、依赖描述和编译输出；密码、令牌和私钥会尝试打码。\n\n只有在你信任该服务商时继续。':
    'Service URL: {url}\nSource, configuration, dependency manifests, and build output will be sent. Passwords, tokens, and private keys are redacted when detected.\n\nContinue only if you trust this provider.',
  '继续': 'Continue',
  '已取消全盘诊断': 'Full diagnosis cancelled',
  '名称': 'Name',
  '例如 公司内网模型': 'e.g. Company internal model',
  '协议': 'Protocol',
  'OpenAI 兼容': 'OpenAI-compatible',
  'Ollama 原生': 'Ollama native',
  'API Key（可选，保存在本机密钥存储）': 'API key (optional, stored in the local key store)',
  '留空表示不修改已保存的密钥': 'Leave blank to keep the saved key',
  '输入价格（元 / 百万 tokens）': 'Input price (CNY / million tokens)',
  '输出价格（元 / 百万 tokens）': 'Output price (CNY / million tokens)',
  '费用按这里的价格估算；内置服务商已带默认价目，本机模型为 0。':
    'Cost is estimated from these prices. Built-in providers have default prices; local models cost 0.',
  '保存中…': 'Saving…',
  '保存': 'Save',
  '已清除密钥': 'Key cleared',
  '清除密钥': 'Clear key',
  '已删除': 'Deleted',
  '添加自定义服务': 'Add a custom provider',
  '测试 / 拉取模型': 'Test / fetch models',
  '编辑': 'Edit',
  '删除': 'Delete',
  '默认': 'Default',
  '外部': 'External',
  '尚未获取模型列表': 'No model list yet',
  '设为默认模型': 'Set as default model',
  '连接正常，发现 {count} 个模型。': 'Connected. Found {count} models.',
  '已保存 API Key': 'API key saved',
  '推荐（按注解/问答效果排序）': 'Recommended (ordered for annotation/Q&A)',
  '其他对话模型': 'Other chat models',
  '图片 / 语音 / 向量等（不用于文字注解）': 'Image / audio / vector models (not for text annotation)',
  '决定哪些应用里选中文字时会出现「注解」小框。': 'Choose which apps show the annotation chip when you select text.',
  '还没有可用模型': 'No usable model yet',
  '先启动 Ollama 或 LM Studio，再点「测试 / 拉取模型」。也可以添加任意 OpenAI 兼容接口。':
    'Start Ollama or LM Studio, then click Test / fetch models. You can also add any OpenAI-compatible endpoint.',
  '全部应用': 'All apps',
  '浏览器、PDF、Office、编辑器里都能用': 'Works in browsers, PDF readers, Office, and editors',
  '仅指定应用': 'Selected apps only',
  '只在下面勾选的应用中出现': 'Only appears in the apps checked below',
  '应用列表': 'App list',
  '{count} 个应用': '{count} apps',
  '{count} 个运行中': '{count} running',
  '搜索应用，例如 Chrome、微信、VS Code': 'Search apps, e.g. Chrome, WeChat, VS Code',
  '手动输入应用名或进程名，例如 chrome 或 WeChat': 'Enter an app or process name, e.g. chrome or WeChat',
  '当前是「全部应用」；切换到「仅指定应用」后，才能勾选下面的应用。':
    'All apps is selected. Switch to Selected apps only to check apps below.',
  '勾选后，只有这些应用里划词才会出现小框。': 'After checking, the chip appears only in those apps.',
  '勾选保存的是真实进程名（如 msedge.exe）；手动输入按进程名精确匹配，可省略 .exe。':
    'Checked items store the real process name (e.g. msedge.exe). Manual entries match the process name exactly; .exe is optional.',
  '应用列表会自动扫描电脑上已安装和正在运行的程序；在注解面板和设置窗口内不会触发。':
    'The list scans installed and running programs automatically. It does not trigger inside the annotation panel or Settings.',
  '作为系统提示词发送给模型；选中的文字会作为用户消息附在后面。':
    'Sent to the model as the system prompt; the selected text is appended as the user message.',
  '回答顺序（应用强制执行）': 'Answer order (enforced by the app)',
  '回答顺序由应用按「词 / 问题 / 段落」自动决定，旧提示词不会改变这个顺序；点「恢复默认」可换成简洁模板，模板只保留你的风格偏好。':
    'The app chooses the answer order for words, questions, and paragraphs; old prompts cannot change it. Click Reset to use the concise template, which keeps only your style preferences.',
  '套用模板': 'Use template',
  '系统提示词': 'System prompt',
  '解释深度': 'Explanation depth',
  '默认用于新的注解和提问': 'Default for new annotations and questions',
  '简明只给结论和关键解释；标准按词义、语境和作用讲解。':
    'Brief gives only the conclusion and key explanation; Standard explains meaning, context, and role.',
  '简明': 'Brief',
  '标准': 'Standard',
  '增强': 'Deep',
  '只给结论和关键解释，约 150 字。': 'Conclusion and key explanation only, about 150 characters.',
  '词义 → 语境 → 作用，约 300 字。': 'Meaning → context → role, about 300 characters.',
  '恢复默认': 'Reset to default',
  '开启后，点「注解 / 提问」时会读取选中位置前后各 {count} 字，把【选中】部分标出来后一起发给模型。只读取当前应用的无障碍文本，不截屏；取不到时自动只发选中文字。':
    'When enabled, Annotate / Ask reads about {count} characters around the selection and sends them with the selected part marked. It reads only the app’s accessibility text, never takes screenshots, and falls back to sending only the selection.',
  '前后各': 'Around',
  '字': 'characters',
  '会多发送约 2 倍上下文，费用通常为原来的 1.5–2 倍。':
    'Sends about twice as much context; cost is usually 1.5–2× higher.',
  '单次发送上限': 'Maximum characters per request',
  '当前 {count} 字': 'Currently {count} characters',
  '选中文字超过上限时只发送前面的部分，注解面板会明确提示「已截断」，不会让你误以为整段都发送了。':
    'Selections above the limit send only the beginning; the panel clearly says “truncated” so you do not think the whole passage was sent.',
  '最多': 'Up to',
  '删除「{name}」？': 'Delete “{name}”?',
  '默认模型：{model}': 'Default model: {model}',
  '版本更新': 'Updates',
  '当前 v{version}': 'Current v{version}',
  '应用会在启动后自动检查 GitHub Releases。': 'The app checks GitHub Releases after startup.',
  '正在检查更新…': 'Checking for updates…',
  '已是最新版本 v{version}': 'You are up to date (v{version})',
  '线上最新 v{latest}；当前本地 v{current}（本地构建较新）':
    'Latest online: v{latest}; local build: v{current} (newer).',
  '发现新版本 v{version}。{action}': 'Version v{version} is available. {action}',
  '正在自动下载…': 'Downloading automatically…',
  '点击「下载更新」后再下载。': 'Click Download update to start.',
  '正在下载 v{version}（{percent}%）。': 'Downloading v{version} ({percent}%).',
  'v{version} 已下载并通过 SHA-256 校验；重启后替换程序文件，配置和历史会保留。':
    'v{version} has been downloaded and verified with SHA-256. Restart to replace the program files; settings and history are preserved.',
  '更新未完成。': 'Update not completed.',
  '检查更新失败。': 'Update check failed.',
  '检查中…': 'Checking…',
  '检查更新': 'Check for updates',
  '重试下载': 'Retry download',
  '重启并更新': 'Restart and update',
  '打开发布页': 'Open releases',
  '启动时检查更新': 'Check for updates on startup',
  '发现新版本后自动下载': 'Download updates automatically',
  '关闭时只弹出提示，点「下载更新」后才下载；无论开关如何，都需要你点「重启并更新」才会替换程序。':
    'When off, the app only shows a prompt; click Download update to download. Either way, the program is replaced only after you click Restart and update.',
  '安装包未做代码签名；SHA-256 主要防传输损坏，不能完全防止发布账号被入侵。只从本仓库 Releases 更新，介意供应链风险可关闭自动下载。':
    'The build is not code-signed. SHA-256 protects against transfer corruption, not a compromised release account. Update only from this repository’s Releases; turn off auto-download if you are concerned about supply-chain risk.',
  '启动': 'Startup',
  '开机后自动在托盘运行，不弹窗；需要时点托盘图标打开设置。':
    'Runs in the tray after login without showing a window; click the tray icon to open Settings.',
  '隐私': 'Privacy',
  '配置、用量记录、历史对话和综合摘要都只保存在本机数据目录。历史和摘要是明文文件，未做额外加密。默认开启「仅本机」，请求只会发往 localhost。关闭后才会使用你自行配置的云端接口；本应用没有内置遥测、账号或云同步。':
    'Settings, usage, history, and summaries are stored only in the local data folder. History and summaries are plain-text files without extra encryption. Local-only is on by default, so requests go only to localhost. Cloud endpoints are used only after you turn it off and configure them. The app has no built-in telemetry, account, or cloud sync.',
  '已在列表中': 'Already in the list',
  '已加入：{name}': 'Added: {name}',
  '自定义服务': 'Custom provider',
  '已移出：{name}': 'Removed: {name}',
}
