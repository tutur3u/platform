# Signing Tuturuuu (Nightly)

`.github/workflows/desktop-preview-release.yaml` builds one approved commit of
main for Apple silicon, signs and notarizes it, and reads the result back on
another Mac. It publishes nothing. An app leaves a Mac only encrypted, and
GitHub deletes it after a day.

It refuses every run until `policy.json` holds both engine checksums and
`enabled` is `true`, and every signing job on main holds the shared lock below.

## One build

1. Pick a commit on main, at most 7 days old, that already has this workflow
   unchanged. Secret scan, Type Check, Oxc and the unit tests must be green on
   exactly that commit.
2. Add `approvals/BUILD.json` to main through its own reviewed pull request.
   `BUILD` is YYMMDDNN, of today or yesterday in Vietnam, and higher than every
   number used before. In a checkout of the chosen commit, this prints the part
   about "What's new", and the exact words for the reviewers to read:

   ```bash
   node scripts/desktop-nightly-release/news.mjs 27010701 2027-01-07T01:00:00Z
   ```

   Its `news` goes into the approval. Keep its `history` for step 7.

   ```json
   {
     "schema": 1,
     "kind": "nightly-sign",
     "app": "com.tuturuuu.desktop.nightly",
     "architecture": "arm64",
     "source_sha": "all 40 characters",
     "source_tree": "all 40 characters",
     "build": "27010701",
     "sign": true,
     "publish": false,
     "news": {
       "version": "1.1.27010701",
       "at": "2027-01-07T01:00:00Z",
       "ids": ["the-first-change", "the-second-change"],
       "sha256": "of the exact words"
     },
     "reviews": [
       { "reviewer": "who", "source_sha": "the same", "result": "yes" }
     ],
     "valid_from": "2027-01-07T01:00:00Z",
     "until": "2027-01-08T01:00:00Z"
   }
   ```

3. Start the workflow on main with the commit and the build number. A number
   works once, also after a failure. The next try takes the next number.
4. The run ends with one encrypted file, `Nightly.zip.age`. It holds a tar with
   `Nightly.zip` and `Nightly.dmg`, both notarized. The run prints the checksums
   of the zip and of the encrypted file.
5. After a green run, start `desktop-nightly-chat.yaml` on main with the number of
   the run and both checksums from its summary. It opens the finished app on Macs
   that never had it and on Macs that had the version before. Its chat has to come,
   answer a question and still be there after a new start. Offer no build without
   this green check.
6. Then make the public folder, from a checkout of the main
   commit that the run used: `prepare` in `scripts/lumen-packs/README.md`. The
   check in it refuses a build that `history/` already has, and the encrypted file
   is gone after a day.
7. Then add the `history` of step 2 to main as `history/BUILD.json`. The next
   build stops without it.

## The version

A Nightly is `1.1.BUILD`, whatever the source calls itself. So each one is newer
than the one before, which the updater and the website need. `LINE` in
`contract.mjs` holds the first part and may only go up.

## What's new

The words come from `apps/desktop/app/src/shared/news/changes.ts` of the approved
commit, where they were written with the change. A build tells every entry
without `channels`, or with `nightly` among them, that no file in `history/` has.
The build job stops, and names the entry, if:

- an approved entry is missing or not new, a new one was not approved, or nothing
  is new
- an entry lacks a language, repeats words that were told, or names an unknown app
- a `picture` is more than a plain name, or its entry has no `headline` or no
  `shows`. Nightly has no files of pictures, so the page shows the text as a line
- a text holds a tag of HTML, a picture or a hidden character. The page would drop
  them. Other Markdown is fine, because the page shows it safely.

The signing job runs no file of that commit. It reads the words from the finished
app and compares them with the checksum in the approval.

## Used numbers

`history/` on main is the lasting record. The runs that GitHub still lists add
the numbers of failed ones. So a deleted run blocks nothing, but the number of a
failed run is then free again: don't delete a run before its `history` file is on
main, and don't use a number twice. Starting a finished run again signs nothing,
and its build still has to be in `history/`.

A signed build that is never published goes into `KEPT_BACK` in `approval.mjs`
with the id of its run, and never into `history/`. Its number stays used, and the
next build tells its news.

A start by another person, or with a number of another day, is refused and uses
no number. A wrong number of today by the right person does count: with 27010799
the next one is tomorrow's.

## The engine

`policy.json` pins the engine itself and the encrypted file that holds it. That
file is one line of JSON with `commit`, `target`, `size` and `sha256`, then the
program, encrypted with `age` for `scripts/desktop-canary/signing.agepub`.

The app opens its chat only if the running engine has the contract and the format
that the app was built for. This engine names no version. The one in `policy.json`
comes from its package, and whoever reviews a new pin compares the two with
`git show <commit>:apps/lumen/app/package.json`. The signing job compares the bytes
with the checksum, and the check of the chat asks the running engine for its
contract and format.

The engine comes in when the app is signed, so `build.sh` writes its licences and
source links into the app before. `licences.mjs` takes the texts from
`scripts/desktop-canary`, where they were written for exactly one engine. The
signing job refuses an app without them, and any other engine: a new one needs its
own texts first.

The secret `NIGHTLY_ENGINE_URL` of the environment `desktop-beta` is the HTTPS
address of exactly that file. A repository administrator sets it on the release
authority's word, after the engine was approved and the file uploaded, and before
the pull request that fills in `policy.json`. A new engine means another file,
another address and new pins. Nightly can take the encrypted file of Canary, which
has the same form and the same recipient. Without the secret, the run stops before
the certificate.

## The lock

Every job with the Developer ID certificate runs in the concurrency group
`desktop-developer-id` with `queue: max`: one signs, up to 100 wait, and none is
thrown away. GitHub lets them in by the time each began to wait, and does not
promise that order.

An approval can end while its job waits. So the signing job reads everything
again when it starts, before the certificate, and after Apple's answer.

A new workflow with the certificate has to be added to `signers` in
`approval.mjs` and to `SIGNERS` in `scripts/desktop-dev/approval.mjs`. The tests
of both compare the list with the workflows.

## What runs where

The build job runs code of the commit and has no credentials and no shared cache;
`build.sh` calls the app's own build directly for that reason. The signing and
the reading job run scripts of main only and never start the app.

The reading job uses the environment `desktop-stable-check` and its key, because
that key only opens finished apps for a check, and the job has no certificate. The
same key also opens Stable's sealed results. Keys of its own would need a new
environment, a new pair of keys and a second public key file.
