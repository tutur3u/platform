# The gateway that publishes Tuturuuu (Nightly)

A small Worker is the only way from a workflow to the Nightly bucket. It has one
R2 binding, no secret, and an address of its own on `workers.dev`. Downloads come
from another Worker and don't depend on it. A merge deploys nothing.

## Who may call

GitHub signs a token for one job, which lasts for minutes. `github-identity.mjs`
accepts it only for this repository and its owner (by number), `main`, the
environment `desktop-nightly-publish`, a runner of GitHub, a start by hand and the
first try. The name of the workflow says what the job may do:

| Workflow | Started by | May |
| --- | --- | --- |
| `desktop-preview-release.yaml` | vhpx | record what it has signed |
| `desktop-nightly-promotion.yaml` | vhpx | upload and offer |
| `desktop-nightly-withdraw.yaml` | vhpx, or another run | withdraw |

The clock of the daily run uses the same account as a person. So `clock` is only
what the run says about itself. It can forbid a hotfix and allows nothing.

## What it can do

| Request | Does |
| --- | --- |
| `GET /state` | says what is offered, known and blocked. Writes nothing |
| `POST /record/VERSION` | keeps commit, sizes, checksums and news of a signed build, once |
| `POST /ask/VERSION` | says whether the build may be offered now. Writes nothing |
| `POST /files/VERSION/zip` or `dmg`, `PUT …/PART`, `POST …/complete` | creates `fixed/VERSION/…` from parts of 32 MiB |
| `POST /offer/VERSION` | reads both stored files again and offers them |
| `POST /withdraw/VERSION` | ends the offer, or blocks a version that was never offered |

It has no delete, no list and no free name. It builds the lists, the history and the
time itself from the record. A caller names the version, the run that signed it
and, for a hotfix, the whole commit.

- **Only signed files.** Size and SHA-256 have to be those of the record, at the
  start, when the parts are joined and before the offer. The record belongs to
  one run and never changes.
- **Parts.** They are joined below `incoming/RUN/`. Then the file appears under its
  real name in one write, which carries the SHA-256 and replaces nothing.
- **One object.** All that is offered stands in `current/publication.json`, which is
  replaced only if nobody changed it meanwhile. Without it, nothing is offered or
  withdrawn. Never delete it: it knows every number that people had.
- **Numbers.** A build is of today or the two days before in Vietnam, and higher
  than every one before. A day has one offer. A second one needs the whole commit.
- **Repeating.** A repeated request changes nothing, so a lost answer is asked again.
- **Stopping.** `stop.json` on `main` ends publishing at every step, and an unreadable
  one does too. Withdrawing always works. GitHub may hand the gateway a text that is
  five minutes old, so the jobs also ask the API of GitHub, right before the upload
  and right before the offer.

## Places

| | Worker | Bucket | Variable of the repository |
| --- | --- | --- | --- |
| For people | `tuturuuu-desktop-nightly-publish` | `tuturuuu-desktop-nightly` | `DESKTOP_NIGHTLY_GATEWAY` |
| Test | `tuturuuu-desktop-nightly-publish-test` | `tuturuuu-desktop-nightly-test` | `DESKTOP_NIGHTLY_GATEWAY_TEST` |

The name of the Worker is also the audience of its tokens. So a token for one is
worth nothing at the other. In the test place alone, the workflow that withdraws may
do every step, for `proof.mjs`. Without the first variable the signing run skips its
record, and the daily run fails before it opens a file.

`lock.json` keeps `fixed/`, `publication-receipts/` and `signed/` for 90 days, also
from this Worker. `lifecycle.json` empties `incoming/` after a day. `current/` has
no lock, or nothing could be withdrawn.

## Switching it on

Each step needs the release authority. Do all of it for the test place first.
`BUCKET` and `PLACE` are of the table above, and `PLACE` is `test` or `nightly`.

1. Create the environment `desktop-nightly-publish` for `main` alone, without a
   secret or a reviewer, before a workflow that names it is on `main`.
2. Set the lock and the rule for `incoming/`, and read both back:

   ```sh
   wrangler r2 bucket lock set BUCKET --file scripts/desktop-nightly-gateway/lock.json
   wrangler r2 bucket lock list BUCKET
   wrangler r2 bucket lifecycle set BUCKET --file scripts/desktop-nightly-gateway/lifecycle.json
   wrangler r2 bucket lifecycle list BUCKET
   ```

3. Make the Worker's files and deploy them from the new folder. Then read its
   settings back: one bucket, no secret, and preview addresses off.

   ```sh
   node scripts/desktop-nightly-gateway/build.mjs PLACE NEW_FOLDER
   cd NEW_FOLDER && cf deploy --prebuilt
   ```

4. Start the history once. The file holds every release that people were offered,
   the newest first, and the numbers that nobody may get:
   `{"releases": [{"version", "build", "source", "zip", "published", "withdrawn"}], "blocked": []}`.
   For the test place both lists are empty.

   ```sh
   node scripts/desktop-nightly-gateway/by-hand.mjs PLACE import FILE < key.json
   ```

5. Set the variable of the repository to the Worker's address.
6. Start `desktop-nightly-withdraw.yaml` with `proof: read`, and for the test place
   then with `proof: write`. It sends files as large as the app and tries all that
   the gateway has to refuse.

## By hand

`by-hand.mjs` publishes and withdraws through the same rules with a key for the one
bucket that lasts for hours. It keeps the same history, so the gateway and a person
can take turns. Without a record it first reads both files as the signing run does,
which needs macOS. `--github-is-down` counts only while the stop switch is unreadable.

## The way back

`desktop-nightly-withdraw.yaml` takes one version back. To end the access:

- **No new offers:** `stop` in `stop.json`, or disable `desktop-nightly-promotion.yaml`
  and cancel its runs. Withdrawing goes on.
- **No writing at all:** delete the Worker. Downloads go on.

Deleting the environment is no way to end it: GitHub creates a missing environment
again for the next run, without its rule for `main`.

A file that has to go for legal reasons stays under the lock. A storage
administrator first blocks its address, then takes out the one rule, deletes the
file, and puts the rule back.
