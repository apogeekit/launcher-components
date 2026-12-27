import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createHandleAutocomplete, createLoginFlow } from '../src/index'

const fetchActors = vi.fn<typeof fetch>()
const appView = 'https://appview.example/'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', fetchActors.mockReset())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each([
  ['offline', () => Promise.reject(new Error('offline'))],
  ['HTTP error', async () => Response.json({ actors: [{ handle: 'bad.example' }] }, { status: 429 })],
  ['invalid JSON', async () => new Response('{')],
  ['malformed data', async () => Response.json({ actors: 'bad' })],
] as const)('%s clears stale results without suppressing a real sign-in failure', async (_, reply) => {
  const changed = vi.fn()
  const lookup = createHandleAutocomplete(appView, changed)
  fetchActors
    .mockResolvedValueOnce(Response.json({ actors: [{ handle: 'alice.example' }] }))
    .mockImplementationOnce(reply)
  lookup.search('ali')
  await vi.advanceTimersByTimeAsync(200)
  expect(changed).toHaveBeenLastCalledWith([expect.objectContaining({ handle: 'alice.example' })])
  lookup.search('@Bob.Example')
  expect(changed).toHaveBeenLastCalledWith([])
  await vi.advanceTimersByTimeAsync(200)
  expect(changed).toHaveBeenLastCalledWith([])
  const start = vi.fn().mockRejectedValue(new Error('sign-in failed'))
  const flow = createLoginFlow({ auth: { start } })
  await flow.signIn('@Bob.Example')
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ input: 'bob.example' }))
  expect(flow.getState().error).toBe('errors.authorization')
})

test('only the latest prefix can publish results, even if the fetch implementation ignores abort', async () => {
  const changed = vi.fn()
  const lookup = createHandleAutocomplete(appView, changed)
  let respond!: (value: Response) => void
  fetchActors.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        respond = resolve
      }),
  )
  lookup.search('a')
  lookup.search('ali')
  await vi.advanceTimersByTimeAsync(200)
  expect(fetchActors).toHaveBeenCalledOnce()
  lookup.search('bob')
  expect(fetchActors.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  fetchActors.mockRejectedValueOnce(new Error('offline'))
  await vi.advanceTimersByTimeAsync(200)
  changed.mockClear()
  respond(Response.json({ actors: [{ handle: 'alice.example' }] }))
  await vi.runAllTimersAsync()
  expect(changed).not.toHaveBeenCalled()
  lookup.search('eve')
  lookup.clear()
  await vi.advanceTimersByTimeAsync(200)
  expect(fetchActors).toHaveBeenCalledTimes(2)
})
