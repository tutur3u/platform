# Wave-1 native publication profiles

The admitted Meet/Calendar/Mail/Apps native source and CI are distinct from the
paused `apps/tanstack-web` runtime; their publication remains subject to holds.
Keep staging/production identity in [`scripts/ci/wave1-native-profiles.json`](../../../../../scripts/ci/wave1-native-profiles.json); retain
original Void output and seal the derived config with unchanged modules/assets.
The publisher consumes restored same-run bytes after original/restored workerd gates.
Production remains visibly held in addition to planner holds. Owner-provision staging
Workers/secrets/resources before enabling the repository flag; no CI bootstrap or DNS
setup. Keep public build-input fingerprints, hosted SHA/artifact tags, weighted
rollback capture, one-write/fresh-stop checks and honest uncertain outcomes.

Run [`scripts/ci/wave1-native-publishers.test.js`](../../../../../scripts/ci/wave1-native-publishers.test.js) through resource admission after changes.
Root `test:scripts` uses [`scripts/run-script-tests.js`](../../../../../scripts/run-script-tests.js) discovery, including `.test.js`
and `.test.mjs` under [`scripts/`](../../../../../scripts), excluding paused implementation suites. New tests
there need no manifest list. Keep deployment credentials out of runtime/build steps.
Meet has a separate isolated staging profile; canonical output never stands in for
staging. See the [publisher runbook](https://github.com/tutur3u/internal-docs/blob/main/docs-internal/build/devops/wave1-native-publishers.mdx)
for provisioning, bounded-work limits and remaining hosted/cutover evidence.

Use the shared validated production publication policy in native entrypoints; do not
read the retired hold-map export. Held profile builds use fixture public inputs.
Staging secrets require a trusted main event and staging profile, including in the
reusable publisher itself. Include imported Void staging configs in their owning
TypeScript project and verify with the app's non-build type-check command.

For Mail's CommonJS path startup failure, preserve the same compatibility flags/date
for both profiles. Void 1.1.12 skips its builtin require adapter for the default
SQLite dialect. Keep Mail's workerd-only builtin adapters (PostCSS path/url/fs and iconv-lite stream) and pre-runtime emitted
asset rejection; do not add a global require shim or claim local config tests prove
emitted Worker startup. Inbound group DKIM verification reaches iconv-lite through
mailauth tools and libmime charset decoding; adapt its stream require to node:stream
ESM rather than removing verification or installing a global require. Its fallback
error message also contains a literal require example: rewrite only that diagnostic
in the workerd build, keeping the conservative emitted-byte guard unchanged. Inspect
emitted match context before claiming a require example is an executable call. Both profile acceptances belong to exact-head CI.

Mail's emitted guard retains its conservative require-byte check and additionally
parses server JavaScript modules to follow Rolldown's exported require helper into
renamed imports. Cover bare/node-prefixed builtin names, quoted/backtick strings,
helper suffixes and minified aliases (for example t(`node:buffer`)); preserve ESM
imports. The DKIM/libmime graph also requires buffer, crypto, dns, https and
string_decoder; bundled deprecation/stream and document-preview helpers require
util/events. Keep their adapters restricted to workerd server require calls.

Email-service cache cleanup must run lazily during use, never through import-time
setInterval: workerd forbids timers outside a handler. Preserve TTL/rate-limit
checks and the timer-free import/expiry regression when changing this path.

## Subdomain rollback capture and smoke

Follow the [cutover tools runbook](https://github.com/tutur3u/internal-docs/blob/main/docs-internal/build/devops/wave1-native-cutover.mdx#subdomain-cutover-tools).
Capture every zone route, including wildcard routes and scriptless exclusions; a
root-URL match cannot establish which routes serve deeper paths. Use the dedicated
zone-scoped `CLOUDFLARE_READONLY_API_TOKEN` (DNS:Read and Workers Routes:Read),
keep capture artifacts in ignored `tmp/` or the private ledger, and never commit
production origin URLs. Run `node --test scripts/native-cutover/*.test.mjs` for
credential isolation, route semantics and smoke failure-continuation coverage.


`wave1-native-production.yaml` publishes only from a `main` or release-tag
release dispatch (`release: true`, exact `source_sha`) after the app's explicit
policy admission. The planner's calls through `calendar-cloudflare.yaml`,
`mail-cloudflare.yaml` and `apps-cloudflare.yaml` never publish, and an
operator dispatch does not read `productionPublicationExemptions`. Each
protected `wave1-<app>-production` environment admits `main` and
`release/**/*` tags, with no required reviewer and disabled admin bypass. It supplies only the named
`WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN` to the final upload step. The sealed Calendar/Mail/Apps production profiles have
no routes, workers.dev or preview ingress. Refuse existing hosted Route/Custom
Domain attachments as well: a code deploy to an already attached Worker changes
traffic even with an empty local route list. The only exception is a reviewed
`productionServingTopology` record in `tuturuuu.ci.ts` (Calendar's
`calendar.tuturuuu.com`), which must equal the observed topology exactly
before and after the upload. Every production upload is a version without
traffic, staged at 0% and smoked through the version override header before
it switches; a failed post-switch health gate restores the recorded
deployment. See the wave-1 production publication page in `apps/docs`. Preserve the initial private rollback
baseline, exact public inputs and before/after topology. Earlier production runs,
reruns and absent versions never authorize replay of an uncertain upload. Keep
pending/uploaded receipts and reconcile the original operation. Inspect earlier
upload steps across SHAs and all attempts, in manual dispatches and in planner
runs since the planner gained the job, allowing proven pre-upload refusals
(`uploadNeverStarted`) and `superseded` preflights.
Keep the original artifact unchanged. Schema 2 publication artifacts carry
the attempt identity, state and the replay fence's run-scoped fingerprints.
The full Worker topology, rollback IDs and recovery details stay in the
runner-local state. An owner-resolved `failed-no-write` attempt can be matched
only through the reviewed append-only production resolutions file, with exact
run/attempt/SHA/digest, proof of the receipt's captured rollback
(`receiptBaselineDeploymentId`/`receiptBaselineVersionId`) and the live
rollback read at preflight
(`currentBaselineDeploymentId`/`currentBaselineVersionId`, which must equal the
preflight `rollback`). Legacy `baseline*` records never match; keep them as
history and append a split record instead. A changed live rollback therefore
fails closed, as does a hosted version carrying the resolved SHA or digest:
`assertResolvedVersionsAbsent` stays required for every record and runs over a
bounded-pagination version inventory (`readAllVersions`: an explicit empty page
is the provider's documented terminal signal; the guard cannot prove more; for
positive `total_pages` the empty page must be strictly beyond `total_pages`;
once `has_more: true`, a non-empty cursor, `page < total_pages`, or
`seen < total_count` is advertised, the next page must be non-empty; metadata
can only advance or refuse on contradiction, never terminate early on a
non-empty page; cursor-mode inventories refuse; absent `result.items` is empty
only when metadata agrees; missing/malformed 8-4-4-4-12 UUID `item.id` fails
closed; UUIDs are canonicalized to lowercase everywhere for duplicate
detection, `total_count` counting, and deployment membership; up to 10 pages
and strictly `< 100` unique versions). Before `assertResolvedVersionsAbsent`,
`assertActiveVersionsPresent` also requires every version ID referenced by ANY
deployment in the full `GET /deployments` history (active, gradual splits,
historical deployments, and rollback) against the version inventory. Deployment
pagination requires an explicit empty terminal page within the read bound. Missing
historical IDs refuse by default. Enabling an app's historical-only HTTP 404
exception requires Iris approval and the exact error code and message confirmed
from the version-detail endpoint. Active and rollback IDs require membership.
Residual & compensation: a metadata-free silent truncation of an undeployed
version is an accepted residual. Both October Calendar attempts failed at upload.
Run `40428329193` recorded Cloudflare error `10021`. Run `40413173161` has no
captured provider error. Before the Calendar
dispatch, Automations performs a one-time release-day manual audit with a
read-only Workers Scripts Read token (two `/versions` pagination passes with
`per_page=100` and a small `per_page` whose lowercase ID sets must match, plus
paginated `GET /deployments`, inspecting every listed version’s SHA and digest,
recording counts/IDs in release notes, revoking the token,
and stopping if any version carries an October SHA or digest). Upload admission
also re-reads the live deployment id and version split before uploading
(`assertLiveRollbackUnchanged`), refusing with zero writes on any drift since
preflight. Continue checking
other history; a later started pending replay remains fenced. Keep run, job,
artifact and receipt fixtures independent, and run the 46-mutant harness
(22 predicates + 18 predicate/guard mutations + 1 model-based invariant + 5
`wave1-native-production.mjs` call-site guards:
`node scripts/ci/wave1-native-resolution-mutations.mjs --out <file>`)
when changing resolution matching or preflight/upload guards.
A version staged by hand has no receipt, so a `staged-never-served` record proves
it from deployment history instead: the exact version, one pinned deployment that
named it at 0%, and the pinned serving version alone at 100% now. It exempts that
version from the newer-inactive check only, never as a match for the source being
released. Run `node scripts/ci/wave1-native-staged-never-served-mutations.mjs`
when changing that matcher.
Upload diagnostics retain only allowlisted process/code fields and bounded,
sanitized provider messages or one ERROR headline. Never retain raw child output
or error causes, and never infer write failure from a diagnostic alone. See the
publisher runbook for redaction limits and independent review requirements.
The public repository exposes workflow logs and receipt artifacts. Unknown
unlabelled secrets below 24 characters cannot be reliably detected. Scrub known
values on raw and ANSI-stripped input, then after control normalization. Bound
each analyzed line to 4,096 characters and discard any trailing partial token
run on clipping. Parse only the last code suffix with an anchored suffix regex;
never match an ambiguous whitespace prefix. Redact supported query/credential
values and collapse maximal workflow-command marker runs. Known-token whitespace
and control runs are unbounded within the input budget; only code-suffix units
are bounded. See the runbook's exact grammar and specific one-MiB performance
fixtures; arbitrary encodings are unsupported. Never rely on artifact
privacy. Publisher import or scanned-file moves require the full root-script
collector as well as focused tests: temporary-copy dependency lists and the
shrink-only CLI usage inventory can fail outside check:changed's selected files.
For a failed read-only preflight, use the check and target in the job
summary and its `production-preflight-failure` artifact. Keep the diagnostic
receipt separate from the publication receipt used by the replay fence.
Retain only reviewed resource names, bounded status and count metadata,
and allowlisted child metadata. See the
[Wave-1 publisher runbook](../../../../../apps/docs/build/devops/github-actions-runbook.mdx#independent-wave-1-releases).

Prefilter direct dispatches with their app-bound run title or exact-source
artifact evidence. Keep planner runs and ambiguous legacy dispatches in
the replay walk. Verify the current job and stop on the newest accepted
publication, confirmed restore or verified owner baseline. A complete empty
walk still requires the serving-source and rollback proofs. Calendar, Drive
and Finance require a [reviewed baseline](../../../../../apps/docs/build/devops/github-actions-runbook.mdx#establish-a-calendar-drive-or-finance-publication-baseline)
for a new upload. Audit older run metadata for late attempts before using
the cutoff. The walk admits six concurrent REST reads and records the last
safe read coordinates when the time, pagination or REST budget refuses.

A matching version needs a distinct earlier rollback. Bound all preflight reads
under one deadline, filter attachments to the Worker across all account zones,
and pass only the CLI environment it needs. Dry-run output belongs outside the
sealed artifact; preserve archive rejection of hidden output. No canonical
marker is emitted before the later routing flip and hosted acceptance.
Native upload configs explicitly disable source maps in both profiles. Before
uploading, measure actual token-free dry-run output and retain the sanitized
measurements in the receipt. Enforce documented Paid limits pinned to the checked
date/URLs in `wave1-native-upload-limits.mjs`; gzip size is informational, and
startup CPU still needs hosted native acceptance. Keep maps sealed for later
external tooling. A bootstrap upload never qualifies the native payload.
Original and restored qualification must call `wave1-native-publish.mjs dry-run`
so both enforce the upload limits. Qualification has no environment membership or
forwarded credentials; trusted-main staging builds read the two public repository
variables. Keep protected environments and deploy/control tokens on publication only.
Use a backward scan for partial-token removal at line and capture boundaries;
do not reintroduce an unanchored trailing-run regex. Keep the no-write
resolutions append-only: the October Calendar receipts for runs 40413173161 and
40428329193 each have a split-baseline record, and every split record must pass
all 22 predicate mutations.
Run [`scripts/ci/wave1-native-production.test.mjs`](../../../../../scripts/ci/wave1-native-production.test.mjs) for counting transport/CLI,
no-route profile, held-policy, unknown-outcome and workflow-secret regressions.

## Ops Hub (P0, publication held)

Ops Hub uses the cf/Vite native Worker template with a SQLite OpsHub namespace.
Its dedicated validation workflow has no deploy job or deployment credentials.
Run source acceptance with apps/ops-hub/scripts/verify-worker-runtime.mjs; it
uses isolated persistence and disposable fixture keys. The gateway shares only
the portable protocol export. See the internal ops runbook (org/lanes/internal-docs)
for strict signed envelopes, request/storage budgets, retention, tombstone erasure
and the disabled-state alarm fence. Hosted acceptance and publisher sample approval
remain independent release gates. Do not infer deployment authority from CI wiring.

The initial publisher contract is v2: decisions have stable IDs and a five-field
security projection; quota history uses two-minute buckets with seven-day retention.
Use the bounded dimension registry and indexed bucket-endpoint reads rather than
full-history DISTINCT/GROUP BY scans. Preserve the hourly alarm across heartbeats;
batched catch-up cleanup must make persisted progress and stop after content erasure.
The workerd suite and real-SQLite maintenance tests cover these boundaries.

For SQLite DO counters and purge batches, count SQL RETURNING rows, never cursor
rowsWritten: workerd counts index writes in that billing metric. Node SQLite can
mask the difference. Retain the real workerd regression for duplicate buckets,
transaction rollback and restart alongside statement-bound SQLite tests.

Disable is not erasure: retain content, reject every non-status route with 503,
and continue only bounded retention cleanup without staleness updates. Explicit
DELETE erasure clears content and stops alarms; it must run before disable under
the strict non-status 503 contract. Arm maintenance before accepting durable data
and preserve the existing deadline across heartbeats. Export must honor the same
30-day idle horizon as ordinary reads, independently of when the alarm runs.

When adding a Worker to CODEOWNERS, register its folder in
[`scripts/ci/security-paths.js`](../../../../../scripts/ci/security-paths.js) and run `security-codeowners-sync.test.js` plus
`security-paths.test.js`. The cross-check guards native ownership against security
classification drift; the changed-file planner may not select it for a CODEOWNERS edit.

## Validated release recipe records

Release recipe records belong inside `wave1-native-profiles.json` so the existing
artifact `policySha256` binds their bytes. The shared closed-record validator in
`release-recipe-config.mjs` validates public inputs, secret names, bounded smoke
cases and the platform extension. Each publication path asserts its build
script against the committed package manifest and compatibility date against Void.
A record changes policy bytes even when emitted publication config stays identical;
reseal sealed unpublished artifacts after any policy change. Compare serialized
profiles and publication configs against the base with deterministic emitted-config
fixtures, then run wave-1 tests individually on an admitted secretless host.

Queue adapters use the injected deploy authority port. Missing authority fails
closed; recipe scripts must not create a scheduler, queue directory or direct
provider fallback. Queue admission and source qualification do not authorize route
attachment or promotion.

`release-cf-queue.mjs` is the offline `cf-wave1` port adapter. `cfQueueJob` derives
production target identity from the reviewed record and account; submit/stop
functions call only the injected authority. `runCfPhase` requires durable intent,
a current grant and fresh confirmation before an injected phase effect, and another
confirmation before checkpointing success. A completed receipt is reused; an unknown
receipt requires authority reconciliation. A post-effect failure returns an unknown
receipt even when authority persistence is unavailable. Rollback requires an
explicit authorization reference and deployment readback equal to the recorded
preimage. Phase executors must preserve the producer's policy/environment, seal,
restored qualification, token and scan guards. No executor or live authority is
installed by importing this adapter. Run `release-cf-queue.test.mjs` separately for
the fake-authority boundary; these tests do not certify a distributed queue or a
production rollback.

Release record validation binds production-only vars to qualified source vars,
rejects production origins in staging vars and cross-checks legacy identity/secret
fields against the recipe. Smoke paths resolve against a fixed admitted origin;
backslashes, encoded slashes and foreign origins are refused. Public Supabase
origins require an explicit pin.

Queue payloads derive account and shared target aliases from committed policy;
caller records must equal that policy. `recipeDigest()` binds the adapter, payload,
error, validator and profile modules. Rollback is a standalone job. Executors get
an AbortSignal and `checkFence`; call the fence after blocking steps and before
another provider effect. A monotonic deadline bounded by the job duration and
lease aborts local execution and requests durable stop. UNKNOWN keeps the target
fenced for reconciliation; worker capacity release does not permit replay.
Terminal typed refusals before provider contact retain guard code, phase and
failure class. Existing phase receipts are returned unchanged, and rejected grants
never checkpoint a replacement result. Payload and receipt schemas refuse nested
credentials; secret-name metadata remains distinct from credential values.

### Executor error and lease contract

`RecipeFailure.providerContacted` defaults to the adapter's effect state, including
when the error is typed. Entering the executor makes omitted contact metadata
conservative: executor/verification/fence/timeout/authority failures reconcile as
UNKNOWN, even if they explicitly claim no contact. Only policy, validation,
approval, lock or worker refusals with explicit `providerContacted: false` may be
terminal pre-contact failures. The executor must establish that refusal before
any provider call or child publication process. Never infer no contact from a
message match or an arbitrary subprocess exit code; a repeated guard after a
provider call must retain contacted/unknown semantics.

Executors must translate local producer guards into fixed typed failures before
the effect boundary: publication holds; app/mode/profile and exact source/ref/event
admission; protected environment identity; credential-name/scope and missing or
forbidden credential checks; artifact/seal/lock/policy digest verification;
route-free config and public-input equality/provisioning; sensitive-path, secret,
mail import and upload-budget checks. Topology, secret readback, version-history,
rollback-baseline, existing-operation and post-upload verification failures occur
after provider contact and cannot be relabeled pre-contact. Keep their original
cause codes and require reconciliation whenever acceptance is uncertain.

Lease renewal replaces the lease deadline while retaining a fixed monotonic job
budget. Executors call `checkFence` after blocking steps to renew that lease;
renewal cannot extend the maximum job duration. Payload/receipt credential scans
recognize provider prefixes and separator-delimited token runs. Identifier and
digest exceptions use exact field, shape and reviewed reference formats.

Credential scanning splits on colon, slash, hyphen, underscore, dot, equals, plus,
at-sign and whitespace, and also scans maximal hex/base64/base64url runs.
Hex runs of 32 or more characters are refused independently of entropy outside
exact declared identifier/digest positions. Other alphanumeric segments of 32 or
more characters are refused unless they match readable camelCase/PascalCase,
with at most 8 words and 48 characters total, and each word capped at 24 letters
including its initial capital. Runs over either total limit fall through to the
opaque/token checks. This readable
casing exception runs before the mixed-token entropy check. Other mixed token
segments of 30 or more characters are refused at character entropy >=3.5;
opaque compound base64/base64url runs and Origin-CA-shaped values are also refused.
Canonical UUID tokens are admitted anywhere, including `job-<UUID>` and provenance.
Ordinary kebab-case words are judged segment by segment; separators never
concatenate UUID groups into a hex run. Short digit/year and digit-bearing word
segments are admitted. Only committed worker names and origins are exempt in
target fields. An arbitrary `id` key grants no exception.

Reviewed reference formats are `workers/<reviewed-worker>/{deployments,versions}/<UUID-or-32hex>`,
`cf-wave1/<reviewed-app-or-worker>/{version-readback,deployment-readback}/<UUID-or-32hex>`,
and `readback/<reviewed-app>/<UUID-or-32hex-or-64hex>`. All three forms may have the
fixed `cloudflare:` prefix. Only readback/checkpoint reference fields admit these
paths; approval references and provider IDs do not admit arbitrary hash paths.
Artifact IDs admit UUID/32-hex/64-hex or canonical HTTPS on the app record's exact
canonical origin with the exact `/sealed/<64hex>` path. Stored URL bytes must
equal their canonical serialization; ports, encoded path segments, dot segments,
userinfo, query and fragment are refused.

Residual risk: syntax cannot distinguish a credential from a genuine identifier
with the identical bytes. A secret shaped as an admitted 32-hex/UUID ID, a SHA
in its declared digest field, or a 64-hex readback/artifact digest can still pass
in that exact position, including an R2 secret key deliberately mislabeled as a
digest. Producers must derive these values from reviewed provider responses or
authority-issued records, never from free-form caller data or credentials. The
live authority must verify reference ownership, source and target before storing
receipts. This filter is defense in depth, not proof that metadata contains no
secret. UUID-shaped secrets in any position and ordinary-word-shaped compound
values remain ambiguous. Random letters-only strings can accidentally match
bounded camelCase: a synthetic 32-character base52 sample observed a rate near
4×10⁻⁴; a base62 sample observed about 2×10⁻⁵, only for digit-free matches.
These distribution-specific measurements
are not a bound on adversarial input. Values inside both caps remain ambiguous;
for example, two 24-letter words fit the readable exemption. Unprefixed opaque values of 30 characters or fewer
remain a residual risk. Secrets fragmented into runs of 30 or fewer characters
and chained UUIDs can also pass; reference provenance remains mandatory.
Recognized credential prefixes are rejected even at shorter lengths.

Unsupported reference shapes fail safe to UNKNOWN and retain a validated provider
ID: unreviewed hash paths, `readback:` hash refs and dashboard URLs. UUID-bearing
refs and ordinary readable slugs are admissible without a structured hash exception. Pin an executor's exact reference format
before wiring it; no live authority/executor is activated by these checks.
Provider identities are validated and retained before other outcome fields are
checked so malformed readback data cannot erase reconciliation evidence.
Thrown error metadata is read defensively. Once an effect completes or loses its
fence after entry, renew/checkpoint errors always record providerContacted true,
including typed errors that incorrectly claim a pre-contact refusal.
