# Tuturuuu Desktop Nightly

The Electron shell around `https://tuturuuu.com`. Its bundle ID is
`com.tuturuuu.desktop`, separate from the Flutter app in `apps/mobile`. The
package sits below `apps/desktop` so the root Bun workspace does not include
it; it has its own lockfile.

## Commands

Run these in this directory, on a host where builds are allowed.

| Command | Result |
| --- | --- |
| `bun install --frozen-lockfile` | Installs the pinned dependencies |
| `bun run test` | Runs the policy tests (Node 24, no Electron needed) |
| `bun run type-check` | Checks sources and tests |
| `bun run start` | Builds and runs the unpackaged app |
| `bun run package:mac` | Writes an unsigned `.app` under `release/` |

## Rules the shell enforces

- **Navigation** (`url-policy.ts`): only the hosts in `config.ts` render in the
  window. Other web, mail and phone links open in the system browser. Every
  other scheme is blocked. A new-window request from an embedded page of another
  origin cannot move the window or start a sign-in.
- **Sign-in** (`oauth.ts`): a Supabase OAuth start opens in the system browser
  and returns to `com.tuturuuu.desktop://login-callback`. The window then loads
  the web callback with the code. The PKCE verifier never leaves the window's
  cookies, and a callback counts only while a sign-in from this window is
  pending. `com.tuturuuu.desktop://login-callback` must be in the Supabase Auth
  redirect allowlist.
- **Deep links** (`deep-link.ts`): `com.tuturuuu.desktop://open/<path>` opens a
  page on `tuturuuu.com`. API routes and redirect-like values are refused.
- **Permissions** (`permissions.ts`): camera, microphone, screen capture and
  fullscreen on Meet pages; copying to the clipboard on any first-party page.
  Only the page's own origin may ask. Every other permission is denied,
  reading the clipboard included.
- **Updates** (`updater.ts`): off while `UPDATE_FEED_URL` is null, in
  unpackaged runs and outside macOS.

Release signing uses `packaging/entitlements.mac.plist`; without the camera and
microphone entitlements, macOS blocks both under the hardened runtime.
