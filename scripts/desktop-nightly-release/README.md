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
   answer a question and still be there after a new start. A made-up key that the
   version before has saved has to be found, and one that the finished app has
   saved, after a new start. Both are then removed in the app's own way and have to
   stay gone after one more start. The summary says how the older key was saved.
   Offer no build without this green check.
6. Then make the public folder, from a checkout of the main
   commit that the run used: `prepare` in `scripts/lumen-packs/README.md`. The
   check in it refuses a build that `history/` already has, and the encrypted file
   is gone after a day.
7. Then add the `history` of step 2 to main as `history/BUILD.json`. The next
   build stops without it.
8. Once the list of updates is public, and before `latest.json` is, start
   `desktop-nightly-installed-update.yaml` on main with `nightly`, the version and
   both checksums. The version that people have has to update itself on two Macs,
   from the menu and by quitting, and its task, a made-up key and the chat have to
   be there. The log names the step that stopped. `FAIL`: withdraw the version at
   once. `NOT TESTED`, or no word at all, before `the new version takes its place`
   has passed: the check got stuck, so run it again. After that: look at the pictures
   at once, and withdraw the version unless they show that only the check got
   stuck. The same workflow with `stable` and its public version shows beforehand
   that the check itself works. Each run uploads its pictures encrypted, for 3
   days.

## Without a file of its own

`standing.json` can let a build in that has no file in `approvals/`. It is off.
Once on, it holds for 14 days at most, and only a reviewed change renews it. A
file in `approvals/` always comes first. `stop.json` and `policy.json` stop both
ways.

The signer then proves all of this by itself, in the first job, before the first
secret, before the certificate and after Apple's answer. It trusts no answer of
another job. Anything missing or unclear refuses the build.

| Proof | Where |
| --- | --- |
| On main's own line, newer than every Nightly that was offered, also one that was taken back | `shipped.mjs` |
| An independent reader's mark on every change since the Nightly that people have: in what the app takes in, up to its commit, and in what releases it, up to the commit that runs | `marks.mjs` |
| The same mark with a yes for security, if a change touches the release itself, the packaging, an update, a key or the start of the engine | `SENSITIVE` in `shipped.mjs` |
| The required checks and Main Fast Checks are green on exactly this commit, and the last daily look at the security findings is green and at most 30 hours old | `standing.mjs` |
| Canary offered this commit, for at least 6 hours as its newest, and did not take it back. This says the same commit, not the same files | `../desktop-line/canary.mjs` |
| A higher number than all before, one signed build a day, at most three tries | `approval.mjs`, `standing.mjs` |
| The same signing files in the commit, on main and in the run | `approval.mjs` |

`marks.mjs` finds no mark yet, because nothing that an author can set may count.
`offers.mjs` has no address yet. So turning `standing.json` on signs nothing until
both are there.

Nobody approves the words as a whole. Each was read with its change. The build
tells what is new, and the signer checks in the finished app that the words are
new, in both languages and of this day.

`next.mjs` prints the commit and the number to start with, or why there is none.
A wrong answer only costs a refused start.

Once the offers are public, a finished build that is not among them counts as
used and never offered. It then needs no file in `history/` and no entry in
`KEPT_BACK`, and the next build tells its news. Until then both stay as below.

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

## Daily admission and publication contracts

The daily policy template has standing approval disabled. An enabled policy
requires separate reviewed files for signing and publishing. Each names its own
pull request, approver, input digests, start and expiry. The 14-day ceiling does
not extend a shorter decision. The approval reader checks the reviewed file
bytes and an independent review on the merged pull request. Separate exact-source
check and Findings register evidence, written risk acceptance where applicable,
and the original review of each selected news entry are required. The privileged
job reads `stop.json` at the point of use. An unavailable switch refuses.

Use the current Vietnam calendar day and reserve a check before touching the
GitHub API. The daily ledger allows five checks of at most 60 API requests each
outside the build. Missing checks and refused starts get separate records. A
reservation consumes the next build number. There are up to three reserved
numbers per calendar day and at most one usable signed build at a time. A
sealed result can be resumed through its first 24 hours. A confirmed expiry
allows the same source and a new number. A withdrawal needs a newer source and
a new number. The reader supplies the candidates' positions and ancestry on
protected main. An uncertain signer can be reconciled using a reviewed terminal
run and exact artifact evidence.

Publication requires the ordered signing, independent read-back, chat, and
download and installed-update proofs. The Nightly publication transaction
projects the feed, latest listing and history from one conditional object
write. The publication step chooses the timestamp at the feed switch. A
retry recovers the timestamp from that committed object. When the object is
absent, the public Worker serves legacy pointers and returns 404 for history.
Reconcile those pointers and any historical withdrawals before the first
transaction. The separate Stable publisher still requires its own history
migration.

The Stable promotion interface is the versioned Nightly publication receipt.
It names the Nightly version and build, source commit, engine and app file
digests, the checked run and job identities, baseline version and digest, and
publication time. A future Stable admission also checks that the receipt's
Nightly is available and has not been withdrawn. An interrupted receipt write
is recoverable from the committed publication object. A withdrawal clears the
offer without depending on the archive and preserves the receipt for repair.

Before arming the clock, connect the reviewed readers and durable ledger to
the workflow. Rehearse the sealed artifact handoff on hosted Macs and qualify
the installed update against an isolated feed. Rehearse full-sized writes
through the scoped [publication gateway](../desktop-nightly-gateway/README.md).
Record the timer in the schedule inventory alongside the Canary row.

The fixed check times are 08:11, 11:11, 14:11, 17:11 and 20:11 in Vietnam.
Repeated triggers for one time cannot claim the other four. A terminal run
that used the certificate and produced no artifact can retire the number
with independent review. Its successor must advance the source. When a
withdrawal clears the live pointers, the baseline reader uses the checked
ZIP described by the offer history. Missing or incomplete history cannot
certify a first release.

## Initial history and request accounting

The release authority reviews the initial history import before the publication
operator installs it as the first canonical snapshot using a create-only
write. The import reconciles legacy listings, update feeds, published build
records, retained ZIP hashes, and withdrawals. The operator sets
`history.complete: true` in that reviewed import. An empty, independently
verified import is allowed for a genuinely unused channel. The same migration
records `offersComplete: true` in the private admission ledger. An empty bucket,
missing pointers, or a pre-offer withdrawal never establish completeness.
The activation wiring must authenticate the import and verify it after writing.

Signing compares the approved and currently protected Git trees with the
working checkout's blob hashes. The exact revisions are fetched without blob
contents. The number of signing inputs does not multiply the REST reads.
The manual admission uses the same 60-call limit for source proof and record
lookups together. Five daily reservations allow at most 300 REST calls
outside the build. Git fetches for exact trees are separate from that REST
budget. A late check for a past day or a superseded time is recorded as missed.
The newest due time gets the only claim after an outage.

The signer charges certificate use against its Vietnam day even when the
reviewed run produces no artifact. A second signature on that day requires
a separate reviewed decision for its exact source, build and day.
