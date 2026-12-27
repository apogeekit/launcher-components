import { isHandle, normalizeIdentifier, normalizeOrigin, normalizeService } from './input'
import {
  LauncherError,
  type AccountProvider,
  type AuthAdapter,
  type LoginAttempt,
  type LoginState,
  type LoginMode,
  type View,
} from './types'

export interface LoginFlowOptions<Result> {
  /** Omit for sign-in only. */
  providers?: readonly AccountProvider[]
  /** On picker entry, resolve eligible IDs in preferred order from your own backend. */
  resolveProviders?: (signal: AbortSignal) => Promise<{ region?: string; ids: readonly string[] }>
  /** Restricts listed signup hosts. Existing handles are discovered by OAuth. */
  providerAllowlist?: readonly string[]
  mode?: LoginMode
  /** For adapters that accept handles but not DIDs. */
  handleOnly?: boolean
  /** 'origin' uses handle syntax for the domain and allows an HTTPS port. true accepts broader service URLs. */
  allowCustomService?: boolean | 'origin'
  auth: AuthAdapter<Result>
  onSuccess?: (result: Result) => void
}

export interface LoginFlow<Result> {
  readonly providers: readonly AccountProvider[]
  readonly mode: LoginMode
  readonly allowCustomService: boolean
  getState(): LoginState<Result>
  subscribe(listener: () => void): () => void
  showSignup(): void
  showSignIn(): void
  showProviders(): void
  back(): void
  cancel(): void
  retry(): void
  signIn(identifier: string): Promise<void>
  signUp(providerId: string): Promise<void>
  signUpCustom(service: string): Promise<void>
  /** For a new instance on a callback route. Live handoffs use the request's onReturn. */
  finish(params?: URLSearchParams): Promise<void>
  destroy(): void
}

function serviceHost(url: string) {
  return new URL(url).hostname.toLowerCase().replace(/\.$/, '')
}

/** No DOM, routing, global state, storage, or network activity until an action runs. */
export function createLoginFlow<Result>(options: LoginFlowOptions<Result>): LoginFlow<Result> {
  const { allowCustomService, handleOnly, providerAllowlist, resolveProviders } = options
  const mode = options.mode ?? (options.providers || allowCustomService ? 'both' : 'signin')
  if (allowCustomService && providerAllowlist !== undefined)
    throw new TypeError('Custom signup cannot bypass a provider allowlist')
  const directory = new Map<string, AccountProvider>()
  for (const p of options.providers ?? []) {
    if (
      typeof p.id !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.id) ||
      directory.has(p.id) ||
      [p.name, p.description, p.region].some(value => typeof value !== 'string' || !value.trim()) ||
      typeof p.enabled !== 'boolean'
    )
      throw new TypeError('Invalid or duplicate provider')
    directory.set(p.id, Object.freeze({ ...p, serviceUrl: normalizeService(p.serviceUrl) }))
  }
  for (const id of providerAllowlist ?? []) if (!directory.has(id)) throw new TypeError(`Unknown provider: ${id}`)
  const providers = Object.freeze(
    [...directory.values()].filter(p => p.enabled && (!providerAllowlist || providerAllowlist.includes(p.id))),
  )
  let selection: readonly AccountProvider[] | undefined
  let region: string | undefined
  let loading: AbortController | undefined
  const initial = mode === 'signup' ? 'intro' : 'signin'
  let state: LoginState<Result> = Object.freeze({
    view: initial,
    busy: false,
    identifier: '',
  })
  let beforeProviders: View = initial
  let returnTo: View = initial
  let disposed = false
  let fresh = true
  let active: AbortController | undefined
  const listeners = new Set<() => void>()
  function update(next: Partial<LoginState<Result>> & { view: View }) {
    if (disposed) return
    if (next.view === 'intro' || next.view === 'signin') beforeProviders = next.view
    if (loading && next.providerStatus !== 'loading') {
      const previous = loading
      loading = undefined
      previous.abort()
    }
    state = Object.freeze({
      busy: false,
      identifier: state.identifier,
      error: undefined,
      ...(selection ? { providerStatus: 'ready' as const, providerRegion: region } : {}),
      ...next,
    })
    for (const listener of listeners) listener()
  }
  function navigate(view: View) {
    if (disposed || state.busy) return
    if (view === 'providers' && resolveProviders) {
      if (!loading) void loadProviders(resolveProviders)
    } else update({ view })
  }

  async function loadProviders(resolve: NonNullable<LoginFlowOptions<Result>['resolveProviders']>) {
    const request = new AbortController()
    loading = request
    const timer = setTimeout(() => {
      if (loading === request) update({ view: 'providers' })
    }, 4_000)
    request.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    update({ view: 'providers', providerStatus: 'loading' })
    if (loading !== request) return
    try {
      const result = await resolve(request.signal)
      if (loading !== request) return
      if (Array.isArray(result.ids) && result.ids.every(id => typeof id === 'string')) {
        // The server can narrow and reorder the local directory, never supply service URLs.
        const ordered = [...new Set(result.ids)].flatMap(id => {
          const provider = directory.get(id)
          return provider && providers.includes(provider) ? [provider] : []
        })
        selection = Object.freeze(ordered)
        region = typeof result.region === 'string' ? result.region : undefined
      }
    } catch {
      // Retain the last selection (including an empty one), or the initial directory.
    }
    if (loading !== request) return
    clearTimeout(timer)
    loading = undefined
    update({ view: 'providers' })
  }

  function canSignUp() {
    return !disposed && !state.busy && mode !== 'signin' && !loading && (!resolveProviders || state.view === 'providers')
  }

  function unavailable() {
    returnTo = 'providers'
    update({ view: 'error', error: 'errors.provider' })
  }
  function cancel() {
    if (!active || disposed) return
    const controller = active
    active = undefined
    controller.abort()
    update({ view: returnTo, attempt: state.attempt, error: 'errors.cancelled' })
  }
  async function execute(request?: LoginAttempt, params?: URLSearchParams) {
    if (disposed) return
    fresh = false
    const opening = active
    const controller = new AbortController()
    active = controller
    if (request) returnTo = request.intent === 'signup' ? 'providers' : 'signin'
    else if (!state.attempt) returnTo = state.view === 'providers' ? 'providers' : initial
    update({
      view: request ? returnTo : 'pending',
      busy: true,
      identifier: request?.intent === 'signin' ? request.input : state.identifier,
      attempt: request ? Object.freeze(request) : state.attempt,
    })
    opening?.abort()
    if (active !== controller) return
    let result: Result | void
    try {
      if (request) {
        // A late deep link must never abort a newer browser session.
        const onReturn = async (response?: URLSearchParams) => {
          if (active === controller) await execute(undefined, response)
        }
        result = await options.auth.start({
          ...request,
          signal: controller.signal,
          ...(options.auth.finish ? { onReturn } : {}),
        })
      } else {
        if (!options.auth.finish) throw new LauncherError('errors.callback')
        result = await options.auth.finish(params)
      }
    } catch (error) {
      if (active !== controller) return
      const key = error instanceof LauncherError ? error.key : request ? 'errors.authorization' : 'errors.callback'
      if (key === 'errors.cancelled' || (error instanceof Error && error.name === 'AbortError')) return cancel()
      active = undefined
      if (!request || key === 'errors.callback') returnTo = initial
      update({ view: 'error', attempt: state.attempt, error: key })
      return
    }
    // Redirects stay busy until a return. Popup callbacks hand off to their opener.
    if (active !== controller || result === undefined) return
    active = undefined
    update({ view: 'complete', result })
    options.onSuccess?.(result)
  }
  return {
    get providers() {
      return loading ? [] : selection ?? providers
    },
    mode,
    allowCustomService: !!allowCustomService,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    showSignup() {
      if (mode !== 'signin') navigate('intro')
    },
    showSignIn() {
      if (mode !== 'signup') navigate('signin')
    },
    showProviders() {
      if (mode !== 'signin') navigate('providers')
    },
    back() {
      navigate(state.view === 'providers' ? beforeProviders : initial)
    },
    cancel,
    retry() {
      navigate(returnTo)
    },
    async signIn(identifier) {
      if (disposed || state.busy || mode === 'signup') return
      let input: string
      try {
        input = normalizeIdentifier(identifier)
        if (handleOnly && !isHandle(input)) throw new LauncherError('errors.identifier')
      } catch {
        // Validation remains beside the handle field and preserves what was typed.
        update({ view: 'signin', identifier, error: 'errors.identifier' })
        return
      }
      await execute({ intent: 'signin', input })
    },
    async signUp(providerId) {
      if (!canSignUp()) return
      const provider = (selection ?? providers).find(p => p.id === providerId)
      if (!provider) return unavailable()
      await execute({ intent: 'signup', input: provider.serviceUrl, provider })
    },
    async signUpCustom(service) {
      if (!canSignUp() || !allowCustomService) return
      let input: string
      try {
        input = allowCustomService === 'origin' ? normalizeOrigin(service) : normalizeService(service)
      } catch {
        update({ view: 'providers', error: 'errors.service' })
        return
      }
      // A different path or port cannot re-enable an excluded registry host.
      const target = serviceHost(input)
      for (const provider of directory.values()) {
        if (serviceHost(provider.serviceUrl) === target && !(selection ?? providers).includes(provider))
          return unavailable()
      }
      await execute({ intent: 'signup', input })
    },
    async finish(params) {
      if (fresh) await execute(undefined, params)
    },
    destroy() {
      disposed = true
      loading?.abort()
      loading = undefined
      active?.abort()
      active = undefined
      listeners.clear()
    },
  }
}
