/**
 * en-US · Errors — 错误、失败提示与重试
 *
 * 键为中文原文，值为英文译文。键名与文案逐字保持拆分前的原文。
 * 共 65 个键。
 */
export const errors: Record<string, string> = {
  '未知错误': 'Unknown error',
  '请先填入 API Key。': 'Enter an API key first.',
  '请选择一个模型。': 'Choose a model first.',
  '没有检测到模型。请先启动 Ollama / LM Studio，并下载一个模型。':
    'No models detected. Start Ollama / LM Studio and download a model first.',
  '已启用 {name} · {model}。连接正常，发现 {count} 个模型。':
    'Enabled {name} · {model}. Connected; found {count} models.',
  '已保存，但连接测试失败：{error}': 'Saved, but the connection test failed: {error}',
  '还没有配置 AI': 'No AI configured yet',
  '去配置': 'Set up',
  '没有找到匹配的应用，换个关键词试试。': 'No matching app. Try another keyword.',
  '没有扫描到应用，可以在下面手动输入进程名。': 'No apps found. You can enter a process name below.',
  '扫描中…': 'Scanning…',
  '刷新': 'Refresh',
  '清除': 'Clear',
  '扫描应用失败：{error}': 'Failed to scan apps: {error}',
  '正在扫描电脑上的应用…': 'Scanning apps on this computer…',
  '运行中': 'Running',
  '已安装': 'Installed',
  '上次使用：{time}': 'Last used: {time}',
  '用过 {count} 次': 'Used {count} times',
  '添加': 'Add',
  '正在重启…': 'Restarting…',
  '重启取词服务': 'Restart selection service',
  '取词服务启动失败': 'Selection service failed to start',
  '可尝试以管理员身份运行，或检查是否有安全软件拦截全局钩子。':
    'Try running as administrator, or check whether security software is blocking the global hook.',
  '提示词不能为空': 'The prompt cannot be empty',
  '确定清空本机用量记录？此操作不可恢复。': 'Clear local usage records? This cannot be undone.',
  '下载更新失败': 'Update download failed',
  '扫描应用失败': 'Failed to scan apps',
  '设置已在本次运行中生效，但写入磁盘失败：{error}':
    'Settings are active for this run, but saving to disk failed: {error}',
  'Base URL 不能为空': 'Base URL cannot be empty',
  '云端服务必须使用 HTTPS；HTTP 只允许本机或内网地址':
    'Cloud services must use HTTPS; HTTP is allowed only for local or private-network addresses.',
  'Base URL 必须以 http:// 或 https:// 开头': 'Base URL must start with http:// or https://',
  '不支持的协议类型': 'Unsupported protocol',
  '删除历史记录写入磁盘失败，请检查磁盘空间后重试。': 'Failed to delete the history record. Check disk space and try again.',
  '清空历史记录写入磁盘失败，请检查磁盘空间后重试。': 'Failed to clear history. Check disk space and try again.',
  '删除收藏写入磁盘失败，请检查磁盘空间后重试。': 'Failed to delete the favorite. Check disk space and try again.',
  '清空收藏写入磁盘失败，请检查磁盘空间后重试。': 'Failed to clear favorites. Check disk space and try again.',
  '这条历史记录不存在。': 'This history record does not exist.',
  '正在压缩历史记录，请等这次完成后再试。': 'History compression is running. Wait for it to finish and try again.',
  '历史记录达到 {count} 条后才能压缩。': 'History must reach {count} records before compression.',
  '没有可用的模型服务，请先去「模型服务」配置。': 'No usable provider. Configure one under Models first.',
  '还没有选择模型，请先去「模型服务」选择模型。': 'No model selected. Choose one under Models first.',
  '已开启「仅本机」模式，当前模型不是本机地址，压缩请求已被阻止。':
    'Local-only mode is on and the current model is not local. Compression was blocked.',
  '未知应用': 'Unknown app',
  '检查更新失败：连不上 GitHub。请检查网络或代理，然后点「检查更新」重试。':
    'Update check failed: cannot reach GitHub. Check your network or proxy, then try again.',
  '更新包还没有准备好': 'The update package is not ready yet',
  '开发模式不支持自动更新，请使用打包版': 'Auto-update is not supported in development mode; use the packaged build.',
  '更新包文件不完整，请重新下载': 'The update package is incomplete; download it again.',
  '安装目录不可写（{target}）。请用管理员身份运行，或到发布页手动下载。':
    'The install folder is not writable ({target}). Run as administrator or download from Releases.',
  '无法启动更新程序：{error}': 'Could not start the updater: {error}',
  '上次更新安装失败，已回滚到当前版本：{error}':
    'The last update failed and was rolled back to the current version: {error}',
  '检查更新失败：GitHub 返回 {status}': 'Update check failed: GitHub returned {status}',
  '检查更新失败：无法识别最新版本号，请稍后重试或打开下载页。':
    'Update check failed: could not read the latest version. Try again or open Releases.',
  '新版本没有提供 SHA-256 校验文件，已停止自动安装。请到发布页手动下载。':
    'The new release has no SHA-256 checksum; auto-install stopped. Download manually from Releases.',
  '更新包校验文件格式不正确，已停止安装。': 'The checksum file has an invalid format; installation stopped.',
  '正在下载更新': 'Downloading update',
  '正在校验发布信息': 'Verifying release information',
  '下载更新失败：GitHub 返回 {status}': 'Update download failed: GitHub returned {status}',
  '更新包体积异常，已停止下载。': 'The update package size is abnormal; download stopped.',
  '正在下载更新 {percent}%': 'Downloading update {percent}%',
  '正在校验更新包': 'Verifying update package',
  '更新包 SHA-256 校验失败，已删除下载内容。':
    'Update package SHA-256 verification failed; the download was removed.',
  '正在解压更新包': 'Extracting update package',
  '更新包结构不完整': 'The update package structure is incomplete',
  '更新已下载并校验，重启后完成安装': 'Update downloaded and verified; restart to finish installing',
}
