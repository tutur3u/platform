# Releases

The **Release Lumen** workflow in this repository builds a version from `main`.
It compiles the executables and the Mac app without credentials, and runs the few tests
that need a Mac. Beside that, Lumen's own tests run in four parts on Linux, and one more
job waits for the checks of that commit on `main`: tests, types, style, security and code
scan. When all of them are green, the Mac app is signed, sent to Apple for notarization
and verified.
Each version is published in this repository as its own `lumen-vX.Y.Z` release. The
small [lumen-latest](https://github.com/tutur3u/platform/releases/tag/lumen-latest)
release names the newest version for installers and installed copies. Lumen never
reads `releases/latest`, which belongs to the other products in this repository.

The same files go to `https://tuturuuu.com/lumen/download/X.Y.Z/`. The download page
links to `https://tuturuuu.com/lumen/download/latest/`, which gives out the version
that `latest.json` there names. Both places belong to every release.

The installers take everything from GitHub.

Installed copies ask `latest.json` first. They go to GitHub when it names nothing newer,
and when an address does not answer, is too slow or delivers something that fails a
check. They take all files of one attempt from one place and check them alike. Change
`latest.json` last, once every file of the version is in place.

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

When the whole run is green, download its `lumen-release-vX.Y.Z` artifact, open it and
publish it from the repository root, naming the commit and the number of the run:

```sh
gh run download RUN --name lumen-release-vX.Y.Z --dir path/to/sealed
DIGEST=$(gh api "repos/tutur3u/platform/actions/runs/RUN/artifacts?name=SHA256SUMS" \
  --jq '.artifacts[].digest')
node scripts/lumen-release/seal.mjs open path/to/sealed/lumen-release.sealed \
  PRIVATE_KEY X.Y.Z COMMIT "$DIGEST" path/to/lumen-release
node scripts/lumen-release/publish.mjs path/to/lumen-release COMMIT RUN
```

Everyone can download what a run stores, so the signed files stay closed until this
version is published. The private half of `scripts/lumen-release/release-files.pem` opens
them. Keep it off GitHub and out of messages and logs, and never use the release key for
it. Opening checks the version, the commit, the digest that GitHub reports for the run's
`SHA256SUMS`, and every file against that list.

Publishing refuses a run that is not green, lacks a job or belongs to another commit,
and files that this run did not make.

Two other workflows need less of GitHub's Macs. `scripts/lumen-release/LINUX-RELEASE.md`
and `scripts/lumen-release/OWN-MAC.md` say how to release with them.

Then copy it to our own storage. `scripts/lumen-packs/downloads.upload.mjs` takes the
published files with their signature, checks them, reads every stored file back and
writes `latest.json` last. If this step is forgotten, the download page keeps giving
out the version before, without an error. At the end, check that `latest.json` and
`lumen-latest` name the same version, and that both give out the same disk image.

Publishing signs the checksums with the release key named by `LUMEN_RELEASE_KEY`.
Keep that key off GitHub: installed copies refuse an update without its signature,
even if someone else can change the release. Its public half is
`desktop/release-key.json`.

`release/notice.mjs` signs a notice for installed Mac apps with the same key. The app
reads it from `releases.json` of `lumen-latest` when it looks for updates. The notice
only names systems, an end date, a number and which of the app's own texts applies.
It is a dry run until you pass `--write`, and it uploads nothing. Every release writes
`releases.json` anew, so sign the notice again after publishing, with a higher number.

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

The program for the Mac is made from a copy of Bun that takes no settings from variables
meant for Bun. `engine.ts` holds the table of what differs, and the build stops when Bun
has another version than the table. For a new Bun, `bun tools/engine-places.ts` prints a
new one on a Mac. A build on another system takes the Bun for the Mac from Bun's cache
(`bun-darwin-aarch64-v1.4.4`), and stops if it is not there.

To build locally with Bun 1.4.4:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run typecheck
bun run test
bun run build:release
```
