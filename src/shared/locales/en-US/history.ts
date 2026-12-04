/**
 * en-US · History — 历史记录与压缩摘要
 *
 * 键为中文原文，值为英文译文。键名与文案逐字保持拆分前的原文。
 * 共 35 个键。
 */
export const history: Record<string, string> = {
  '注解和提问都会保存在本机，最多保留 {count} 条；满了可以压缩成综合摘要。':
    'Annotations and questions are saved locally, up to {count} records. When full, older records can be compressed into a summary.',
  '清空记录': 'Clear records',
  '历史已满 {count} 条': 'History is full ({count} records)',
  '可以把最早的 {old} 条压缩成一份综合摘要，保留最近 {keep} 条。压缩会调用当前模型，可能需要一点时间并产生费用。':
    'Compress the earliest {old} records into a summary and keep the latest {keep}. Compression calls the current model, may take a moment, and may cost tokens.',
  '压缩中…': 'Compressing…',
  '压缩旧记录': 'Compress old records',
  '综合摘要': 'Summary',
  '旧记录压缩后会保留在这里': 'Compressed old records are kept here',
  '搜索选中的文字、问题、回答或应用': 'Search selected text, questions, answers, or apps',
  '共 {count} 条': '{count} records',
  '关闭后新的注解/提问不再写入历史，已有记录保留':
    'When off, new annotations/questions are not written to history; existing records remain.',
  '记录新历史': 'Record new history',
  '还没有历史记录。选中文字做一次注解或提问后，这里会出现记录。':
    'No history yet. Annotate or ask about selected text and records will appear here.',
  '没有匹配的记录，换个关键词试试。': 'No matching records. Try another keyword.',
  '{count} 轮问答': '{count} turns',
  '连续对话 · {count} 轮': 'Conversation · {count} turns',
  '复制完整对话': 'Copy full conversation',
  '追问': 'Follow-up',
  '正在加载历史记录…': 'Loading history…',
  '历史记录加载失败：{error}': 'Failed to load history: {error}',
  '历史记录读取失败，请检查文件权限或磁盘空间。': 'Failed to read the history file. Check file permissions or disk space.',
  '历史记录已删除': 'History record deleted',
  '清空全部历史记录和综合摘要？此操作不可恢复。': 'Clear all history and summaries? This cannot be undone.',
  '历史记录已清空': 'History cleared',
  '问：{question}\n答：{answer}': 'Q: {question}\nA: {answer}',
  '已复制完整对话': 'Full conversation copied',
  '历史记录已有 {count} 条。\n\n将把最早的 {old} 条压缩成一份综合摘要，保留最近 {keep} 条原文。\n\n旧记录会被删除且不可恢复，建议先备份 history.jsonl。压缩会把旧记录内容发送给当前模型服务商，可能产生费用并需要一点时间。继续吗？':
    'History has {count} records.\n\nCompress the earliest {old} records into a summary and keep the latest {keep} originals.\n\nOld records will be deleted permanently; back up history.jsonl first. Compression sends the old record content to the current model provider, may cost tokens, and may take a moment. Continue?',
  '正在准备历史记录…': 'Preparing history…',
  '压缩失败': 'Compression failed',
  '已压缩 {compressed} 条，保留最近 {kept} 条': 'Compressed {compressed} records; kept the latest {kept}.',
  '第 {done}/{total} 批': 'Batch {done}/{total}',
  '已整理 {done}/{total} 条': 'Processed {done}/{total} records',
  '历史记录压缩': 'History compression',
  '正在综合各批摘要…': 'Merging batch summaries…',
  '摘要已保存': 'Summary saved',
}
