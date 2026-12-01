export interface AskPayload {
  question: string
  files: string[]
  replaceLast: boolean
}

export function normalizeAskPayload(
  payload: string | { question?: string; files?: string[]; replaceLast?: boolean } | undefined
): AskPayload {
  if (typeof payload === 'string') {
    return { question: payload, files: [], replaceLast: false }
  }
  return {
    question: String(payload?.question ?? ''),
    files: Array.isArray(payload?.files)
      ? payload.files.filter((item): item is string => typeof item === 'string')
      : [],
    replaceLast: payload?.replaceLast === true
  }
}

export function normalizeSwitchModelPayload(
  payload: { providerId?: string; model?: string } | undefined
): { providerId: string; model: string } {
  return {
    providerId: String(payload?.providerId ?? ''),
    model: String(payload?.model ?? '')
  }
}
