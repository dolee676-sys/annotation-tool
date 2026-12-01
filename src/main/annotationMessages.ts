import type { ConversationTurn } from './panelState.ts'
import type { AnswerDepth } from '../shared/types.ts'
import type { Locale } from '../shared/i18n.ts'
import { translate } from '../shared/i18n.ts'
import {
  buildCustomSystemPrompt,
  buildCustomUserMessage,
  buildSystemPrompt,
  buildUserMessage
} from './prompt.ts'
import { withProjectBlock } from './annotationFlowLogic.ts'

export interface BaseMessageInput {
  text: string
  context?: string
  depth: AnswerDepth
  contextChars: number
  prompt: string
  customPrompt: string
  locale: Locale
  projectBlock: string
}

export function buildAnnotateMessages(input: BaseMessageInput): {
  system: string
  user: string
} {
  const { customPrompt, locale } = input
  return {
    system: customPrompt
      ? buildCustomSystemPrompt(customPrompt, locale)
      : buildSystemPrompt({
          mode: 'annotate',
          annotatePrompt: input.prompt,
          hasContext: Boolean(input.context),
          selectionText: input.text,
          depth: input.depth,
          locale
        }),
    user: withProjectBlock(
      input.projectBlock,
      customPrompt
        ? buildCustomUserMessage({
            mode: 'annotate',
            text: input.text,
            context: input.context,
            locale
          })
        : buildUserMessage({
            mode: 'annotate',
            text: input.text,
            context: input.context,
            contextChars: input.contextChars,
            depth: input.depth,
            locale
          })
    )
  }
}

export interface AskMessageInput extends BaseMessageInput {
  question: string
  turns: ConversationTurn[]
}

export function buildAskMessages(input: AskMessageInput): {
  system: string
  user: string
} {
  const { customPrompt, locale } = input
  const questionGuard = translate(
    locale,
    '本次是提问：以用户的问题为中心直接回答；不要套用固定分节或模板，选中文字和项目资料只作为依据。'
  )
  return {
    system: customPrompt
      ? buildCustomSystemPrompt(`${customPrompt}\n\n${questionGuard}`, locale)
      : buildSystemPrompt({
          mode: 'ask',
          annotatePrompt: input.prompt,
          hasContext: Boolean(input.context),
          depth: input.depth,
          locale,
          followUp: true
        }),
    user: withProjectBlock(
      input.projectBlock,
      customPrompt
        ? buildCustomUserMessage({
            mode: 'ask',
            text: input.text,
            question: input.question,
            context: input.context,
            turns: input.turns.slice(-4),
            locale
          })
        : buildUserMessage({
            mode: 'ask',
            text: input.text,
            question: input.question,
            context: input.context,
            contextChars: input.contextChars,
            turns: input.turns.slice(-4),
            depth: input.depth,
            locale,
            followUp: true
          })
    )
  }
}
