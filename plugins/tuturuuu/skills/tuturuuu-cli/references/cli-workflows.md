# Tuturuuu CLI Workflows

## Installation

Use an existing Bun runtime when available. If Bun is missing and autonomous
installation is appropriate, run the platform-specific installer:

```bash
curl -fsSL https://bun.sh/install | bash
```

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

Then install the published CLI:

```bash
bun i -g tuturuuu
```

Verify:

```bash
ttr help
ttr --version
ttr workspaces --help
```

Inside the Tuturuuu monorepo, `bun ttr ...` invokes the trusted global `~/.bun/bin/ttr` through an absolute path. Never use workspace `node_modules/.bin/ttr` for operational commands.
After global installation, use `ttr ...` directly. Do not diagnose `bun ttr login`
as a registry install failure: Bun interprets that form as a workspace package-script
lookup, so inspect the local script and its error first.

Check an older installation using only `ttr --version` or its package.json.
Do not probe upgrade-subcommand support by invoking `ttr upgrade list`: old
parsers can silently perform a global install instead. Drain shared-host jobs
before upgrading. Bare upgrade installs npm `latest`, not main; check dev
publication with `npm view tuturuuu@dev version` or the SDK dev workflow.
Supported `upgrade list [--json]` is read-only, and unsupported upgrade flags or
arguments must fail with usage before an installer runs.

`ttr upgrade install <version>` installs runtime dependencies from the verified
tarball's manifest and preserves the original package files. It validates npm
package names and registry dependency specs, then gives Bun a staging manifest
containing only runtime dependency fields. This supports older tarballs that list unpublished
development dependencies. Reproduce install failures in a disposable home,
prefix and Bun cache. See the
[SDK upgrade reference](../../../../../apps/docs/reference/packages/sdk.mdx).

Upgrade with:

```bash
ttr upgrade
```

With an active side-by-side store (`~/.tuturuuu/cli/current`), bare
`ttr upgrade` installs npm `latest` next to the current release and activates
it only when it is newer; it never runs `bun i -g` and leaves a globally
installed package unchanged. Without an active store it upgrades the existing
global install with `bun i -g tuturuuu`. Roll back with
`ttr upgrade activate <previous>`.

## Scoped Help

Help is intentionally scoped so humans and agents can ask for the smallest
relevant surface before running a mutation:

```bash
ttr --help
ttr upgrade --help
ttr calendar --help
ttr calendar events --help
ttr finance --help
ttr finance wallets --help
ttr finance transactions --help
ttr workspaces --help
ttr tasks --help
ttr tasks create --help
ttr task-templates --help
ttr task-templates import --help
ttr task-templates export --help
ttr tasks done --help
ttr tasks close --help
ttr tasks update --help
ttr tasks move --help
ttr help tasks create
```

Help commands should not require login, should not read or write the CLI config,
and should not check the npm registry for updates. This keeps `--help` safe in
first-run, CI, and headless environments.

## Upskii QA

Use the default production QA profile for top-level Upskii commands. The
[fleet procedure](../../../../../apps/docs/reference/packages/cli-fleet.mdx#upskii-qa-operator-procedure)
covers macOS and Linux profile setup, the external CLI workaround and the
legacy Keychain entry. Use the
[QA accounts runbook](../../../../../apps/docs/build/development-tools/qa-accounts.mdx#upskii-disposable-fixtures)
to reconcile a receipt by exact run and UUID before creating a replacement.

## Common Commands

In a source preview, `bun packages/sdk/src/cli/index.ts backlog search help --lang en|vi --json` and
`bun packages/sdk/src/cli/index.ts backlog search model-status --json` use the native offline entry before
login. Status without `--runtime-dir` performs no model load/download. Lexical
queries use an explicit `--db`. Indexing scans the full projection and rebuilds
all lexical documents. It reuses vectors only for identical record IDs and
versioned full-record content hashes under the same source UUID, projection
version, and authenticated runtime fingerprint. Membership, provenance, content,
or runtime changes invalidate affected vectors; deletion omits records and
runtime absence or revocation removes semantic vectors. A newer cached revision
or equal-revision snapshot drift denies reuse. An older content policy requires
one rebuild. This is snapshot reconciliation, not an event delta feed.

Read `reused`, `computed`, `removed`, and `invalidated` as this index command's
counters. `embedded` counts committed vectors, bounded to eight documents.
`incremental` means reuse eligibility; projection scans and lexical rebuilds stay
full-snapshot. `modelLoaded` requires a successful non-injected embedding return
in this command. Zero-compute reuse authenticates the runtime without loading
the model. `embeddingAttemptsThisCommand` and
`successfulEmbeddingsThisCommand` describe only this command. A later failure can
commit zero vectors after an earlier model load;
no partial semantic cache is published.

Structural cache, projection, and source conflicts are errors. Only runtime
embedding failures and capacity failures use lexical fallback. Publication
rereads UUID, revision, snapshot, version, and cache permission. Queries require
the current snapshot and exact document ID/content keys; an old content policy
returns `stale-content-policy` with lexical fallback. Candidates never authorize
closure or merge. Source qualification is separate from engine execution, npm
packaging, and model-runtime admission. See `apps/docs/reference/packages/sdk.mdx`.

```bash
ttr login
ttr login --copy
ttr upgrade
ttr -v
ttr whoami
ttr whoami --json
ttr box setup
ttr workspaces
ttr workspaces --json --no-update-check
ttr workspaces use
ttr task-templates list
ttr task-templates export bug-report --file .tuturuuu/task-templates/bug-report.md
ttr tasks create --template bug-report --list <list-id>
```

Use JSON output for agent workflows:

```bash
ttr whoami --json --no-update-check
ttr workspaces --json --no-update-check
```

Use human output for interactive work:

```bash
ttr whoami
ttr workspaces use
```

Omit IDs in a TTY to select with the keyboard:

```bash
ttr workspaces use
```

The CLI defaults to the `personal` workspace after login and when no workspace
has been selected.

Interactive picker rows use one-based indexes and tier/status badges before the
name, such as `[FREE] Tuturuuu` or `[PRO] Personal`.

## Devbox Bootstrap

Use `ttr box setup` before offloading heavy workflows to a self-hosted devbox
runner. The command first checks whether the current directory is a valid
Tuturuuu platform checkout. If it is not, interactive setup can clone into a
nested `tuturuuu` directory, while non-interactive setup should pass
`--clone-into <path>` explicitly. It runs `bun install --frozen-lockfile`,
starts local Supabase with `bun sb:start`, reads `supabase status -o json`, and
writes redacted local Supabase connection values into ignored
`apps/*/.env.local` files.

```bash
ttr box doctor
ttr box setup
ttr box setup --dir .
ttr box setup --dir . --clone-into ./tuturuuu
ttr box setup --dir ~/Documents/tuturuuu
ttr box setup --agent --service --runner-name "$(hostname)-devbox" --yes
ttr box upgrade --runner <runner-id>
```

`ttr box doctor` is read-only. Use `ttr box setup --yes` only when the host
should install detected missing prerequisites through its package manager.
Runner registration and boot-starting system service installation require
explicit `--agent`/`--service` flags or interactive confirmation after setup.
Runner heartbeats update the Infrastructure > Devboxes control surface with
CLI/runtime versions, Docker/Git versions, OS, CPU, RAM, load average, and
uptime. Use `ttr box upgrade --runner <runner-id>` to queue `bun i -g tuturuuu`
on a specific runner through the same brokered run path.

## SDK Client Surfaces

The CLI should call the SDK user-client surfaces in `packages/sdk/src/platform.ts`
and adjacent `platform-*.ts` modules. Keep command handlers focused on parsing,
payload construction, rendering, and config/session concerns. Put authenticated
API details in SDK client helpers or `packages/internal-api/src/*` helpers.

Task-template commands use the same boundary. Keep workspace-stored template
CRUD and instantiation in `client.tasks`, and keep local markdown parsing,
frontmatter validation, and import/export helpers in focused `packages/sdk/src`
modules. `ttr tasks create --template <key-or-path>` should resolve workspace
template keys or `.tuturuuu/task-templates/*.md` files, then apply explicit
task-create flags as overrides.

When a new command group becomes substantial, split focused modules under
`packages/sdk/src/cli/` before the command file grows too large. Keep public
exports in `packages/sdk/src/index.ts` aligned with new SDK clients and payload
types.

## Calendar CLI

Calendar commands use the selected workspace by default and should go through
`client.calendar`, backed by `packages/sdk/src/platform-calendar.ts`. Use
`--workspace` or `--ws` for explicit workspace targeting. Keep stdout
machine-readable under `--json`; human output should use calendar-specific
tables for events, calendars, categories, accounts, provider calendars,
connections, sources, and schedulable tasks.

Time input is exact ISO datetime only. Do not add natural-language parsing to
`ttr calendar`. `events create` requires `--start` and exactly one of `--end` or
`--duration-minutes`. `events update --duration-minutes` requires `--start`.
Source flags map directly to API payloads:
`--source-provider tuturuuu --calendar <workspace-calendar-id>` or
`--source-provider google|microsoft --connection <connection-id>`.

Provider calendar discovery routes used by the CLI must accept calendar
app-session auth and still perform explicit workspace membership checks. Do not
wire legacy browser-session-only import or active-sync routes into the CLI v1
surface.

```bash
ttr calendar --help
ttr calendar events --help
ttr calendar events list --start 2026-06-11T00:00:00Z --end 2026-06-12T00:00:00Z
ttr calendar events create "Focus block" --start 2026-06-11T09:00:00+07:00 --duration-minutes 90
ttr calendar events update <event-id> --title "Focus block" --locked true
ttr calendar sources list
ttr calendar sources use --source-provider tuturuuu --calendar <calendar-id>
ttr calendar calendars create "Team" --color BLUE
ttr calendar categories reorder --json-payload '{"categories":[{"id":"...","position":0}]}'
ttr calendar accounts list
ttr calendar auth google
ttr calendar provider-calendars list --account <account-id>
ttr calendar connections create --calendar-id primary --calendar-name "Primary" --account <account-id>
ttr calendar schedule preview --window-days 14 --timezone Asia/Ho_Chi_Minh
ttr calendar calendars reset --yes
```

Guard destructive calendar resets behind `--yes`; without confirmation, the CLI
should fail before making the request.

## QA Test Users

Use `ttr qa users` when automation needs real signed-in accounts in a deployed
environment. Accounts are disposable, carry an immutable `app_metadata.qa_test`
marker and a reserved `qa+<run>-<n>@` address, and are deleted at the run's
expiry (15 minutes to 72 hours). The operator needs `manage_qa_test_users` in the
root workspace (root admins hold it) and a verified staff `ttr login` session.

```bash
ttr qa users create --count 1 --staff --tier pro --purpose meet-rehearsal --ttl 24h --workspace
ttr qa users create --count 40 --run <run>
ttr qa users list --run <run> --json
ttr qa users session <userId> --origin https://meet.tuturuuu.com
ttr qa users cleanup --run <run>
```

Create the host first: the first account owns the run workspace. Passwords go
to the macOS Keychain (service `tuturuuu-qa`) or a `0600` file; sessions go to
`~/.tuturuuu/qa/<run>/<userId>.storage-state.json` for Playwright. Never print,
paste or commit these files; pass their paths. Clean up the run when the QA pass
ends instead of waiting for expiry. QA accounts never pass staff checks; only
Meet hosting admits an unexpired `--staff` host, so give hosts `--tier pro`. See
`apps/docs/build/development-tools/qa-test-users.mdx`.


For Upskii, the default production QA profile is shared by the top-level QA
commands and `ttr external upskii qa --env prod`. Both fall back to the existing
fleet macOS Keychain entry. Account issue and session support 60s to 7200s.
`ttr qa seed-class <teacher-user-id> --product upskii --yes` provisions one
private release-smoke class for an active QA teacher. Reconcile an unknown
result in the provisioner audit. E3 consent stays in the browser-bound PKCE flow.

## Accounts

Use `ttr accounts` for platform account administration and the bounded fleet
QA workflow. Use `ttr accounts status --operation <operation-id>` to reconcile
an ambiguous write. An enrolled runner uses its secret store and `--fleet` on
test commands. Never accept a credential as an argument or display a token.
Keep the Accounts token audience separate from the human CLI session. Human
disable, enable, and deletion depend on D292.

See the [CLI examples](../../../../../apps/docs/reference/packages/cli-fleet.mdx#accounts)
and [Accounts policy](../../../../../apps/docs/platform/features/account-management.mdx)
for live authorization, test quotas, and retention checks.

## Monorepo Behavior

The Tuturuuu monorepo contains a workspace package named `tuturuuu` under
`packages/sdk`. From the repo root, Bun resolves that package name to the local
workspace package. Use `bun ttr ...` for the trusted global wrapper and `ttr ...` for the
globally installed CLI.

## Companion Workflows

Use focused CLI skills for command families:

- `$tuturuuu-cli-tasks` for `ttr tasks`, `ttr task-templates`, task
  board/list/label discovery, task capture, compact task output, completion,
  closure, movement, reusable task-template import/export, and task
  verification.
- `$tuturuuu-cli-finance` for `ttr finance`, wallet/transaction/category/budget
  and recurring CRUD, analytics reads, pagination, explicit-workspace finance
  diagnostics, and finance SDK response normalization.

## Local validation resource control

When concurrent sessions overload a developer machine, use the opt-in local
`ttr resources` command group. It needs no login. Inspect with `setup --dry-run`,
then register explicit project roots (`--root` may repeat) and the user's shell.
Linked worktrees inherit repository scope. Setup backs up shell files; do not
change active projects' source or kill jobs to impose limits.

- `ttr resources setup --root <repo> --shell zsh` installs per-user shims.
- `ttr resources status --json` reports the shared queue and adaptive limits.
- `ttr resources run -- <command>` explicitly queues any finite validation.
- `ttr resources monitor --seconds 60` captures JSONL without raw arguments/env.
- `disable`, `enable`, and idle-only `uninstall` provide reversible control.

One job is admitted per user, Turbo tasks are serial, and Vitest/Cargo workers are
bounded independently. New admission waits for memory pressure to clear. Nested
commands reuse the slot through process ancestry, including when Turbo filters
environment variables. Existing jobs and absolute executable paths may bypass
new shell configuration. This is cooperative scheduling, not a memory cgroup.
Prefer remote `ttr box` validation for broad checks; verify the runner's actual
host because same-machine runners and containers are not resource offload.


### Turbo summary ownership

Snapshot `.turbo/runs/` in the spawn hook after admission, never at enqueue or
plan time. Keep stdout/stderr inherited and finish on process exit; output pipes
held by an escaped process must not hold a resource lane. Report only one new
JSON file with an ID matching its basename. Preserve all pre-spawn files, skip
zero or multiple candidates, and skip a command cancelled before spawn.
`resources-summary-lifecycle.test.ts` exercises the queued cancellation, spawn
snapshot and escaped-child boundaries; `resources-turbo-summary.test.ts` covers
file selection, ID validation and user-owned summaries.

### Resource offload failure boundary

For `resources run --offload`, permit local fallback only before creation or
following an explicit server rejection that proves no run was created. Preserve
SIGINT/SIGTERM through every creation outcome (130/143), including 403 responses.
Validate success acknowledgements inside the remote-follow boundary; retain any
known run ID for cancellation and never replay an uncertain write locally.
Bound each control-plane request, propagate its AbortSignal through the SDK, and
check cancellation and the overall deadline between log pages. Keep stop requests
bounded independently of an already-aborted follow signal. A failed stop remains
unconfirmed; direct the operator to inspect the original run before retrying.
Treat a 503 carrying `code: DEVBOX_IDEMPOTENCY_UNAVAILABLE` as a definite
rejection (no run was written) and queue locally; any other 503 is ambiguous.
Send a per-offload operation ID as the create `idempotencyKey`. When an
acknowledgement is lost, cancel through `runs/stop-by-key` within a bound, or
print the key. Submit envelopes only to runners that advertise the matching
`protocols.commitRun` version. Use `resources-offload-interruption.test.ts`,
`resources-offload-operation-key.test.ts` and
`resources-offload-protocol.test.ts` for these regressions. Use
`store-run-logs.test.ts` to check that the per-run sequence cursor neither skips
nor repeats a line that commits late.
