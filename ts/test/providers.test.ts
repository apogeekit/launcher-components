import { afterEach, expect, test, vi } from 'vitest'
import { createLoginFlow } from '../src/index'
import { providers } from '../../tests/fixtures/login-flow-cases.json'

afterEach(() => vi.useRealTimers())

test('only the signup picker requests recommendations and only allowed local records can be selected', async () => {
  const resolveProviders = vi.fn(async () => ({
    region: 'Europe',
    ids: ['beta', 'disabled', 'gamma', 'unknown', 'alpha', 'beta'],
  }))
  const start = vi.fn(async () => {})
  const flow = createLoginFlow({
    providers,
    providerAllowlist: ['alpha', 'beta', 'disabled'],
    resolveProviders,
    auth: { start },
  })
  flow.showSignup()
  expect(resolveProviders).not.toHaveBeenCalled()
  flow.showProviders()
  expect(flow.getState()).toMatchObject({ view: 'providers', busy: false, providerStatus: 'loading' })
  expect(flow.providers).toEqual([])
  flow.showProviders()
  await flow.signUp('alpha')
  expect(start).not.toHaveBeenCalled()
  expect(resolveProviders).toHaveBeenCalledOnce()
  expect(flow.getState()).toMatchObject({ providerStatus: 'ready', providerRegion: 'Europe' })
  expect(flow.providers.map(p => p.id)).toEqual(['beta', 'alpha'])
  await flow.signUp('beta')
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ intent: 'signup', input: 'https://beta.test' }))
})

test('an empty selection survives resolver failure, blocks re-entry of excluded hosts and leaves custom signup open', async () => {
  const resolveProviders = vi.fn().mockResolvedValueOnce({ ids: [] }).mockRejectedValue(new Error('offline'))
  const start = vi.fn(async () => {})
  const flow = createLoginFlow({ providers, resolveProviders, allowCustomService: 'origin', auth: { start } })
  flow.showProviders()
  await Promise.resolve()
  expect(flow.providers).toEqual([])
  await flow.signUp('alpha')
  expect(flow.getState().error).toBe('errors.provider')
  flow.retry()
  await Promise.resolve()
  expect(flow.providers).toEqual([])
  await flow.signUpCustom('HTTPS://ALPHA.TEST:443/')
  expect(flow.getState().error).toBe('errors.provider')
  expect(start).not.toHaveBeenCalled()
  flow.retry()
  await Promise.resolve()
  await flow.signUpCustom('alpha.test:8443')
  expect(start).not.toHaveBeenCalled()
  flow.retry()
  await Promise.resolve()
  await flow.signUpCustom('other.example:8443')
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ input: 'https://other.example:8443' }))
  flow.cancel()
  await flow.signIn('alice.alpha.test')
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ intent: 'signin', input: 'alice.alpha.test' }))
})

test('custom signup cannot revive a disabled hostname through a path or a failed refresh', async () => {
  const start = vi.fn(async () => {})
  const resolveProviders = vi.fn().mockResolvedValueOnce({ ids: ['disabled', 'alpha'] }).mockRejectedValue(new Error())
  const flow = createLoginFlow({ providers, allowCustomService: true, resolveProviders, auth: { start } })
  flow.showProviders()
  await Promise.resolve()
  await flow.signUpCustom('https://Disabled.test./signup')
  expect(flow.getState().error).toBe('errors.provider')
  flow.retry()
  await Promise.resolve()
  await flow.signUpCustom('disabled.test:8443')
  expect(start).not.toHaveBeenCalled()
  flow.retry()
  await Promise.resolve()
  await flow.signUpCustom('alpha.test')
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ input: 'https://alpha.test' }))
})

test('an eligible service on a shared domain does not reopen excluded services through custom signup', async () => {
  const start = vi.fn(async () => {})
  const flow = createLoginFlow({
    providers: [...providers, { ...providers[0]!, id: 'alternate', serviceUrl: 'https://alpha.test/alternate' }],
    allowCustomService: true,
    resolveProviders: async () => ({ ids: ['alpha'] }),
    auth: { start },
  })
  flow.showProviders()
  await Promise.resolve()
  await flow.signUpCustom('alpha.test/alternate')
  expect(start).not.toHaveBeenCalled()
  flow.retry()
  await Promise.resolve()
  await flow.signUp('alpha')
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ input: 'https://alpha.test' }))
})

test('back, later picker visits and sign-in invalidate outstanding resolutions', async () => {
  let late!: (data: { ids: string[] }) => void
  const resolveProviders = vi.fn().mockImplementation(
    () =>
      new Promise(done => {
        late = done
      }),
  )
  const flow = createLoginFlow({ providers, resolveProviders, auth: { start: async () => 'verified' } })
  flow.showProviders()
  const first = late
  flow.back()
  expect(resolveProviders.mock.calls[0]![0].aborted).toBe(true)
  flow.showProviders()
  first({ ids: ['alpha'] })
  await Promise.resolve()
  expect(flow.getState().providerStatus).toBe('loading')
  await flow.signIn('alice.example')
  expect(resolveProviders.mock.calls[1]![0].aborted).toBe(true)
  late({ ids: [] })
  await Promise.resolve()
  expect(flow.getState()).toMatchObject({ view: 'complete', result: 'verified' })
  expect(flow.providers).toHaveLength(3)
})

test('a slow or malformed resolver falls back to the static directory and teardown cancels pending work', async () => {
  vi.useFakeTimers()
  const resolveProviders = vi
    .fn()
    .mockResolvedValueOnce({ ids: [null] })
    .mockImplementation(() => new Promise(() => {}))
  const flow = createLoginFlow({ providers, resolveProviders, auth: { start: async () => {} } })
  flow.showProviders()
  await Promise.resolve()
  expect(flow.providers).toHaveLength(3)
  flow.showProviders()
  await vi.advanceTimersByTimeAsync(4000)
  expect(resolveProviders.mock.calls[1]![0].aborted).toBe(true)
  expect(flow.getState().providerStatus).toBeUndefined()
  expect(flow.providers).toHaveLength(3)
  flow.showProviders()
  flow.destroy()
  expect(resolveProviders.mock.calls[2]![0].aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
