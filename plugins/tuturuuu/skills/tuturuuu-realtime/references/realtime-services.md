# Realtime service implementation

## Map ownership

- `packages/realtime/src/core/token.ts`: signed payload transport. Callers validate
  audience, expiry, kind and scope; a valid signature alone is insufficient.
- `packages/realtime/src/collaboration`: Yjs programming document and browser client.
  Files are a map of Y.Text values; commands are a separate Y.Text. Text updates
  replace differing spans, preserving concurrent operations.
- `apps/meet-realtime`: Meet signaling and collaboration Durable Objects. Worker
  routes verify capabilities before selecting a room namespace.
- `packages/storage-core`: personal Drive checkpoints and immutable manifests.
- `packages/meet-core`: admitted meeting access and resource selection.
- `packages/programming-ui`: shared Monaco workbench and transient presence.
- `packages/internal-api`: typed client requests; no app-local raw fetches.

## Authorize and reconnect

Resolve the actor with the satellite session helper, then authorize workspace or
personal-resource scope. Browser join tickets last 60 seconds and refresh at
45 seconds. A workspace UUID, selected file path, room name or email supplied by
a browser is not an authorization fact. Use current confirmed auth identity for
internal-host elevation. Only the host can change meeting programming selection.

Reconnect sends a state vector and any document updates missing from the server.
Do not mark a WebSocket send as an acknowledged durable save. Keep disconnected
state visible and distinguish shared-room persistence from a confirmed Drive
revision. A viewer must not emit mutation updates or run commands.

For Meet workspace presets, an absent override list marks a legacy snapshot.
Preserve its note-sharing policy when it holds room settings or has started.
A fresh snapshot initializes an empty override list, and restore preserves the
stored list as-is. Signed room-state writes track explicit host overrides, and
room-state reads skip workspace preset lookups.
The room defaults, Durable Object defaults and call-session suites cover these
boundaries.

## Persist and control cost

Cursor/pointer movement must never update the Yjs document or trigger Drive
writes. Limit presence to ten updates per second. Coalesce document writes, cap
pending alarms so continuous typing cannot postpone checkpoints indefinitely,
and retry failed checkpoints with a bound. Compare snapshot hashes before
sending, then send changed file contents and a complete path inventory. Drive
uploads reuse unchanged object pointers. Ticket refresh must not download Drive
files once the room has been seeded.

Treat Drive conflicts as conflicts, not permission to overwrite another writer.
Environment-generated files and collaborative edits share one revision stream;
review their behavior when a command and an editor both change the same file.
Document limits and excluded dependency/cache directories explicitly.

For live assessment analysis, keep slot reservation separate from prompt
preparation. Read current choices in the preparation turn, check the
prepared request at provider transport, and bind finish and post-settlement
confirmation to the current assessment attempt. The credential broker checks
the room through a service-binding callback after key setup. The final
check and provider fetch have no intervening await or I/O. A revoked report
leaves only the contributor baseline
needed for the release threshold. Test withdrawal before preparation, after
the provider lease, and after caching. The
[Meet activities decision](../../../../../apps/docs/platform/features/meet-calls.mdx#assessment-analysis-with-mira)
defines room-end cleanup and billing.

## Verify and operate

Run focused protocol/document tests and app admission tests first. Replay schema
changes in a disposable stack. Require owning-app and worker CI validation before
shipping. Use `apps/docs/build/devops/programming-realtime-runbook.mdx` for env
configuration, failure diagnosis, capacity and worker migration order. Native
screen capture is independent of CRDT collaboration: mobile browsers without
getDisplayMedia can still view screens and edit the shared workbench.

## Local verification

Use `apps/meet-realtime/wrangler.jsonc` with `wrangler dev --local` to exercise
real Workers, Durable Objects, SQLite persistence and WebSocket upgrades.
Follow the commands, disposable fixtures, port ownership and cleanup in
`apps/docs/build/devops/programming-realtime-runbook.mdx#local-cloudflare-runtime-verification`.
The finite probe is `apps/meet-realtime/tests/programming-local-check.ts`.
Do not edit worker imports during its run or mistake hot-reload interruptions
for protocol failures. Record checkpoint fixtures separately from actual Drive
writes and SFU media checks. Wrangler does not emulate hosted SFU/TURN.

When a missing setup step or runtime mismatch blocks verification, fix and record
it in the owning runbook and this focused reference. Keep repository-wide local
verification expectations in AGENTS.md. Prefer the running Linux Docker daemon
for isolated Supabase fixtures; do not switch onto Docker Desktop or stop other
sessions' containers. Local dev bundling does not authorize production deploys.

## Web and mobile parity

Use `packages/realtime/src/channels` and `packages/realtime/src/documents` for shared
broadcast/presence and Yjs rich-text collaboration. The Internal API factory owns
client ticket/session requests. Supabase remains auth/database/storage; do not
use its realtime channel factory for new consumers. During the documented task
rollout, an authorized server-only dual-publish bridge preserves supported old
clients with the same private audiences; retire it only after the minimum
supported clients and join telemetry satisfy the runbook criterion. Native task channels implement the same wire
protocol, including authenticated in-place refresh and reconnect authorization.
Native Meet embeds the canonical web editors rather than converting Yjs updates
through a second rich-text implementation. Keep bridge actions room-scoped and
allowlisted; keep preview capabilities separate from bridge nonces and tokens.

Always exercise the real local channel, document and programming probes. Add
native protocol tests and browser/native acceptance for features crossing the
bridge. Caret identity and selected ranges need real editor regression coverage;
mocked transport alone does not verify them. See the runbook for fixture limits,
Cloudflare redirect semantics, bounded failed-checkpoint retries and native SDK
setup. Never claim native runtime parity solely from a passing web test.


Runner-created project files must enter the same durable programming document
before Drive persistence. Bind ingestion to the authorized run and runner, merge
against that runner's last acknowledged hashes, retain editor-only changes and
reject same-file conflicts. Never let a runner advance Drive independently of
room revisions. Verify retries and restart recovery, including atomic state and
metadata persistence.

Web and Dart channel validators share regression fixtures in
`packages/realtime/fixtures/channel-server-frames.json`. Keep validators and
fixtures in step; validate presence replay after reconnect and clearing after
untrack. An in-place refresh must retain the socket and avoid replaying a full
content snapshot.


For native capture without a hosted backend, Android CI provides the separate
`android-meet-capture-fixture-apk` artifact from `main_realtime_fixture.dart`.
It starts a capability-scoped loopback session/signaling backend and synthetic
SFU receiver, using the production native controller, signaling and media
publisher. The debug entrypoint skips accounts and production bootstrap. Require increasing
decoded frame counts, Stop/revoke cleanup and repeated-start evidence; a returned
track is insufficient. The fixture neither tests hosted SFU nor replaces native
WebView acceptance. See the runbook before installing/driving its exact-commit
artifact. Use T3 Device so verification remains visible to the user.

## Meet, Lettin and Parley Cache Components acceptance

Parley's isolated stable-tarball adapter candidate backports upstream PR 1318 and
must retain the real Node middleware bundler alongside both the scheduler and
request-scoped module-loading patches, plus the repository's PPR name and preview
manifest fixes. Its static default/remote cache-handler registration returns
before the compiled Next custom-handler loader can reuse removed minified aliases.
Meet and Lettin reuse this URL-keyed adapter. Select all three apps for URL-patch
changes; verify isolation from `packages/meet-core`'s stable-version adapter and
keep native Worker selection independent.
A preview that rejects Node middleware cannot be repaired by simply removing its guard.
When changing the candidate dependency, update both workflow path filters and
`tuturuuu.ts` selection to its active patch. Selection regressions must derive the
patch from the app manifest and root patchedDependencies rather than an obsolete
filename copied into the test.

Run the Meet render probe through [`scripts/ci/meet-native-launcher.mjs`](../../../../../scripts/ci/meet-native-launcher.mjs) with
the source SHA and `--fixture-receipt` from the Meet CI fixture supplier. The
launcher passes the fixture plan and environment to the probe. A retained-artifact local replay can distinguish the login scheduler
hang from the cache-handler alias failure in `/api/build-info`; keep canonical
Host, local bindings and blocked outbound fetch. Preserve artifact provenance and
require exact-commit CI and hosted health after this causal check. See the linked
runbook for replay boundaries.

After CI builds, use the isolated Workerd acceptance harness in
`apps/parley/cloudflare/emitted-worker.fixture.mjs` and
`apps/parley/cloudflare/native-built-worker.runtime.mjs` with canonical URL/Host,
local bindings and blocked outbound fetch. Require exact source SHA and complete
bilingual pages across sequential and concurrent requests. This tests the
anonymous built-page and `/live-connect` boundary, not authenticated product
flows or hosted recovery. See the
[Cloudflare validation runbook](/build/devops/github-actions-runbook#meet-lettin-and-parley-cloudflare-validation).

## Offline programming checkpoint retries

Persist the offline retry reservation before checkpoint I/O; never keep its
attempt count only in memory. Programming rooms allow three automatic offline
attempts within two minutes, separated by 30 seconds, retaining unresolved
documents on expiry/exhaustion. Successful owner-authorized checkpoints clear
the budget; viewer recovery remains forbidden. Recheck active connections after
awaited provider work so a concurrent join retains its expiry sweep.

Use `collaboration-retry-budget.test.ts` for counted duplicate/restart/deadline/
failure/recovery coverage and the isolated Worker/SQLite fixture documented in
`programming-realtime-runbook.mdx`. Distinguish explicit handler invocation and
stubbed provider failures from hosted alarm delivery and actual Drive saves.
This offline bound does not certify live retry, media cleanup or account spending.



The framework-independent `@tuturuuu/realtime/core/retry-budget` planner owns
finite attempt/deadline decisions; the Worker persists reservations before I/O
and retains authorization and recovery. Invalid durable retry state stops without
resetting the job or deleting documents. See
`apps/docs/build/devops/programming-realtime-runbook.mdx#portable-offline-retry-planning`
for the adapter contract and planner, counted-handler and SQLite regressions.

## Offline channel checkpoint reservations

When no valid editor remains, a channel room persists a finite final-save job
(`FINAL_SAVE_ATTEMPTS` attempts on the `FINAL_SAVE_DELAYS_MS` schedule within
`FINAL_SAVE_WINDOW_MS`) before callback I/O. Failures while editors were connected
never spend it. Failed reservation writes must spend zero callbacks; failed completion
writes must not replenish persisted attempts. A `409` conflict is terminal. A spent
job keeps the document bytes and records the `unsaved` checkpoint status instead
of dropping state. Only an authorized editor rejoin may reset a stopped job; viewer
sockets and expired editor tickets do not establish recurring checkpoint authority.

Use `channel-final-save.test.ts` for the end-of-room journey (edit, everyone
leaves, final save) and `channel-retry-budget.test.ts` for counted failures, duplicates, reconstruction,
clock boundaries and recovery. The isolated `test-fixtures/channel-retry` Worker
uses real SQLite and controlled callback/completion failures. Record written keys,
not just batched put calls. This finite offline budget does not certify hosted alarm
delivery, live lease renewal, independent stop or total account spend. Follow the
channel reservation verification section in the programming realtime runbook.

## Failed Parley candidate evidence

Retain successful CI-built Parley artifacts even when subsequent fixture validation
fails, with bounded error-body diagnostics. A failed identity probe blocks page
acceptance; retained artifacts are diagnostic evidence, not qualified releases.
See the programming realtime runbook for pinned replay and delivery boundaries.
Inspect structured harness logs for a generic identity-route HTTP 500; cache
initialization may fail before the handler runs. Distinguish CI-absolute WASM/data
imports that prevent downloaded-artifact replay from the original runtime failure.
Preserve original files and asset bytes when using private relocation mappings;
that diagnostic replay does not qualify the canonical artifact.

## Completed Live finalization receipts

Completed Live finalization must confirm its persisted session receipt and recheck
current obligations after the read; in-memory completion does not acknowledge a
failed write. Keep independent registry/room cleanup and incomplete billing/context
retries. See the counted regressions and operation envelope in
`apps/docs/build/devops/programming-realtime-runbook.mdx#completed-live-finalization-receipts`.

## Active Live alarm audit

Read the active-session alarm scope in the Meet Live feature page before changing
its recurring schedule. Pause does not skip tick-level registry, room and billing
work. Successful registry renewal extends discoverability; the 23-hour outage
boundary is not a fixed session lifetime. Count public settlement, review expiry,
room commands, primary settlement/usage, renewal reservations and reconnects
separately. Source-path inventory is not counted runtime evidence. Require explicit
recurring lease expiry and durable authenticated Stop/reschedule tests without
losing quota coverage, privacy discoverability or unresolved obligations.


## Meet Live compensation after termination

Read the ended-session compensation section in
`apps/docs/platform/features/meet-live-assistants.mdx` before changing Live alarm
budgets. `session.ts` dispatches registry/room compensation and billing/context
finalization independently after `ended`; stopping provider output does not stop
all background obligations. The current cleanup helper arms before I/O and writes
completion flags afterward without a finite durable attempt reservation or expiry.
Registry failure or an ambiguous successful call can continue across restarts.

Require a joint operation envelope, pre-I/O durable reservation, finite deadline,
terminal pending state retaining unresolved obligations, authenticated recovery
and durable stop checks before dispatch/rescheduling. Count registry RPCs, room
requests, quota/usage calls, context-erasure work and written keys separately.
Test duplicate/restart/clock/no-progress cases, pre- and post-I/O write failures,
Stop/revocation races and real Worker/SQLite persistence. Do not truncate retries
by dropping quota reservations, private deletion obligations or billing receipts.
`session-cleanup.test.ts` covers independent compensation and confirmed completion,
not a finite job budget or hosted shutdown guarantee. Keep that limitation visible.

For Live context erasure, count the128-key page ceiling and each deleted archive
key rather than treating a batch delete as one billed key. Full pages schedule a
confirmation wake; failed deletion preserves the archive and can retry. Finalization
still writes session state in its public-settlement and final steps when its
completion receipt is absent or incomplete; erasure alone cannot skip those steps.
The completed-receipt guard above skips finalization writes only after matching
durable/current completion and rechecking obligations after the read. Count the
receipt read and independent registry/room cleanup separately. Memory-only flags
may follow a failed durable write and must never acknowledge completion.

Public Live billing currently scans the complete saved map. Include quota settlement,
share completion, usage reporting, per-record writes and the final map write in the
wake budget. Count retry-scheduler calls separately from delivered alarms. Verify
quota progress survives usage failures, and successful reporting followed by a
failed final write remains recoverable across reconstruction. A page limit needs
a durable cursor and per-record progress; never truncate outstanding obligations.

For active Live registry renewal, test the exact 12-hour renewal and 23-hour failure
boundaries, duplicate/reconstructed calls, future persisted timestamps and Stop
while registration is in flight. The existing age check is a privacy lease guard,
not a finite attempt reservation. A future timestamp can suppress renewal beyond
the original lease; require validated clock state and bounded future deadlines.
Count registration and compensating removal RPCs separately, and retain failed
removal obligations. Controlled helper tests do not prove hosted discoverability,
real durable timestamp persistence or authenticated stop/reschedule fencing.

For Meeting media compensation, read the operation envelope in the programming
realtime runbook. Count legacy inventory, close and failed-close confirmation per
provider session, each track and each progress write. The helper traverses the
complete pending session set; repeated reconstruction and failed persistence can
repeat successful provider work. Counter saturation at 32 and hourly backoff do
not terminate the job, and new obligations can reset the delay. Preserve pending
tracks and confirmed-progress recovery while introducing a durable finite job
budget, bounded calls/body reads and authenticated stop/reschedule fences.
The SFU client awaits fetch and full text/JSON bodies without explicit deadlines
or byte bounds; trimming error details after `response.text()` does not bound the
read. A stalled promise prevents failure deferral and keeps standalone-server
cleanup marked in flight. Test stalled fetch/body, oversized response, clock
boundaries and ambiguous completion before accepting a deadline repair. Preserve
absence confirmation and fail-closed progress persistence; cancellation alone
cannot establish remote media shutdown.
Use `sfu-cost.test.ts` for counted actual-client/helper transport fixtures: stalled
fetch and success/error bodies remain pending after one simulated hour; 1 MiB
error content is consumed before 300-character display truncation. Two known-mid
sessions across 24 failed reconstructions produce 48 close and 48 inventory calls,
zero progress writes and preserved obligations. Failed durable progress replays
24 acknowledged closes/writes; a saved completion receipt prevents subsequent
provider calls. A timeout alone can amplify caller retries: pair it with persistent
finite attempts/age, per-wake operation bounds and durable stop/reschedule fences.
These tests characterize retained behavior; they do not implement those bounds.
Controlled helper counts exclude surrounding room storage/alarm operations and
do not prove hosted SFU shutdown or account-wide billing safety.

## Live registry clock integrity

Active Live renewal rejects nonfinite, negative, unsafe or future persisted clock
values before registration; renewal may not predate session admission. Preserve
this fail-closed behavior during clock rollback and route errors through the existing
session stop path without dropping cleanup or billing obligations. Ended-session
registry removal bypasses the active lease check. Keep the twelve-hour renewal and
twenty-three-hour failure boundaries, and verify them in `registry-heartbeat.test.ts`
alongside reconstruction, duplicate suppression and invalid-clock removal. This
clock fence does not replace finite compensation budgets or hosted stop evidence.

## RunnerWake notification fanout

RunnerWake has no alarm retry loop, but each accepted notification enumerates every
retained socket again. Count send and close attempts separately; duplicate requests
and object reconstruction do not persist deduplication progress. Keep Worker token
and runner-auth checks before forwarding. A per-request operation count is not a
socket-retention, ingress or account-spend cap. See the RunnerWake envelope in the
GitHub Actions runbook and `apps/devbox-control/src/wake.test.ts` before changing
fanout, socket leases or authenticated stop behavior.

## Coordination ingress read budget

Authenticated `/v1/coordinate` requests keep the existing 2 KiB body limit and
now stop after at most 256 reader calls or five seconds, including empty chunks
and stalled reads. Deadline equality rejects. Failed reads or parsing return the
existing invalid-request response before schema dispatch or Durable Object work.
Cancellation is attempted once without awaiting an unresponsive stream source;
its failure cannot hide the original read error. Authentication still precedes
reading. Coordination leases, fingerprints, owner checks and cleanup are unchanged.

`apps/coordination/src/request-body.test.mjs` counts reads and cancellation across
24 reconstructions, exact deadline boundaries, byte overflow, malformed JSON and
failed or stalled cancellation. `worker.test.mjs` exercises the real local Worker
and SQLite coordination contracts. Reader tests use controlled sources and clocks,
not hosted ingress or billed-operation measurement. The per-request bound does
not cap request volume, total spending or Durable Object alarms, and does not
provide an independent durable authenticated stop fence. Applicable account alerts
and an independent stop remain unverified; no production billing configuration is
changed by this implementation.

Parley uses `localePrefix: never`: built-Worker bilingual probes request the
canonical `/access-denied` URL with an explicit `Accept-Language: en` or `vi`.
A prefixed `/vi/access-denied` request redirects and sets a locale cookie; a
fetch client without a cookie jar must not infer Vietnamese from that prefix.


## Native Meet artifact boundary

Meet's Start renderer uses the official Void SDK build plugin and a custom Worker
entry, while the separate realtime service retains signaling and media ownership.
Keep request state in request-scoped adapters and preserve original session,
origin, locale, guest and multiple-cookie behavior. Do not expose a shared Next
server action to the browser or assume development-only code disappears.

Discover the emitted configuration through `.wrangler/deploy/config.json` and
validate the adapter's actual metadata, including an empty `auxiliaryWorkers`
array. Unexpected auxiliary workers fail closed. Generate `CloudflareEnv` with
`--include-runtime=false`. Artifact-dependent runtime tests belong outside generic
source-only discovery and remain mandatory after build and restored-output checks.

Seal modules, assets and deployment metadata, then restore, hash, dry-run and
exercise those same bytes before app-local Wrangler publication. Retain Wrangler
where the released Void CLI rebuilds or changes prepared output, provisions before
validation, or rejects existing targeted placement. Do not remove placement or
fork the SDK to make publication pass. Capture hosted resource/version identity
and rollback before cutover. Follow the [Meet verification contract](../../../../../apps/docs/platform/applications/meet.mdx)
for signed-in page/RPC/browser and hosted media acceptance; source review is not
runtime proof.

### Meet admission versus transport readiness

When a join appears stuck, inspect the admission message separately from socket
status. `ready` with `admission: waiting` is a host decision still pending; do not
retry the join automatically or report it as a transport error. Socket OPEN alone
is not protocol readiness. Bound token resolution and the ready handshake, abort
expired requests, and ignore their late results. Preserve denial/removal/ended
messages before a delayed close event; terminal UI must retain the reason. Reset
the retry budget only after 30 seconds of stable protocol-ready transport, not on
each ready message. Allow the first pending reconnect with normal backoff; limit subsequent attempts
to once per minute. Measure stability and throttling with a monotonic clock:
the server currently re-notifies managers even for an existing waiting entry.
This client bound is not cross-tab or cross-reload server deduplication.

Run the Meet core `signaling-readiness`, `signaling-transport`, `join-flow` and
`call-state` suites through resource admission. Capture an authorized signed-in
browser's first failing request before attributing a production incident to these
states. The public room document's HTTP 200 and realtime health endpoint do not
prove admission, SFU or TURN. See the [Meet call decision](../../../../../apps/docs/platform/features/meet-calls.mdx#joining-and-admission-feedback)
for the timeouts, bilingual UI and scope. Use disposable UI fixtures for screenshots
when no authorized test account is available, and label that evidence accordingly.

For a Meet `__name is not defined` page exception, inspect the inline script before
attributing it to signaling. A keepNames-transformed function serialized by
next-themes can reference helpers outside its serialized body. Preserve the
Meet-specific literal bootstrap and test its execution without helper globals;
do not disable function naming globally or treat a theme test as call acceptance.


### Meet live activity views

Use the local [S5 room signaling check](../../../../../apps/docs/build/devops/meet-volunteer-load-test.mdx#local-room-signaling-check)
for 50-guest admission, Follow, Polls, Live Q&A and Quiz Arena changes. The
Wrangler harness uses signed disposable identities and hibernates the SQLite
room after concurrent writes to verify restored totals and follow state. Record
frame counts and sizes with the pass receipt. Use the hosted rehearsal for
media and network evidence.

Keep assessment answers, flashcard progress, game choices and hidden icebreaker
responses inside the room snapshot. Generate separate public, actor and manager
views. Send assessment release and reset updates directly to the affected
admitted participants. Manager delivery rechecks room presence and the signed
manager capability when sending a private frame. End-of-room handling clears
activity state, drawing state and mutation budgets together.

Anything a participant must not read early stays out of the public view, not
only out of the panel: assessment answer keys, prepared game rounds and flashcard
backs travel in the manager view. The public view carries a flashcard back only
for the card on show while it is flipped. A test for such a rule serializes what
a non-manager receives, broadcast and read reply, and asserts the text is absent.

Measure candidate state and outbound views as UTF-8 JSON before accepting a
mutation. Meet's signaling frame budget is 256 KiB. The pen board sends one
revisioned stroke per draw and a full snapshot on read, undo or clear. Store
client draw receipts across undo and clear so a redelivery cannot recreate a
removed stroke. The game checks the server deadline on commands without an
alarm. Cover these behaviors with the realtime activity tests and the Meet core
store and panel tests, then qualify the Worker type project for the same source.
