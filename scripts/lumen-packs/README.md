# Lumen demo pack downloads

`https://tuturuuu.com/lumen/packs/` serves the demo packs that Lumen can open.
The files are in the R2 bucket `tuturuuu-lumen-packs`, which has no public
address of its own. The Worker `tuturuuu-lumen-packs` only reads from it.

| Path | Changes |
| --- | --- |
| `<pack>/<version>/<sha256>.zip` and `.webp` | never |
| `catalogue/<number>.json` and `catalogue/<number>.json.sig` | never |
| `catalogue/latest.json`, exactly `{"number": N}` | with each release |

Any other path is 404. GET and HEAD work, with single ranges and `If-Range`.
Objects that never change are stored under `fixed/`, where an indefinite bucket
lock refuses to replace or delete them. `latest.json` is stored under
`current/`. It is not signed, so Lumen checks the signature of the catalogue it
names and refuses a lower number than it has seen before.

## Publish files

Put the files in a folder with the paths above. List the checked files as
`<sha256>  <path>`, one per line. The folder and the list must match exactly.

```sh
node scripts/lumen-packs/upload.mjs <folder> <list>          # shows the plan
node scripts/lumen-packs/upload.mjs <folder> <list> --write < token.json
```

The token needs `Workers R2 Storage Bucket Item Write` for this one bucket and
is read from standard input as `{"id": "...", "value": "..."}`. Set
`CLOUDFLARE_ACCOUNT_ID`. The upload checks every name and hash, refuses to
replace a published file, reads each file back, and writes `latest.json` last.
Running it again after an interruption finishes the same release.

## Publish the Worker

```sh
node scripts/lumen-packs/build.mjs packs <new folder>
cd <new folder>
cf deploy --prebuilt --mode production --no-provision
```

The route `tuturuuu.com/lumen/packs/*` is set on the zone and is not part of the
build. Check after each deployment that it is still there.

## Lumen's own releases

`https://tuturuuu.com/lumen/download/` serves the signed release files of Lumen
from a second bucket and Worker, both called `tuturuuu-lumen-downloads`. They
answer in the same way as the packs.

**Don't publish this Worker from `main` yet.** The live version closes the Windows files
and knows the address `upgrade.json`; the Worker's code on `main` does neither. See
"Windows files stay closed" in `apps/lumen/app/release/README.md`.

| Path | Changes |
| --- | --- |
| `<X.Y.Z>/<file>`, the 12 files of a release | never |
| `latest-2.json`, exactly `{"version":"X.Y.Z"}` | with each release |
| `latest.json`, the same for copies before 0.7.3 | never again after 0.7.3 |
| `latest/Lumen-macos-arm64.dmg`, a redirect to that version | with each release |

Download all 12 files of a published GitHub release to an empty folder first.

```sh
node scripts/lumen-packs/downloads.upload.mjs <folder> <X.Y.Z>
node scripts/lumen-packs/downloads.upload.mjs <folder> <X.Y.Z> --write < token.json
node scripts/lumen-packs/build.mjs downloads <new folder>
```

The upload checks `SHA256SUMS.sig` against the key that installed copies trust,
and every file against `SHA256SUMS`. It writes `latest-2.json` last and never goes
to a lower version, so a bad release is fixed by a higher one. **Nothing above 0.7.3
ever goes into `latest.json`:** `apps/lumen/app/release/README.md` says why. The route is
`tuturuuu.com/lumen/download/*`.

## Tuturuuu for Mac

`https://tuturuuu.com/desktop/download/` serves the signed Tuturuuu app for Macs
with an Apple chip from a third bucket and Worker, both called
`tuturuuu-desktop-downloads`. No answer is a redirect.

| Path | Changes |
| --- | --- |
| `<X.Y.Z>/<file>`, the disk image and the zip | never |
| `latest/<file>`, the same files of the newest version | with each release |
| `latest/releases.json`, the list of updates that installed copies read | with each release |
| `latest.json`: `version`, `build`, `published`, `name`, `app`, `processor`, `macos`, and `name`, `size` and `sha256` of both `files` | with each release |

While no version is public, `latest.json` is `{"version":null}` and `latest/`
answers 404 with a sentence that says so. While there is no list of updates, its
address answers 404. `latest.json` is not signed. A program that installs the app
must take size and SHA-256 from something signed, and check the app's own
signature.

Take the four files of a signed run into an empty folder, and check them on a Mac
with `scripts/desktop-nightly/verify.mjs`. The upload needs macOS and the SHA-256
of the `SHA256SUMS` that was checked and allowed.

```sh
node scripts/lumen-packs/desktop.upload.mjs <folder> <sha256>    # shows the plan
node scripts/lumen-packs/desktop.upload.mjs <folder> <sha256> --write files < token.json
node scripts/lumen-packs/desktop.upload.mjs <folder> <sha256> --write feed < token.json
node scripts/lumen-packs/desktop.upload.mjs <folder> <sha256> --write latest < token.json
node scripts/lumen-packs/build.mjs desktop <new folder>
```

The upload compares every file with `SHA256SUMS` and the feed with the zip. The app
in the zip must be `Tuturuuu` with the ID `com.tuturuuu.desktop` and this version:
Tuturuuu (Nightly) is never published here. The zip must hold nothing but the app,
and no hidden `._` entries, because Lumen unpacks it with `tar`. The three steps
are separate, and each refuses to run before the one in front of it:

- `files`: anybody who knows the version can download it, and it can't be replaced.
  A fault found later needs a higher version.
- `feed`: installed copies update to it by themselves.
- `latest`: everybody is offered it.

`feed` and `latest` never go to a lower version. Older versions stay
reachable. The route is `tuturuuu.com/desktop/download/*` and nothing wider:
`/desktop` and `/desktop/lab` belong to the website and the app.

The files are `Tuturuuu-macos-arm64.dmg` and `Tuturuuu-macos-arm64.zip`, whatever
the build calls them. Installed copies of Lumen hold the address of the zip, so
these names never change.

## Test

```sh
node --test scripts/lumen-packs/*.test.mjs
node --test scripts/lumen-packs/worker.runtime.mjs   # in workerd, 100 MB file
```

## Nightly downloads

The separate `nightly` build target reads only the `NIGHTLY` binding. Its routes
are the exact `tuturuuu.com/desktop/nightly` address and
`tuturuuu.com/desktop/nightly/*`. Building the Worker does not attach either
route. Leave the Stable routes and both retired preview feeds untouched.

The Worker has no page of its own. `/desktop/nightly/` and `/desktop/nightly/vi/`,
with or without the last slash, answer 302 to the Nightly tab of the website's
download page in that language. Listings and files never redirect, because the
app and that tab refuse redirects there.

Versioned Nightly files use `fixed/<version>/Tuturuuu-Nightly-macos-arm64`
with a `.dmg` or `.zip` extension. Protect the fixed prefix against replacement.
The updater reads `latest/releases.json` from `current/releases.json`. The
download listing reads `latest.json` from `current/latest.json`. Neither
pointer is cached. Missing pointers return 404.

Before activation, rehearse withdrawal in an isolated bucket with the runtime
test below. Remove the update offer first and the listing second. Check GET
and HEAD for both missing pointers, the immutable file and the unchanged
Stable addresses. Withdrawal stops new offers. It cannot recall an update
already downloaded. Keep the prior route configuration and Worker version
available for a route rollback.

```sh
node --test scripts/lumen-packs/nightly.test.mjs
node --test scripts/lumen-packs/worker.runtime.mjs
```

## Canary downloads

The separate `canary` build target reads only the `CANARY` binding. Its route is
`tuturuuu.com/desktop/canary/*`. Building the Worker does not attach it.

Every request needs the person's own access token in `Authorization: Bearer`. The
Worker asks the website at `/api/v1/desktop/canary-access` each time, with that
token and nothing else, and keeps no answer. Continuing a broken download is a new
request. A file that is already on its way is not cut off when access ends.

| Answer | Meaning |
| --- | --- |
| 200, 206, 304 | The website said yes to this request |
| 401 | Nobody is signed in, or the second step is missing |
| 403 | This account has no access. The answer gives no reason |
| 404 | Not an address of Canary, or a file that is missing |
| 503 | No decision, so the app keeps what it knew before |

Answers never redirect and are never cached. The listing is
`latest/releases.json`, from `current/releases.json`. Versioned files use
`fixed/<version>/Tuturuuu-Canary-macos-arm64.zip`.

```sh
node --test scripts/lumen-packs/canary.test.mjs
```

## Publish a Nightly

The signing run leaves one encrypted file, described in
`scripts/desktop-nightly-release/README.md`. On a Mac, open it into an empty
folder, so that it holds `Nightly.zip` and `Nightly.dmg`. Then make the public
folder. The checksum is the one of the zip that the run printed. `prepare` first
checks both files as the run did, with `sign.mjs verify`: signature, Apple's
ticket, and the same app in both. It prints the SHA-256 of the new `SHA256SUMS`,
which every later step needs. Take that value from nowhere else, and compare the
zip's checksum in `latest.json` with the run's summary.

Run `prepare` from a checkout of the main commit that the signing run used, before
`history/BUILD.json` is in it. The check refuses a build that is already in the
history:

```sh
node scripts/lumen-packs/nightly.upload.mjs prepare <folder> <sha256 of the zip> <new folder>
node scripts/lumen-packs/nightly.upload.mjs plan <new folder> <sha256>
node scripts/lumen-packs/nightly.upload.mjs files <new folder> <sha256> < token.json
node scripts/lumen-packs/nightly.upload.mjs feed <new folder> <sha256> < token.json
node scripts/lumen-packs/nightly.upload.mjs latest <new folder> <sha256> < token.json
```

One person publishes at a time. `files`, `feed` and `latest` mean the same as for
Stable, and while a list is there, none goes back to a lower version. `withdraw`
takes the update offer away first and the listing second, and leaves a list that
names another version alone. It changes no file and no installed copy. Once a
list is gone, nothing stops an older version from being offered again, so repair
is always a higher version. Keep the public folder: `withdraw` needs it, and the
run's encrypted file is gone after a day.

The app links to the source of its libraries under its own version, below
`/desktop/download/`. Before a Nightly is public, add its version to `LIBRARIES`
in `desktop.mjs` if it has the same engine and Electron as a version there, and
deploy the `desktop` Worker. Otherwise publish its own source first.

The tool knows one bucket, `tuturuuu-desktop-nightly`. Each step reads both lists
there first and stops if one belongs to another app. The token must reach that
bucket alone. The app in the zip must be `Tuturuuu (Nightly)`, its version must
end in its build number, and `latest.json` names the commit of the approval on
main.
