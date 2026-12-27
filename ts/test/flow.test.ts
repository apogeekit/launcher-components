import { expect, test, vi } from 'vitest'
import { createLoginFlow, LauncherError, normalizeIdentifier, normalizeService, type AuthRequest } from '../src/index'
import { providers } from '../../tests/fixtures/login-flow-cases.json'

test('sign-in needs no directory and handle-only adapters never receive a DID or host URL', async () => {
  const start = vi.fn(async () => 'verified')
  const flow = createLoginFlow({ handleOnly: true, auth: { start } })
  expect(flow.mode).toBe('signin')
  flow.showProviders()
  for (const value of ['did:web:alice.example', 'alice@example.org', 'alice.example:8443', 'https://alice.example']) {
    await flow.signIn(value)
    expect(flow.getState()).toMatchObject({ view: 'signin', identifier: value, error: 'errors.identifier' })
  }
  expect(start).not.toHaveBeenCalled()
  await flow.signIn(' @Alice.Example ')
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ intent: 'signin', input: 'alice.example' }))
})

test('the picker goes back to the screen that opened it, including after direct signup', async () => {
  const flow = createLoginFlow({ providers, auth: { start: async () => {} } })
  flow.showProviders()
  flow.back()
  expect(flow.getState().view).toBe('signin')
  flow.showSignup()
  flow.showProviders()
  flow.back()
  expect(flow.getState().view).toBe('intro')
  flow.showSignIn()
  await flow.signUp('alpha')
  flow.cancel()
  flow.back()
  expect(flow.getState().view).toBe('signin')
})

test('origin-only custom signup validates before handoff and retains the address on cancellation', async () => {
  const start = vi.fn(async () => {
    throw new LauncherError('errors.cancelled')
  })
  const flow = createLoginFlow({ providers, allowCustomService: 'origin', auth: { start } })
  flow.showProviders()
  for (const value of [
    'http://pds.test',
    'me@pds.test',
    'pds.test?',
    'pds.test#',
    'pds.test/path',
    'pds.test/..',
    'localhost',
    'bad..test',
    'pds.3test',
    '127.0.0.1',
    'pds.test:',
    'pds.test:0',
    'pds.test:65536',
    'pds.test:abc',
  ]) {
    await flow.signUpCustom(value)
    expect(flow.getState()).toMatchObject({ view: 'providers', error: 'errors.service' })
  }
  expect(start).not.toHaveBeenCalled()
  for (const [value, input] of [
    [' HTTPS://PDS.Example:443/ ', 'https://pds.example'],
    ['pds.example:8443', 'https://pds.example:8443'],
  ] as const) {
    await flow.signUpCustom(value)
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ intent: 'signup', input }))
    expect(flow.getState()).toMatchObject({
      view: 'providers',
      busy: false,
      error: 'errors.cancelled',
      attempt: { intent: 'signup', input },
    })
  }
  const legacy = createLoginFlow({ providers, allowCustomService: true, auth: { start } })
  await legacy.signUpCustom('https://pds.3test/entry/')
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ input: 'https://pds.3test/entry' }))
})

test('signup choices enforce enabled state, strict allowlists, and no custom bypass', async () => {
  const start = vi.fn(async () => {})
  const flow = createLoginFlow({ providers, providerAllowlist: ['alpha', 'disabled'], auth: { start } })
  expect(flow.providers.map(p => p.id)).toEqual(['alpha'])
  await flow.signUp('beta')
  expect(start).not.toHaveBeenCalled()
  await flow.signUp('alpha')
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ input: 'https://alpha.test', intent: 'signup' }))
  expect(createLoginFlow({ providers, providerAllowlist: [], auth: { start } }).providers).toEqual([])
  expect(() => createLoginFlow({ providers, providerAllowlist: ['typo'], auth: { start } })).toThrow('Unknown provider')
  expect(() =>
    createLoginFlow({ providers, providerAllowlist: ['alpha'], allowCustomService: true, auth: { start } }),
  ).toThrow('cannot bypass')
})

test('accepts complete handles and DIDs without forcing a Bluesky host', () => {
  expect(normalizeIdentifier(' @Alice.Personal.Domain ')).toBe('alice.personal.domain')
  expect(normalizeIdentifier('8.CN')).toBe('8.cn')
  expect(normalizeIdentifier('did:plc:ewvi7nxzyoun6zhxrhs64oiz')).toMatch(/^did:plc:/)
  expect(normalizeIdentifier('did:web:identity.example:user')).toMatch(/^did:web:/)
  for (const value of [
    'alice',
    'alice@email.com',
    'https://bsky.app/profile/alice',
    '<script>',
    'alice.123',
    'alice.3com',
    'K.example',
    '-bad.test',
  ])
    expect(() => normalizeIdentifier(value)).toThrow(LauncherError)
  for (const value of [
    'javascript:alert(1)',
    'http://pds.example',
    'https://me:secret@pds.example',
    'https://pds.example/#token',
  ])
    expect(() => normalizeService(value)).toThrow()
})

test('preserves failed input, sanitizes library errors, and retries the same screen', async () => {
  const start = vi.fn(async () => {
    throw new Error('secret code and raw response')
  })
  const flow = createLoginFlow({ providers, auth: { start } })
  await flow.signIn('alice')
  expect(flow.getState()).toMatchObject({ view: 'signin', identifier: 'alice', error: 'errors.identifier' })
  expect(start).not.toHaveBeenCalled()
  await flow.signIn('@alice.example')
  expect(flow.getState()).toMatchObject({
    view: 'error',
    identifier: 'alice.example',
    error: 'errors.authorization',
    busy: false,
  })
  flow.retry()
  expect(flow.getState()).toMatchObject({ view: 'signin', identifier: 'alice.example', error: undefined })
})

test('deduplicates pending requests and ignores completion after teardown', async () => {
  let resolve!: (result: string) => void
  let signal!: AbortSignal
  const onSuccess = vi.fn()
  const start = vi.fn((request: AuthRequest) => {
    signal = request.signal
    return new Promise<string>(r => {
      resolve = r
    })
  })
  const flow = createLoginFlow({ providers, auth: { start }, onSuccess })
  const pending = flow.signIn('alice.example')
  await flow.signIn('alice.example')
  expect(start).toHaveBeenCalledTimes(1)
  flow.destroy()
  expect(signal.aborted).toBe(true)
  resolve('authenticated')
  await pending
  expect(onSuccess).not.toHaveBeenCalled()
})

test('redirects remain pending; popup and callback results complete exactly once', async () => {
  const redirect = createLoginFlow({ providers, auth: { start: async () => {} } })
  await redirect.signIn('alice.example')
  expect(redirect.getState()).toMatchObject({ view: 'signin', busy: true })
  expect(redirect.getState().result).toBeUndefined()
  const onSuccess = vi.fn()
  const popup = createLoginFlow({ providers, auth: { start: async () => 'session' }, onSuccess })
  await popup.signIn('alice.example')
  expect(popup.getState()).toMatchObject({ view: 'complete', result: 'session', busy: false })
  expect(onSuccess).toHaveBeenCalledOnce()
  const callback = createLoginFlow({ providers, auth: { start: async () => {}, finish: async () => 'callback' } })
  await callback.finish(new URLSearchParams('code=example'))
  expect(callback.getState().result).toBe('callback')
})

test('signup-only and signin-only configurations do not expose the other operation', async () => {
  const start = vi.fn(async () => {})
  const signup = createLoginFlow({ providers, mode: 'signup', auth: { start } })
  signup.showSignIn()
  await signup.signIn('alice.example')
  expect(signup.getState().view).toBe('intro')
  const signin = createLoginFlow({ providers, mode: 'signin', auth: { start } })
  signin.showSignup()
  signin.showProviders()
  await signin.signUp('alpha')
  expect(signin.getState().view).toBe('signin')
  expect(start).not.toHaveBeenCalled()
})

test('cancelling an open browser aborts the adapter and ignores a late result after switching accounts', async () => {
  let resolve!: (result: string) => void
  const promise = new Promise<string>(done => {
    resolve = done
  })
  const onSuccess = vi.fn()
  const start = vi.fn(async (request: AuthRequest) => (request.intent === 'signup' ? promise : 'new session'))
  const flow = createLoginFlow({ providers, auth: { start }, onSuccess })
  flow.showProviders()
  const pending = flow.signUp('alpha')
  flow.cancel()
  expect(start.mock.calls[0]![0].signal.aborted).toBe(true)
  expect(flow.getState()).toMatchObject({
    view: 'providers',
    busy: false,
    error: 'errors.cancelled',
    attempt: { provider: { id: 'alpha' } },
  })
  flow.back()
  await flow.signIn('other.example')
  resolve('old session')
  await pending
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith('new session')
  expect(flow.getState().attempt).toBeUndefined()
})

test('only the current browser return can interrupt a new handoff after cancellation', async () => {
  const start = vi.fn(async (_request: AuthRequest) => {})
  const finish = vi.fn(async () => 'verified')
  const onSuccess = vi.fn()
  const flow = createLoginFlow({ auth: { start, finish }, onSuccess })
  await flow.signIn('alice.example')
  const [alice] = start.mock.calls[0]!
  flow.cancel()
  await flow.signIn('bob.example')
  const [bob] = start.mock.calls[1]!
  const current = flow.getState()
  const stale = new URLSearchParams('code=cancelled')
  await flow.finish(stale)
  expect(flow.getState()).toBe(current)
  await alice.onReturn!(stale)
  expect(flow.getState()).toBe(current)
  expect(bob.signal.aborted).toBe(false)
  expect(finish).not.toHaveBeenCalled()

  const params = new URLSearchParams('code=current')
  await Promise.all([bob.onReturn!(params), bob.onReturn!(params)])
  await bob.onReturn!(params)
  expect(finish).toHaveBeenCalledExactlyOnceWith(params)
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith('verified')
})

test('a deep link can finish before the system browser returns without accepting a second result', async () => {
  let close!: (result: string) => void
  const start = vi.fn(
    (_request: AuthRequest) =>
      new Promise<string>(resolve => {
        close = resolve
      }),
  )
  const finish = vi.fn(async () => 'verified')
  const onSuccess = vi.fn()
  const flow = createLoginFlow({ auth: { start, finish }, onSuccess })
  const opening = flow.signIn('alice.example')
  await start.mock.calls[0]![0].onReturn!()
  expect(flow.getState().result).toBe('verified')
  expect(start.mock.calls[0]![0].signal.aborted).toBe(true)
  close('late browser result')
  await opening
  await flow.finish()
  expect(finish).toHaveBeenCalledOnce()
  expect(onSuccess).toHaveBeenCalledExactlyOnceWith('verified')
})

test('host failure can be retried with a fresh start but failed verification returns to sign-in', async () => {
  const start = vi.fn(async (_request: AuthRequest) => {}).mockRejectedValueOnce(new Error('unreachable'))
  const finish = vi.fn(async () => {
    throw new Error('private callback body')
  })
  const flow = createLoginFlow({ providers, auth: { start, finish } })
  flow.showProviders()
  await flow.signUp('beta')
  expect(flow.getState()).toMatchObject({ error: 'errors.authorization', attempt: { provider: { id: 'beta' } } })
  flow.retry()
  expect(flow.getState().view).toBe('providers')
  await flow.signUp('beta')
  await start.mock.calls[1]![0].onReturn!()
  expect(flow.getState().error).toBe('errors.callback')
  flow.retry()
  await flow.finish()
  expect(flow.getState().view).toBe('signin')
  expect(start).toHaveBeenCalledTimes(2)
  expect(finish).toHaveBeenCalledOnce()
})
