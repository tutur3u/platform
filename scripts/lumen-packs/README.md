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

| Path | Changes |
| --- | --- |
| `<X.Y.Z>/<file>`, the 12 files of a release | never |
| `latest.json`, exactly `{"version":"X.Y.Z"}` | with each release |
| `latest/Lumen-macos-arm64.dmg`, a redirect to that version | with each release |

Download all 12 files of a published GitHub release to an empty folder first.

```sh
node scripts/lumen-packs/downloads.upload.mjs <folder> <X.Y.Z>
node scripts/lumen-packs/downloads.upload.mjs <folder> <X.Y.Z> --write < token.json
node scripts/lumen-packs/build.mjs downloads <new folder>
```

The upload checks `SHA256SUMS.sig` against the key that installed copies trust,
and every file against `SHA256SUMS`. It writes `latest.json` last and never goes
to a lower version, so a bad release is fixed by a higher one. The route is
`tuturuuu.com/lumen/download/*`.

## Test

```sh
node --test scripts/lumen-packs/*.test.mjs
node --test scripts/lumen-packs/worker.runtime.mjs   # in workerd, 100 MB file
```
