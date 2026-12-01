import { pathToFileURL } from 'node:url'

export function rendererFileUrl(indexPath: string): string {
  return pathToFileURL(indexPath).toString()
}

export function isTrustedRendererUrl(
  url: string,
  appFileUrl: string,
  devUrl?: string
): boolean {
  if (!url) return false
  const clean = url.split('#')[0].split('?')[0]
  if (devUrl) {
    // 只信开发服务器的同源页面，不能用字符串前缀（foo@host、host.evil 都要挡住）
    try {
      return new URL(clean).origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  return clean === appFileUrl
}
