import type { DomainMode } from '../shared/settingsSchema'
import type { PanelMode } from '../shared/types'

export function hasRequiredProjectBlock(domain: DomainMode, projectBlock: string): boolean {
  return domain !== 'programming' || projectBlock.trim().length > 0
}

const PROJECT_CONTEXT_HINT =
  /(报错|爆红|错误|异常|失败|崩溃|编译|找不到|无法解析|不生效|没反应|为什么.*不行|cannot find|error|exception|stack trace|bug|修复|怎么改|改成|实现|参考项目|对照|缺了什么|缺少什么|少了什么|哪里定义|在哪个文件|哪个文件|文件路径|依赖|配置|pom\.xml|build\.gradle|application\.ya?ml|当前项目|这个项目|项目里|其他文件|调用关系|被谁调用|哪里用到|空指针|null|undefined|越界|类型不匹配|参数不匹配|数据库|sql|表结构|优化|重构|性能|有问题|问题|风险|怎么弄|如何实现)/i

const SIMPLE_CONCEPT_HINT =
  /(是什么|什么意思|啥意思|含义|作用|有什么用|干什么|怎么用|如何使用|怎么理解|解释一下|区别|原理|为什么要有|代表什么|表示什么)/i

const STACK_FRAME_HINT = /(?:^|\n)\s*at\s+[\w.$<>]+\([^)]*\)/

const SOURCE_FILE_HINT =
  /(?:^|[\s(（])(?:[A-Za-z]:[\\/]|\/)?[\w@$.-]*(?:[\\/][\w@$.-]+)*\.(?:java|kt|kts|js|jsx|ts|tsx|vue|py|go|rs|c|h|cpp|hpp|cs|sql|html|css|scss|xml|ya?ml|properties)(?::\d+)?/i

export function shouldLoadProjectContext(
  question: string,
  selection: string,
  attachmentCount = 0
): boolean {
  if (attachmentCount > 0) return true
  const q = question.trim()
  const s = selection.trim()
  const text = `${q}\n${s}`.trim()
  if (!text) return false
  if (PROJECT_CONTEXT_HINT.test(text)) return true
  if (STACK_FRAME_HINT.test(text)) return true
  if (SOURCE_FILE_HINT.test(text)) return true
  if (SIMPLE_CONCEPT_HINT.test(q)) return false
  if (!q && s.length <= 80) return false
  if (q && q.length <= 12) return false
  return true
}

/**
 * 取消扫描只在首答时提示；追问取消靠返回值回填，避免错误卡覆盖
 * 已完成的上一条回答（面板 mode 追问期间仍是 annotate，不能拿它判）。
 */
export function shouldNotifyScanCancel(mode: PanelMode, followUp: boolean): boolean {
  return mode === 'annotate' && !followUp
}

export interface ThreadTurn {
  question?: string
  answer: string
}

export function buildFavoriteThread<T extends ThreadTurn>(
  turns: T[],
  text: string
): Array<{ question?: string; answer: string; text: string }> {
  return turns.map((turn) => ({ question: turn.question, answer: turn.answer, text }))
}

export function takeLastTurnForRerun<T extends { question?: string }>(
  turns: T[],
  lastQuestion: string
): { turns: T[]; removed?: T } {
  const last = turns[turns.length - 1]
  if (!last || last.question !== lastQuestion) return { turns }
  return { turns: turns.slice(0, -1), removed: last }
}

export function withProjectBlock(projectBlock: string, userMessage: string): string {
  return projectBlock ? `${projectBlock}\n\n${userMessage}` : userMessage
}
