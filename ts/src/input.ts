import { LauncherError } from './types'

const handleSyntax = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function isHandle(value: string): boolean {
  return value.length <= 253 && handleSyntax.test(value)
}

/** A handle is a domain, not a display name, email address, or profile URL. */
export function normalizeIdentifier(input: string): string {
  const value = input.trim().replace(/^@/, '')
  if (/^did:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9._:%-]+)$/.test(value)) return value
  if (!isHandle(value)) throw new LauncherError('errors.identifier')
  return value.toLowerCase()
}

/** Parse the same domain and port on web and native, before any URL coercion. */
export function normalizeOrigin(input: string): string {
  const match = /^(?:https:\/\/)?([a-z0-9.-]+)(?::(\d+))?\/?$/i.exec(input.trim())
  const domain = match?.[1]
  const port = Number(match?.[2] ?? 443)
  if (!domain || !isHandle(domain) || port < 1 || port > 65535) throw new LauncherError('errors.service')
  return `https://${domain.toLowerCase()}${port === 443 ? '' : `:${port}`}`
}

export function normalizeService(input: string): string {
  try {
    const value = input.trim()
    const url = new URL(value.includes('://') ? value : `https://${value}`)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.hostname.includes('.')
    )
      throw new Error()
    return url.pathname === '/' ? url.origin : url.href.replace(/\/$/, '')
  } catch {
    throw new LauncherError('errors.service')
  }
}
