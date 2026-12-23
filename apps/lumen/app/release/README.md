# Releases

The **Release Lumen** workflow in this repository builds a version from `main`.
It compiles the executables and the Mac app without credentials. A second job
signs the Mac app, sends it to Apple for notarization and verifies the result.
Each version is published in this repository as its own `lumen-vX.Y.Z` release. The
small [lumen-latest](https://github.com/tutur3u/platform/releases/tag/lumen-latest)
release names the newest version for installers and installed copies, and holds the
disk image that the download page links to. Lumen never
reads `releases/latest`, which belongs to the other products in this repository.

| File | For |
| --- | --- |
| `Lumen-macos-arm64.dmg` | first installation on a Mac |
| `Lumen-macos-arm64.zip`, `releases.json` | updates of the installed Mac app |
| `lumen-darwin-arm64`, `lumen-linux-*`, `lumen-windows-x64.exe` | standalone executables |
| `install.sh`, `install.ps1` | standalone installers |
| `VERSION`, `SHA256SUMS` | version and checksums |
| `SHA256SUMS.sig` | release signature that installed copies check before updating |

To release, raise `version` in `package.json` and add it to the changelog view.
Published versions are never replaced. Fix a problem in a new version.

Download the workflow's `lumen-release-vX.Y.Z` artifact and publish it from the
repository root, naming the commit it was built from:

```sh
node scripts/lumen-release/publish.mjs path/to/lumen-release COMMIT
```

Publishing signs the checksums with the release key named by `LUMEN_RELEASE_KEY`.
Keep that key off GitHub: installed copies refuse an update without its signature,
even if someone else can change the release. Its public half is
`desktop/release-key.json`.

The build writes one file with the licences of every package, font and program in
Lumen, and About shows it. It stops when a package states no licence, one that is
not on the list in `notices.ts`, or gives no text; `licences/` holds the texts that
packages leave out.

`licences/bun-libraries.json` has the licences of what is inside Bun itself, and the
build stops when Bun has another version than the list. For a new Bun, collect them
again at the versions its sources name: `scripts/build/deps`, the crates of
`cargo tree -p bun_runtime -e normal,no-proc-macro` for each system, the lock file in
`src/node-fallbacks`, the projects in its `LICENSE.md`, and the notices at the top of
its own files. Update `licences/bun.md`, a copy of that `LICENSE.md`, too.

To build locally with Bun 1.4.4:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck
bun run test
bun run build:release
```
