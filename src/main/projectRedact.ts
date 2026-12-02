/**
 * Secret redaction for assembled project context. Zero internal dependencies.
 * Function bodies are copied verbatim from the original projectContext.ts.
 */

const SECRET_KEY_PATTERN = 'password|passwd|secret|token|api[_-]?key|credential'

function isLikelySecretValue(value: string): boolean {
  if (/^(?:null|true|false|undefined|none|nil)$/i.test(value)) return false
  if (/^(?:System\.|process\.|getenv|env\(|\$\{)/.test(value)) return false
  if (/^[A-Z][A-Z0-9_]{7,}$/.test(value)) return true
  if (/^(?:sk-|ghp_|gho_|github_pat_|AKIA|eyJ)[\w-]{6,}/.test(value)) return true
  return value.length >= 6 && /[A-Za-z]/.test(value) && /\d/.test(value)
}

export function redactSecrets(text: string): string {
  return text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      '[已隐藏私钥]'
    )
    .replace(
      new RegExp(
        `^(\\s*[\\w.-]*(?:${SECRET_KEY_PATTERN})[\\w.-]*\\s*[:=]\\s*)(["'])([^"'\\n]+)(\\2)`,
        'gim'
      ),
      '$1$2[已隐藏]$2'
    )
    .replace(
      new RegExp(
        `^(\\s*[\\w.-]*(?:${SECRET_KEY_PATTERN})[\\w.-]*\\s*[:=]\\s*)([^\\s"'#;,]+)`,
        'gim'
      ),
      (match, prefix: string, value: string) =>
        isLikelySecretValue(value) ? `${prefix}[已隐藏]` : match
    )
}
