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
| `desktop-preview-release.yaml` | vhpx, or another run | record what it has signed |
| `desktop-nightly-promotion.yaml` | vhpx | upload, offer and confirm |
| `desktop-nightly-withdraw.yaml` | vhpx, or another run | withdraw and stop |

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
| `POST /confirm/VERSION` | says that an installed app has updated itself, so the offer stays |
| `POST /withdraw/VERSION` | ends the offer, or blocks a version that was never offered |
| `POST /stop` | ends publishing until a person lifts it by hand |
| `GET /copy` | gives the whole state, for a copy outside the bucket. Writes nothing |

Every five minutes its timer pauses an offer that nobody has confirmed for three
hours. It needs no run of GitHub. Nobody gets a paused version any more, its number is
not used up, and nothing newer is offered until somebody decides:

- a new start of `desktop-nightly-promotion.yaml` with the same signing run, within the
  days that a build may wait, asks everything again, offers it for another three hours
  and checks it again,
- a withdrawal ends it for good.

A `confirm` that comes too late is refused and brings nothing back. The run is red then,
and withdraws nothing.

The public `history.json` says all of it: `waits` is the moment until which an offer
needs a yes, and `paused` says that it has passed. Whoever watches from outside raises
an alarm for `paused`, and for a `waits` that is more than 15 minutes old without it,
because then the timer does not run. The log of the Worker has a line with `unproven`
for every pause.

It has no delete, no list and no free name. It builds the lists, the history and the
time itself from the record. A caller names the version, the run that signed it
and, for a hotfix, the whole commit.

- **Only signed files.** Size and SHA-256 have to be those of the record, at the
  start, when the parts are joined and before the offer. The record belongs to
  one run and never changes.
- **Only tools that were read.** `approved.mjs` has two lists of checksums: `files` for
  all that decides what is signed, and `offering` for the workflow that checks and
  offers, with every workflow and script it calls. The gateway compares the first with
  the commit of the signing run, when a build is recorded and before it is offered, and
  the second with the commit of the run that asks, sends, offers or confirms. No
  workflow on them may run a pattern or a folder, which would hide a new file. Without
  them nothing goes out. Withdrawing and stopping need no list.
- **An end.** `offers-end.mjs` names the moment until which anything is offered. After
  it the gateway only confirms, withdraws and stops.
- **The yes comes first.** What `ask` decides is decided again before a file is taken,
  before its parts are joined, and before the offer.
- **Parts.** They are joined below `incoming/RUN/`. Then the file appears under its
  real name in one write, which carries the SHA-256 and replaces nothing.
- **One object.** All that is offered stands in `current/publication.json`, which is
  replaced only if nobody changed it meanwhile. Without it, nothing is offered or
  withdrawn. Never delete it: it knows every number that people had.
- **Numbers.** A build is of today or the two days before in Vietnam, and higher
  than every one that was offered or blocked. A day has one offer. A second one needs
  the whole commit. A commit that was taken back never comes again.
- **Blocked before it was offered.** That uses up the number and nothing else. The same
  commit may come again under a higher one. To keep a commit away, take it back in
  Canary too.
- **Withdrawn files stay.** Only the offer ends. The files keep their public address.
- **Repeating.** A repeated request changes nothing, so a lost answer is asked again.
- **Stopping.** `desktop-nightly-withdraw.yaml` with `stop` ends publishing within a
  minute, also for an offer that runs at this moment. Only `by-hand.mjs … start` lifts
  it. `stop.json` on `main` ends publishing at every step, and an unreadable
  one does too. Withdrawing always works. GitHub may hand the gateway a text that is
  five minutes old, so the jobs also ask the API of GitHub, right before the upload
  and right before the offer. At both moments they also ask whether Canary took the
  commit back and whether its approval still holds.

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

0. Read the release tools at the commit that signs, and put what this prints into
   `approved.mjs`. Every later change of those files needs a reading and a deploy.
   The test place needs no list.

   ```sh
   node scripts/desktop-nightly-gateway/approve.mjs nightly COMMIT
   ```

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
7. For the test place, start it with `proof: leave`. It leaves an offer that nobody
   confirms. After three hours `proof: read` has to say that it is paused. The next
   `proof: write` offers it again and then withdraws it, within the two days that a build
   may wait. After that, withdraw it first with `by-hand.mjs test withdraw VERSION`.

The Worker for downloads has to know the longer history before `MOST` in
`publication.mjs` is raised above 50.

## By hand

`by-hand.mjs` publishes and withdraws through the same rules with a key for the one
bucket that lasts for hours. It keeps the same history, so the gateway and a person
can take turns. Without a record it first reads both files as the signing run does,
which needs macOS. `--github-is-down` counts only while the stop switch is unreadable.
Say `confirm` after an installed app has updated itself. A paused offer comes back
only with a new `publish`.

Runs that change an offer keep a copy of the state for 90 days as
`nightly-state-…`. If `current/publication.json` is ever lost, take the newest one:
`by-hand.mjs nightly restore COPY`. It replaces nothing and leaves publishing stopped.
Withdraw by hand what was taken back after that copy, also by the timer, and block what
was offered after it. Then say `start`.

## The way back

`desktop-nightly-withdraw.yaml` takes one version back. To end the access:

- **No new offers:** `stop` in the workflow, `stop` in `stop.json`, or disable `desktop-nightly-promotion.yaml`
  and cancel its runs. Withdrawing goes on.
- **No writing at all:** delete the Worker. Downloads go on.

Deleting the environment is no way to end it: GitHub creates a missing environment
again for the next run, without its rule for `main`.

A file that has to go for legal reasons stays under the lock. A storage
administrator first blocks its address, then takes out the one rule, deletes the
file, and puts the rule back.
