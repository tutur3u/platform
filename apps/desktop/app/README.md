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

## Private macOS updates

Both installed and successor builds need the private updater. Keep all switches
off until a controlled signed Mac trial proves the full path. Use the exact
Canary app in Applications or the user's Applications folder, owned by that user
with a writable parent. The update folder must share its volume. The helper
requires system Ruby, Fiddle and macOS atomic directory exchange. It has no
network feed, signing keys or elevation step.

On the release Mac, place the approved, signed and notarized
`Tuturuuu (Canary).app` alone in a private directory. From the source root run
`node scripts/desktop-canary/private-manifest.mjs <directory> arm64`
(or `x64` for an Intel build). The writer pins the native CodeDirectory hash,
SHA-256 of the signed resource envelope and signed TuturuuuBuild. Distribute
the approved manifest with the exact app. Never regenerate it from received
bytes. On the destination use `~/Library/Application Support/Tuturuuu Canary/Updates`
and its child `incoming`, both mode 0700. Copy the app preserving links and
metadata, then publish `incoming/manifest.json` last by atomic rename. Keep
this manifest in place until the attempt finishes. Records must be regular,
single-link files owned by the user with mode 0600.

The optional `Updates/switches.json` defaults to
`{"prompt":false,"autoStage":false,"autoInstall":false}`. Automatic staging
copies a verified local offer into a private slot. Automatic installation only
uses a verified staged copy. Prompting requires confirmation even with automatic
installation enabled. A confirmed offer permits staging and installation of
that build once idle. Removing the switches file disables new attempts.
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
