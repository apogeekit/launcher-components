export type LoginMode = 'signin' | 'signup' | 'both'
export type View = 'intro' | 'signin' | 'providers' | 'pending' | 'error' | 'complete'
export type Intent = 'signin' | 'signup'
export type ErrorKey =
  | 'errors.identifier'
  | 'errors.service'
  | 'errors.provider'
  | 'errors.initialization'
  | 'errors.unsupportedProvider'
  | 'errors.authorization'
  | 'errors.cancelled'
  | 'errors.callback'

/** Structural contract: pds-registry providers can be passed directly. */
export interface AccountProvider {
  readonly id: string
  readonly name: string
  readonly serviceUrl: string
  readonly description: string
  readonly region: string
  readonly enabled: boolean
  readonly logo?: string
}

/** Public failures contain a message key, never a library error or OAuth response. */
export class LauncherError extends Error {
  readonly key: ErrorKey
  readonly state: string | null
  constructor(key: ErrorKey, state: string | null = null) {
    super(key)
    this.name = 'LauncherError'
    this.key = key
    this.state = state
  }
}

export interface LoginAttempt {
  readonly intent: Intent
  /** An existing account handle/DID for signin; a host URL for signup. */
  readonly input: string
  readonly provider?: AccountProvider
}

export interface AuthRequest extends LoginAttempt {
  readonly signal: AbortSignal
  /** Bind to this browser session's return when the adapter implements finish. */
  readonly onReturn?: (params?: URLSearchParams) => Promise<void>
}

/** Supply the browser SDK adapter, or connect these operations to your backend. */
export interface AuthAdapter<Result> {
  /** Redirect adapters resolve void; popup/backend adapters may return a result. */
  start(request: AuthRequest): Promise<Result | void>
  /** A popup callback may resolve void after handing control back to its opener. */
  finish?(params?: URLSearchParams): Promise<Result | void>
}

export interface LoginState<Result> {
  readonly view: View
  readonly busy: boolean
  readonly identifier: string
  /** Optional first-party signup recommendations, independent of authentication. */
  readonly providerStatus?: 'loading' | 'ready'
  readonly providerRegion?: string
  /** Normalized input and optional host during handoff or recovery. Never proof of identity. */
  readonly attempt?: LoginAttempt
  readonly error?: ErrorKey
  readonly result?: Result
}

export type Translate = (key: string, values?: Record<string, string | number>) => string
