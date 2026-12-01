import type { SelectionContext } from './context.ts'

export function normalizeForMatch(value: string): string {
  return value.replace(/\s+/g, '').trim()
}

export function matchesSelectedContext(
  selected: string,
  result: Pick<SelectionContext, 'selected' | 'text'>
): boolean {
  const expected = normalizeForMatch(selected)
  if (!expected) return false
  const got = normalizeForMatch(result.selected ?? '')
  const whole = normalizeForMatch(result.text ?? '')
  if (got) return got.includes(expected) || expected.includes(got)
  return expected.length >= 6 && whole.includes(expected)
}
