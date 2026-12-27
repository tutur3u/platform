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
