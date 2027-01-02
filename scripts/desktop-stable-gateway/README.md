# The gateway that publishes Tuturuuu Stable

A Worker of its own is the only way from a workflow to the bucket of Stable's
downloads. It has one R2 binding, no secret, and an address on `workers.dev`.
Downloads come from another Worker and don't depend on it. It uses the same code as
[Nightly's](../desktop-nightly-gateway/README.md) for the sign-in and for sending
files, and has its own name, tokens, environment, bucket and rules.

## Who may call

Everything that Nightly's gateway asks of GitHub's token holds here too, with the
environment `desktop-stable-publish`.

| Workflow | Started by | May |
| --- | --- | --- |
| `desktop-stable-promotion.yaml` | the timer, or vhpx for a rehearsal | record what it has signed |
| `desktop-stable-offer.yaml` | vhpx, the weekly clock or another run | upload, offer and confirm |
| `desktop-stable-withdraw.yaml` | vhpx, or another run | withdraw and stop |

## What it can do

| Request | Does |
| --- | --- |
| `GET /state` | says what was offered and withdrawn. Writes nothing |
| `POST /record/VERSION` | keeps what one signing run has made, once |
| `POST /ask/VERSION` | says whether it may be offered now. Writes nothing |
| `POST /files/VERSION/zip` or `dmg`, `PUT …/PART`, `POST …/complete` | creates `fixed/VERSION/…` from parts |
| `POST /offer/VERSION` | reads both stored files again and offers them |
| `POST /confirm/VERSION` | says that an installed app has updated itself, so the offer stays |
| `POST /withdraw/VERSION` | takes a release back for good |
| `POST /stop` | ends publishing until a person lifts it by hand |
| `GET /copy` | gives the whole state, for a copy outside the bucket. Writes nothing |

Its timer withdraws an offer that nobody has confirmed for three hours, and ends a
change that broke off.

It has no delete, no list and no free name. 1.1.1 and older, 1.1.99 and the sources of
the libraries are closed to it.

- **Only signed files.** As for Nightly. The record also says how GitHub started the
  signing run. What a person started is a rehearsal and is never offered.
- **72 hours as a Nightly.** The gateway itself reads Nightly's public history. The
  same commit has to be there for 72 hours and not be withdrawn or blocked. What it
  can't read counts as no. It asks again right before the offer. The job also asks
  GitHub for the green run that signed that Nightly at least 72 hours ago.
- **Only tools that were read.** `approved.mjs` has the checksum of the release tools
  and those of the workflow and of what compares them, as for Nightly.
- **The yes comes first.** What `ask` decides is decided again before a file is taken,
  before its parts are joined, and before the offer.
- **Stopping.** `desktop-stable-withdraw.yaml` with `stop` ends publishing within a
  minute, also for an offer that runs at this moment. `enabled`, `stop` and `blocked` in `scripts/desktop-stable/weekly/rule.json` on
  `main` count at every step. Withdrawing always works.
- **Two lists, one state.** Installed apps read `native/releases.json` and the website
  `current/latest.json`. `publication/state.json` says what both have to show, and is
  written first. A change that broke off is ended by the next call, and nothing new is
  offered before that. Never delete this object.
- **Withdrawn for good.** A version is on the list of withdrawn ones before an older
  release comes back. Its number is used up, and so are its commit and its Nightly.
  What comes back is the newest release that nobody withdrew. If somebody else has
  written a list that names the version, the withdrawal replaces it. The files of a
  withdrawn release stay at their public address.
- **Receipts.** `publication-receipts/VERSION/RUN.json` is written before anybody sees
  the release, with both lists from before and after. The workflow keeps a copy for 90
  days as `stable-offer-receipt-RUN`.

Going back ends new downloads and updates. Who has the release keeps it, and gets the
next higher one.

## Places

| | Worker | Bucket | Variable of the repository |
| --- | --- | --- | --- |
| For people | `tuturuuu-desktop-stable-publish` | `tuturuuu-desktop-downloads` | `DESKTOP_STABLE_GATEWAY` |
| Test | `tuturuuu-desktop-stable-publish-test` | `tuturuuu-desktop-downloads-test` | `DESKTOP_STABLE_GATEWAY_TEST` |

`lock.json` keeps `fixed/`, `publication-receipts/` and `signed/` for 90 days.
`lifecycle.json` empties `incoming/` after a day. The lists and the state have no lock.

## Switching it on

As for Nightly, with `desktop-stable-gateway` in the paths, `desktop-stable-publish` as
the environment, and the test place first. Two steps differ:

- **Start of the state.** The bucket has to hold the two lists of the release that
  people have. `older.json` has both lists of the releases before it, the newest
  first, as `[{"feed": "…", "latest": "…"}]`. Without one, the first release could not
  be taken back. Then name every version that nobody may get again:

  ```sh
  node scripts/desktop-stable-gateway/by-hand.mjs PLACE import older.json 1.1.0 < key.json
  ```

  For the test place, first copy both public lists into the test bucket as
  `native/releases.json` and `current/latest.json`, and the files they name below
  `fixed/`.
- **Proof.** `desktop-stable-withdraw.yaml` with `proof: write` needs a Nightly in the
  public history that people had for 72 hours. Each proof takes its release back, so
  the next one needs another Nightly.
- **The older way.** `desktop-stable-publish.yaml` writes the same lists. It has to be
  gone before the import.

From then on only the gateway and `by-hand.mjs` may change the two lists. If anything
else has written one, the gateway refuses to go on.

## The way back

1. `desktop-stable-withdraw.yaml` with the version. Then add its Nightly to `blocked`
   in `scripts/desktop-stable/weekly/rule.json`.
2. Without GitHub or the gateway: `by-hand.mjs stable withdraw VERSION < key.json`, with a
   key for the one bucket that lasts for hours. If the receipt in the bucket is gone,
   add the kept copy as the last word.
3. If the state is lost: `by-hand.mjs stable restore COPY` with the newest kept
   `stable-state-…`, as for Nightly.

To end the access:

- **No new releases:** `stop` in the workflow, `stop` in the rule, or disable `desktop-stable-offer.yaml` and
  `desktop-stable-promotion.yaml` and cancel their runs. Withdrawing goes on.
- **No writing at all:** delete the Worker. Downloads go on.

Deleting the environment is no way to end it: GitHub creates a missing environment
again for the next run, without its rule for `main`.
