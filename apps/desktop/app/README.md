# Desktop source

Canary and Nightly share this source. Build each distribution in a disposable
copy. The app identifier, data directory, keychain name, protocol and update
feed belong to the build. Runtime flags cannot change them.

Manual public jobs in `desktop-nightly-release.yaml` require the public
version as well as the main commit. They restore a pinned Stable tree and
verify its version before numbering. Keep the identity fixtures in
`scripts/desktop-nightly/stable-inputs` byte-identical to that tree.
Public fixes require a reviewed pin change. Remove this bridge and its
fixtures when the public build takes its input from this shared source.

On an approved build host, run `node scripts/desktop-canary/prepare.mjs <new-directory>`
from the repository root. Choose a new directory outside the checkout.
Run `node --test scripts/desktop-canary/*.test.mjs` from the copy with Node 24.
The copy contains the app and its pages, each with its own frozen Bun lockfile.
The build requires a separately pinned Lumen engine. Signing and notarization
run separately from compilation. An unsigned build cannot be distributed.

## The Lumen engine

The same engine file can serve every channel. It allows background work only for
the exact start value `LUMEN_BACKGROUND=1`, which only Dev gives. Build it on an
Apple silicon build host from a clean checkout of the commit to be pinned, with
Bun 1.4.4 (revision `38afee6c8`). In `apps/lumen/app` run:

```sh
bun install --frozen-lockfile --ignore-scripts
bun release/service.ts lumen-darwin-arm64
EXPECTED_SOURCE_COMMIT=$(git rev-parse HEAD) bun test release/service.test.ts
shasum -a 256 dist/service/lumen-darwin-arm64
codesign -dvvv dist/service/lumen-darwin-arm64 2>&1 | grep CDHash=
stat -f %z dist/service/lumen-darwin-arm64
```

The build refuses a changed checkout and never overwrites a program. Its record,
`dist/service/lumen-darwin-arm64.json`, names the commit, size and checksum.

LM Studio can hand its work to a linked computer. In this app background work goes
to LM Studio only while LM Studio says, right before each request, that its link is
off. A link that is on or not known sends nothing, in every project, and Settings,
Models says why. There is no question that allows it.

`src/shared/libraries.ts` lists what each packed engine is made of. Canary's pin
is in `scripts/desktop-canary/ci-pin.mjs`. It also names the encrypted build of
the same engine, so both change together.

## Private macOS updates

Both installed and successor builds need the private updater. Keep all switches
off until a controlled signed Mac trial proves the full path. Use the exact
Canary app in Applications or the user's Applications folder, owned by that user
with a writable parent. The update folder must share its volume. The helper
requires system Ruby, Fiddle, Git, SSH and macOS atomic directory exchange.
The Apple silicon receiver needs a provisioned signed build, a read-only
repository key and a separate device decryption identity in Keychain. Never
provision a signing key on the device. Without a configured feed the receiver
is inactive. Use an assisted install to move from an inbox-only build.

The optional `Updates/switches.json` defaults to
`{"autoDownload":false,"prompt":false,"autoStage":false,"autoInstall":false}`.
All four values must be booleans. Configure them in the Canary Updates menu.
Downloading verifies and decrypts a signed offer into a private cache.
Preparation stages a local candidate. Installation waits for idle time and
rechecks the feed. Prompting requires confirmation even when automatic
installation is enabled. Removing the switches file disables new attempts.
Matching planner and engine formats are required for rollback.

Check the app and engine signatures, Gatekeeper, protected drafts, active answers
and Computer Use with disposable profiles. Exercise partial delivery, revoked
settings, failed launch and missing receipt as well as success. The slot
`stage-<cdHash>` retains the previous app on success and the candidate on
rollback. An `attempted` record prevents automatic retries. The new app must
confirm its build, identity and responsive planner within 90 seconds. A timeout
restores the previous bundle without forcing a running process to quit. If a
process is still open, close it normally before opening the restored app.
Retain both copies and verify the live signed build after any interruption.
