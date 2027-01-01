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
that `latest-2.json` there names. Both places belong to every release.

## Windows files stay closed

Lumen for Windows is being replaced by Tuturuuu. No release offers
`lumen-windows-x64.exe` or `install.ps1`, neither at GitHub nor at our own address. When
an earlier version is put back, these two stay out as well.

**Don't publish the Worker `tuturuuu-lumen-downloads` from `main`.** The live version
answers 410 for these two files and knows the address `upgrade.json`. The Worker's code on
`main` does neither, so a normal publish would undo both.

**Don't run `publish.mjs` either** while `RELEASE_FILES` and `pointerFiles` in
`scripts/lumen-release/release-files.mjs` name these two files. It would upload them again.

## The old addresses stay at 0.7.3

**Never put a version above 0.7.3 into `latest.json` or into `releases.json` of
`lumen-latest`, not by hand either.** Mac apps before 0.7.3 read only these two. They
install a version even when the Mac's macOS is too old to open it. From 0.7.3 on the app
checks that first. So everybody has to pass through 0.7.3, and its files stay in place.

There is one exception: if 0.7.3 itself turns out bad, a fixed version takes its place. It
has to make the same check and still run on macOS 12. Only then raise `LAST_AT_OLD_ADDRESS`
in `scripts/lumen-release/release-files.mjs` to it.

| Read by | At our own address | In `lumen-latest` at GitHub |
| --- | --- | --- |
| Mac apps before 0.7.3 | `latest.json`, stays at 0.7.3 | `releases.json`, stays at 0.7.3 |
| Mac apps from 0.7.3 on | `latest-2.json` | `releases-2.json` |
| standalone programs before 0.7.3 | `latest.json`, stays at 0.7.3 | `VERSION` |
| standalone programs from 0.7.3 on | `latest-2.json` | `VERSION` |

`publish.mjs` and `downloads.upload.mjs` keep to this by themselves.

### Before publishing 0.7.3

0.7.3 follows 0.7.1: 0.7.2 was never published. **Check that 0.7.1 is what is public,** because
it is the one to go back to. All three lines have to name it:

```sh
curl -fsS https://tuturuuu.com/lumen/download/latest.json
curl -fsSL https://github.com/tutur3u/platform/releases/download/lumen-latest/releases.json | grep currentRelease
curl -fsSL https://github.com/tutur3u/platform/releases/download/lumen-latest/VERSION
```

Its signed files have to be in place at both addresses. `BEFORE` stands for it in every
command below, so run `BEFORE=0.7.1` first in each new terminal:

```sh
curl -fsS "https://tuturuuu.com/lumen/download/${BEFORE:?}/SHA256SUMS.sig"
gh release view "lumen-v${BEFORE:?}" --repo tutur3u/platform
```

The new name at GitHub can be there first, with the list of that version. No version before
0.7.3 reads it, and it names nothing that is not public already. `publish.mjs` replaces it
later. It is a public change, so the release lead has to allow it.

```sh
mkdir path/to/first
gh release download "lumen-v${BEFORE:?}" --repo tutur3u/platform --pattern releases.json --dir path/to/first
mv path/to/first/releases.json path/to/first/releases-2.json
gh release upload lumen-latest path/to/first/releases-2.json --repo tutur3u/platform
```

Then the signed 0.7.3 looks for updates and has to say that it is up to date. If it says that
the check failed, don't publish it. Our own address follows with the open step below.

### Right after publishing 0.7.3

1. The version before, installed on one Mac of ours, updates itself.
2. The new 0.7.3 looks for updates and says that it is up to date. If it says that the check
   failed, it can't read the new addresses, and nobody could be updated from it later.
3. After the open step below, 0.7.3 says the same again.

If 1 or 2 fails, go back at once. If 3 fails, put the Worker before it back: 0.7.3 then goes
on reading GitHub.

### Open step: publish the download Worker once

**Owner: Download page owner.** Do it after 0.7.3 is public and its first update inside the
app has worked, and only once the release lead has allowed the exact version. Until then
`latest-2.json` answers 404 and the download page follows `latest.json`. Both scripts refuse
every version above 0.7.3 while it is open.

1. Stop here while the rule under "Windows files stay closed" stands. Then name the way
   back: write down which version of the Worker `tuturuuu-lumen-downloads`
   is live, and how to put it back.
2. `node --test scripts/lumen-packs/worker.runtime.mjs` is green for this commit.
3. Publish the Worker as `scripts/lumen-packs/README.md` says, with `downloads`.
4. This prints 0.7.3 twice, once in the address of the disk image and once as the version:

```sh
curl -fsSI https://tuturuuu.com/lumen/download/latest/Lumen-macos-arm64.dmg | grep -i '^location:' && curl -fsS https://tuturuuu.com/lumen/download/latest-2.json
```

Then take this step off the page.

### The way back to the version before 0.7.3

**Both places have to go back,** because an app that finds nothing newer at our address asks
GitHub. Run this from the repository root, at the commit of 0.7.3. `token.json` is the token
for uploads to our storage, and `CLOUDFLARE_ACCOUNT_ID` has to be set:

```sh
node scripts/lumen-packs/downloads.upload.mjs --back "${BEFORE:?}" --write < token.json
mkdir path/to/back
gh release download "lumen-v${BEFORE:?}" --repo tutur3u/platform --pattern releases.json --dir path/to/back
gh release upload lumen-latest path/to/back/releases.json --repo tutur3u/platform --clobber
```

This is enough when only the Mac app is bad. When Lumen's engine is bad, standalone programs
and new installations have to go back too:

```sh
gh release download "lumen-v${BEFORE:?}" --repo tutur3u/platform --dir path/to/back \
  --pattern VERSION --pattern install.sh --pattern Lumen-macos-arm64.dmg
gh release upload lumen-latest path/to/back/VERSION path/to/back/install.sh \
  path/to/back/Lumen-macos-arm64.dmg --repo tutur3u/platform --clobber
```

Then check that every place that went back names that version. Copies in between can be some minutes
old, so ask again until they do:

```sh
curl -fsS https://tuturuuu.com/lumen/download/latest.json
curl -fsSL https://github.com/tutur3u/platform/releases/download/lumen-latest/releases.json | grep currentRelease
curl -fsSL https://github.com/tutur3u/platform/releases/download/lumen-latest/VERSION
```

- **Don't run `publish.mjs` or `downloads.upload.mjs` for 0.7.3 again.** Either one offers it
  again.
- The download page goes back with `latest.json` while the open step is not done. If the new
  Worker is live already, put the Worker before it back too.
- `latest-2.json`, `releases-2.json` and the files of 0.7.3 stay.
- A Mac that has 0.7.3 already, or has downloaded it, keeps it and gets the next version. If
  0.7.3 no longer opens there, it can't update itself: install the version before by hand
  from its own release. Check before publishing, with invented data, that it opens what 0.7.3 wrote.
- Nothing is offered again until a fixed version is out. It takes the place of 0.7.3 as
  described above.

## How installed copies look for a version

The installers take everything from GitHub.

Installed copies ask our own address first. They go to GitHub when it names nothing newer,
and when an address does not answer, is too slow or delivers something that fails a
check. They take all files of one attempt from one place and check them alike. Change
`latest-2.json` last, once every file of the version is in place.

| File | For |
| --- | --- |
| `Lumen-macos-arm64.dmg` | first installation on a Mac |
| `Lumen-macos-arm64.zip`, `releases.json` | updates of the installed Mac app |
| `lumen-darwin-arm64`, `lumen-linux-*` | standalone executables |
| `install.sh` | standalone installer |
| `lumen-windows-x64.exe`, `install.ps1` | built, not offered |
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
writes `latest-2.json` last. If this step is forgotten, the download page keeps giving
out the version before, without an error. At the end, check that `latest-2.json` and
`releases-2.json` of `lumen-latest` name the same version, that both places give out the
same disk image, and that `latest.json` and `releases.json` name no version above 0.7.3.

Publishing signs the checksums with the release key named by `LUMEN_RELEASE_KEY`.
Keep that key off GitHub: installed copies refuse an update without its signature,
even if someone else can change the release. Its public half is
`desktop/release-key.json`.

`release/notice.mjs` signs a notice for installed Mac apps with the same key. The app
reads it from `releases-2.json` of `lumen-latest` when it looks for updates, and an app
before 0.7.3 from `releases.json`, so sign one for each file that needs it. Both files
share one sequence of numbers, because an app ignores a number that is not higher than the
last one it kept. The notice
only names systems, an end date, a number and which of the app's own texts applies.
It is a dry run until you pass `--write`, and it uploads nothing. Every release writes
`releases-2.json` anew, so sign the notice again after publishing, with a higher number.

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
