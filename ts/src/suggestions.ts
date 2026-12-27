import { isHandle } from './input'

export interface HandleSuggestion {
  handle: string
  displayName?: string
  avatar?: string
}

const TYPEAHEAD_PATH = '/xrpc/app.bsky.actor.searchActorsTypeahead'
const HANDLE_QUERY_PATTERN = /^[a-z0-9][a-z0-9.-]{0,252}$/i
const SUGGESTION_LIMIT = 5
const SEARCH_DEBOUNCE_MS = 200
const SEARCH_TIMEOUT_MS = 5_000

function parseHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (!url.hostname || url.username || url.password) return undefined
    return url
  } catch {
    return undefined
  }
}

function readSuggestions(data: unknown): HandleSuggestion[] {
  if (!data || typeof data !== 'object' || !('actors' in data) || !Array.isArray(data.actors)) return []

  const actors: readonly unknown[] = data.actors
  const suggestions = new Map<string, HandleSuggestion>()
  for (const actor of actors) {
    if (!actor || typeof actor !== 'object' || !('handle' in actor)) continue
    if (typeof actor.handle !== 'string' || !isHandle(actor.handle)) continue
    const handle = actor.handle.toLowerCase()
    if (handle === 'handle.invalid' || suggestions.has(handle)) continue

    const displayName =
      'displayName' in actor && typeof actor.displayName === 'string' ? actor.displayName.trim() : undefined
    const avatar = 'avatar' in actor && typeof actor.avatar === 'string' ? parseHttpUrl(actor.avatar)?.href : undefined
    suggestions.set(handle, { handle, displayName, avatar })
    if (suggestions.size === SUGGESTION_LIMIT) break
  }
  return [...suggestions.values()]
}

async function fetchSuggestions(url: string, controller: AbortController): Promise<HandleSuggestion[]> {
  const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS)
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) {
      controller.abort()
      return []
    }
    return readSuggestions(await response.json())
  } catch {
    // Lookup is optional. Authentication errors belong to the login flow.
    return []
  } finally {
    clearTimeout(timeout)
  }
}

/** One debounced lookup per input. Clear on blur, submission and teardown. */
export function createHandleAutocomplete(appViewUrl: string, onChange: (results: HandleSuggestion[]) => void) {
  const base = parseHttpUrl(appViewUrl)
  // React Native's URL.pathname is read-only.
  const endpoint =
    base && !/[?#]/.test(base.href)
      ? base.href.replace(/\/+$/, '') + TYPEAHEAD_PATH + '?limit=' + SUGGESTION_LIMIT
      : undefined
  let pending: { controller: AbortController; timer: ReturnType<typeof setTimeout> } | undefined

  function clear() {
    if (pending) {
      clearTimeout(pending.timer)
      pending.controller.abort()
      pending = undefined
    }
    onChange([])
  }

  function search(value: string) {
    clear()
    const prefix = value.trim().replace(/^@/, '')
    if (!endpoint || !HANDLE_QUERY_PATTERN.test(prefix)) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const results = await fetchSuggestions(endpoint + '&q=' + prefix.toLowerCase(), controller)
      if (pending?.controller !== controller) return
      pending = undefined
      if (!controller.signal.aborted && results.length) onChange(results)
    }, SEARCH_DEBOUNCE_MS)
    pending = { controller, timer }
  }

  return { enabled: !!endpoint, search, clear }
}
