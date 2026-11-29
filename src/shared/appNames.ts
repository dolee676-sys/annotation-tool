export function normalizeAppName(value: string): string {
  return value.trim().toLowerCase().replace(/\.exe$/i, '')
}
