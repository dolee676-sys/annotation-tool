/**
 * en-US · Usage — 用量统计
 *
 * 键为中文原文，值为英文译文。键名与文案逐字保持拆分前的原文。
 * 共 31 个键。
 */
export const usage: Record<string, string> = {
  '正在加载用量…': 'Loading usage…',
  '用量加载失败：{error}': 'Failed to load usage: {error}',
  '用量记录读取失败，请检查文件权限或磁盘空间。': 'Failed to read the usage file. Check file permissions or disk space.',
  '用量已刷新': 'Usage refreshed',
  '记录每次注解/提问的模型、token、费用与耗时，数据只写在本机。':
    'Track the model, tokens, cost, and latency of each annotation/question. Data is written locally only.',
  '还没有用量。选中一段文字、点开「注解」后，这里会按模型和应用记录 token。':
    'No usage yet. Annotate a selection and token usage will appear here by model and app.',
  '今日 tokens': 'Today tokens',
  '累计 tokens': 'Total tokens',
  '累计花费': 'Total cost',
  '人民币估算': 'Estimated in CNY',
  '平均耗时': 'Avg latency',
  '仅统计成功请求': 'Successful requests only',
  '使用模型': 'Models used',
  '覆盖 {count} 个应用': 'Across {count} apps',
  '{count} 次': '{count} requests',
  '近 14 天': 'Last 14 days',
  'tokens / 天': 'tokens / day',
  '按模型': 'By model',
  '按应用': 'By app',
  '次数': 'Requests',
  '花费': 'Cost',
  '应用': 'App',
  '最近记录': 'Recent requests',
  '最多显示 50 条': 'Showing up to 50',
  '时间': 'Time',
  '耗时': 'Latency',
  '状态': 'Status',
  '成功': 'Success',
  '失败': 'Failed',
  '费用按内置价目估算（人民币），本机模型为 0；自定义接口可在「高级」里填写输入/输出价格。':
    'Costs are estimated from built-in prices in CNY; local models cost 0. For custom endpoints, enter input/output prices under Advanced.',
  '用量记录已清空': 'Usage records cleared',
}
