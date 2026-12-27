# Desktop Canary source

This is the input to the Canary builder. Its placeholder Nightly identity must
be replaced in a disposable copy before packaging. Never launch or package
this directory directly. The Stable app remains in the sibling app directory.

On an approved build host, run `node scripts/desktop-canary/prepare.mjs <new-directory>`
from the repository root. Choose a new directory outside the checkout.
Run `node --test scripts/desktop-canary/*.test.mjs` from the copy with Node 24.
The copy contains the app and its pages, each with its own frozen Bun lockfile.
The build requires a separately pinned Lumen engine. Signing and notarization
run separately from compilation. An unsigned build cannot be distributed.
