# Tuturuuu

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
| `bun run verify` | Runs both, then compiles the app |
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
  redirect allowlist. While `BROWSER_SIGN_IN_READY` is false, the app explains
  this and points to email and password, which work inside the window.
- **Deep links** (`deep-link.ts`): `com.tuturuuu.desktop://open/<path>` opens a
  page on `tuturuuu.com`. API and sign-in routes and redirect-like values are refused.
- **Permissions** (`permissions.ts`, `session.ts`): camera, microphone and
  fullscreen on Meet pages. Camera and microphone open only for the page in
  front; a Meet page that is still loading waits until it is shown. Screen sharing is off, and the app says so when Meet asks for it; copying to the clipboard on any first-party page.
  Only the page's own origin may ask. Every other permission is denied,
  reading the clipboard included.
- **Open apps** (`kept-apps.ts`, `web-page.ts`): each web app visited keeps its
  own page behind the one in front, so returning to it needs no load. All open
  apps together may use a sixth of the computer's memory; above that, the one
  used longest ago closes, unless it holds unsaved text. The app remembers where
  it was and its last look, in memory only, and shows that look at once while it
  loads again. A new app comes to the front once its page stops changing. A kept
  page is shown only while the sign-in it was loaded with is still the current
  one: `sign-in-watch.ts` follows the sign-in cookie, and signing out, another
  account or another workspace closes every page behind the front one and
  forgets the last looks. The same person is asked first about unsaved text in
  such a page; staying brings it back to the front. Meet never stays open behind
  another app, also when it is left before it has drawn. A page loading out of
  sight never takes the keyboard.
- **Loading ahead** (`kept-apps.ts`, `app-place.ts`, `app-use.ts`): once the
  first page has drawn, the apps of the bar load behind it, the most used first,
  four at a time, while memory lasts and nobody is in a call. An app without a
  button there never does, not even under the pointer. Such a page stays
  hidden, also for the web app itself, until it is chosen. `mayLoadAhead` lists
  which apps may do this: loading must change nothing that anyone would notice,
  so Meet and Tasks in a team never do. Home, Calendar, Contacts, Mail and
  personal Tasks set something up at the first visit, so they load ahead only
  after one; Chat too, whose page marks messages as read only while it is
  visible. A page loading ahead is hidden before its first request, silent
  until it is chosen, and never one that was in front before. Chromium gives a
  hidden page no drawing callbacks, and React needs one to show its content, so
  a timer stands in until the page is first seen (`preload.cts`). `app-use.json`
  counts visits per workspace, with a one-way mark of the person; signing out
  and another person delete it.
- **Local network** (`local-network.ts`, `webrtc-guard.cts`): our web pages
  reach public addresses only, so macOS doesn't ask for access to the local
  network. Requests of pages, frames and workers are checked by their address,
  and a name also by where it leads. A public address counts as local while this
  Mac is in the same network, which is how most IPv6 networks at home work.
  Calls use the public interface. A guard in the page keeps only Meet's servers
  at Cloudflare and drops local addresses of the other side; it asks the main
  process which networks this Mac is on. Chromium's own search for devices
  nearby (Bonjour) is off, because it starts with a page's first call and makes
  macOS ask. This covers ordinary pages, not hostile code. Three ways are not
  checked: WebTransport in a frame or worker, a WebSocket in a shared or service
  worker, and call servers named in a frame.
- **App bar** (`app-bar.ts`, `bar-view.ts`, `bar.cts`): the column of apps on
  the left belongs to the app, so no page load moves it. Its page has no script,
  no network and its own session in memory. It can name one app from a fixed
  list; the main process makes the address. Sign-in pages hide it. It holds
  Home, Tasks, Calendar, Lumen and "All apps" (`PINNED_APPS`). The other apps
  open from the Go menu, "All apps" or a link, and then nothing is marked.
- **About** (`menu.ts`): the app's menu shows the version, the build, the
  channel and the version of Lumen's engine.
- **Page messages** (`preload.cts`): the page's isolated side reports that it
  has drawn, with its background colour. The web app cannot reach this.
- **This Mac** (`main/this-mac/`, `page/`, `assets/this-mac/`): Home, Tasks and
  Calendar without an account or a network. Until someone signs in, the app
  opens no website; a server app asks first.
  - *Where it is kept:* one encrypted SQLite file per planner below `This Mac/`
    in the data folder. Its key is sealed by the Keychain. The first entry makes
    it; looking around writes nothing. Signing in or out never touches it.
  - *When it opens:* only in the released app, with our signature, without any
    argument and without variables that begin with `NODE_`, `ELECTRON_` or `DYLD_`
    (`gate.ts`). One switch would let another program read everything. So the
    release test sees only the page that says so. The app looks once, and all who
    ask share that answer (`this-mac.ts`): a second look would find the database
    locked.
  - *Its pages* live at `tuturuuu-app://this-mac`, in a session of their own
    without a way out. They may load a fixed list of files, and only their main
    frame may call the app (`calls.ts`). Websites have none of these calls.
  - *Damage:* nothing is overwritten or deleted by itself. Every state of the
    disk has its page with a way on (`desk.ts`), and daily and weekly copies are
    kept beside the database.
- **Runs from source** use a data folder and a keychain entry of their own
  (`dataName` in `config.ts`), never those of the released app.
- **Updates** (`updater.ts`): only from
  `tuturuuu.com/desktop/download/`, at launch and every hour. A downloaded update is
  installed when the app quits. Off while `UPDATE_FEED_URL` is null, in
  unpackaged runs and outside macOS. macOS checks each update against the
  running app's signature, and older versions are refused.

## Release

`.github/workflows/desktop-nightly-release.yaml` builds, signs, notarizes and
tests one commit of `main`; `scripts/desktop-nightly/` holds its steps. Raise
`version` in `package.json` first. The workflow keeps the files as an artifact
and publishes nothing. `contents.mjs` lists what the app may hold: our files in
the archive, and beside it only the program of the encrypted database.

While packing, `packaging/compiled-code.mjs` changes one name inside Electron, so
that nobody can hand the app compiled code through `NODE_COMPILE_CACHE`. If an
update of Electron moves that name, the build stops; look at the new program then.

Release signing uses `packaging/entitlements.mac.plist`; without the camera and
microphone entitlements, macOS blocks both under the hardened runtime.
