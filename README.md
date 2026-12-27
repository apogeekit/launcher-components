# @apogeekit/launcher-components

AT Protocol sign-in and hosted signup for web and React Native. Bring your own controls and auth adapter. The root import loads no DOM, CSS or OAuth SDK.

## Quick start

Use the Git sources for these examples. The npm alpha predates this API.

```sh
npm install github:apogeekit/launcher-components @apogeekit/pds-registry@github:apogeekit/pds-registry
```

```ts
// login.ts
import { createLoginFlow, type AuthAdapter } from '@apogeekit/launcher-components'
import { providers } from '@apogeekit/pds-registry'

export function createAccountFlow<T>(auth: AuthAdapter<T>) {
  return createLoginFlow({
    auth,
    handleOnly: true,
    providers,
    allowCustomService: 'origin',
  })
}
```

For sign-in alone, skip the registry and use `createLoginFlow({ auth })`.

- **Sign in** with `flow.signIn(handle)`. A leading `@` is optional. DIDs work unless you set `handleOnly`. Your adapter discovers accounts on any host.
- **Create an account** with `flow.showProviders()`. Display name, service domain and region from `flow.providers`. Pass the selected ID to `flow.signUp(id)`.
- **Use another host** with `flow.signUpCustom(address)`. In `'origin'` mode the domain follows handle syntax, with optional `https://` and port. Use `true` for broader HTTPS service URLs including paths. Custom signup is off by default and incompatible with `providerAllowlist`.

## Optional signup recommendations

Pass this function as `resolveProviders` alongside the full local directory. Use your API’s absolute URL on native.

```ts
async function resolveProviders(signal: AbortSignal) {
  const response = await fetch('/api/account-hosts', { signal })
  if (!response.ok) throw new Error('Recommendations unavailable')
  return response.json() // e.g. { region: 'Europe', ids: ['eurosky', 'bluesky'] }
}
```

Your backend can [rank available hosts](https://github.com/apogeekit/pds-registry#regional-signup-suggestions) using a trusted IP-derived country code. Return all eligible IDs in order. No device location permission or external IP lookup is needed.

Call `flow.showProviders()` before signup. While `providerStatus` is `'loading'`, keep Back available. Then render `flow.providers` in order. The optional `providerRegion` is a broad hint. A failed lookup or four-second timeout keeps the last list, initially the local directory. An empty list stays empty. Custom signup remains open to other hosts. It cannot re-enable a disabled or excluded hostname by changing the port or path.

## React and React Native

Pass one flow to your controls. Keep styling and input drafts in your app.

```ts
import { useSyncExternalStore } from 'react'
import type { LoginFlow } from '@apogeekit/launcher-components'

export function useLoginState<T>(flow: LoginFlow<T>) {
  return useSyncExternalStore(flow.subscribe, flow.getState, flow.getState)
}
```

Render from `view`, `busy`, `error` and `attempt`. For a native text input, use `onSubmitEditing={({ nativeEvent }) => flow.signIn(nativeEvent.text)}`.

Your `auth.start(request)` receives the intent, normalized input, optional provider and abort signal. Return a verified result or resolve without a value for a redirect. The native app owns the system browser, deep links and cold starts.

## Optional handle suggestions

```ts
import { createHandleAutocomplete } from '@apogeekit/launcher-components'

const lookup = createHandleAutocomplete(appViewUrl, setSuggestions)
lookup.search(text) // on input
lookup.clear() // on selection, blur, submit or unmount
```

Keep one lookup per field. Your chosen AppView receives typed prefixes. A failed lookup silently clears suggestions. Always allow full handle submission through `flow.signIn()` and display its errors separately.

## Browser

For browser-owned OAuth, install `@atproto/oauth-client-browser` and supply a configured client. For server-owned sessions, use your backend adapter instead.

```ts
import type { BrowserOAuthClient } from '@atproto/oauth-client-browser'
import { mountLogin } from '@apogeekit/launcher-components/dom'
import { createBrowserOAuthAdapter } from '@apogeekit/launcher-components/oauth'
import { createAccountFlow } from './login'

export function mount(root: HTMLElement, client: BrowserOAuthClient) {
  const flow = createAccountFlow(createBrowserOAuthAdapter(client))
  const unmount = mountLogin(root, flow)
  return { flow, unmount }
}
```

`mountLogin`, `openLoginDialog` and `renderProviderPicker` include default CSS. Pass CSS text as `stylesheet` to replace it or `false` to style `data-part` yourself. Pass `appViewUrl` for the same optional suggestions. Avatar requests may carry cookies.

## Return and recovery

If your adapter implements `finish`, bind `request.onReturn` to that specific browser session in `start`. Call it with the matching return parameters. Cancelled or superseded callbacks are ignored. On a fresh callback page or cold start, call `flow.finish()` once. The session owner must verify every return.

Read `flow.getState().result` on completion. Identify accounts by verified DID even if handle lookup fails. Unmount the UI and call `flow.destroy()` on teardown.

**Migration** — Custom signup now respects disabled hosts in the supplied directory. Use scoped imports and a current registry. Drop invite-only entries, retired allowlist IDs, `requiresInvite` and picker `invite` state. Back follows the route into the picker. Cancellation via `flow.cancel()` or `throw new LauncherError('errors.cancelled')` restores the form with a status. `flow.retry()` returns to a form without replaying a callback.

Develop with Node 24.11+ and `npm ci && npm run check`. Run `npm run dev` for the simulated browser example.
