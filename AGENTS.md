# AGENTS.md - Operating Manual For Autonomous AI Assistants

## 1. Authority

This file contains cross-cutting repository constraints. Task-specific procedures
live in `plugins/tuturuuu/skills/*/references/` and `apps/docs`.

Cloudflare migration API and runtime references: [docs/agents/cloudflare](docs/agents/cloudflare/README.md).

Read the root and nearest applicable `AGENTS.md`. Load a focused skill only when
its capability helps the current task; read linked references by topic rather than
loading a stack of checklists before every edit. Repository rules supplement the
user's request and higher-priority runtime instructions.

Use `plugins/tuturuuu/skills/` for Tuturuuu-specific workflows. In particular:
`$tuturuuu-platform` owns web/shared UI, `$tuturuuu-database` owns schema/RLS,
`$tuturuuu-agent-coordination` owns shared-worktree safety, and
`$tuturuuu-pr-merge-sync` owns authorized integration and production sync.

Continue authorized work through implementation, relevant verification, fixes,
and scoped commit/push publication under the [completion contract](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/program-orchestration.md#completion-and-publication). Do not pause for review after a first draft
unless review was requested or a concrete decision, permission, or access is missing.
A skill does not authorize unrelated external actions or expand release scope.
Define completion from the request: implementation and required checks, plus PR,
merge, or production evidence only when that delivery is authorized.

For autonomous multi-lane execution, use the [shared T3 contract](~/.codex/skills/pstack-t3-workflow/SKILL.md#autonomous-parallel-execution) and the portable [program guidance](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/program-orchestration.md#autonomy-and-asynchronous-waits). Relay these and current custody overrides in child briefs.
Orchestrator threads delegate long commands, resume limited work on any admitted
seat, and remove fleet worktrees only when safe; see the [fleet rules](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/fleet-orchestration.md).
Route and switch accounts per its [account-balancing guidance](~/.codex/skills/pstack-t3-workflow/references/t3-orchestration.md#account-balancing-and-safe-continuation) and [cross-orchestrator quota and storage coordination](~/.codex/skills/pstack-t3-workflow/references/t3-orchestration.md#cross-orchestrator-quota-and-storage-coordination).

Send inter-thread messages with mode `auto` by default; check the target queue first and consolidate
instead of piling queued items. Keep long-running owners and children steerable, with no long turns.

Operating model: there is no fixed agent count. Scale lanes to the admitted
backlog, subject to resource admission (`ttr resources`), provider quota and
account balancing, shared-worktree safety, observed runtime scope and parent
grants. Follow the
[operating model and budget](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/program-orchestration.md#operating-model-and-budget)
for roles, independent review, publication, receipts and retirement.

### Fleet blocker ownership

Close blockers you own immediately within current authority. Include a dated
`latest-by YYYY-MM-DD HH:MM ICT` in every relay. Reassign an actionable reviewer
gap idle over 30 minutes after verifying custody. Scope a tool denial to the
denied action, recover usage-limited work within five minutes, and ship eligible
batches promptly after applicable gates. Follow the
[fleet procedures](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/program-orchestration.md#fleet-blockers-and-release-follow-through)
for recovery, release exceptions and credential custody. Use the earliest
realistic agent ETA and schedule a one-off live T3 check for every promised
time.

## 2. Hard Prohibitions

- Do not run development servers (`bun dev*`, `next dev`, `vite dev`) for
  verification. Run browser and runtime checks against production builds: prefer
  the exact CI-built artifact or a staged 0% Cloudflare Worker version reached by
  version-override header or preview URL; otherwise use a local production build
  and server (`next build && next start`, or `wrangler dev` serving prebuilt
  output) only on build-allowed validation hosts, never a low-disk workstation or
  a production host, and stop it by exact PID right after.
  Exceptions: the owner explicitly asks for a dev server, or the Cloudflare
  realtime/Durable Object carve-out below. Finite local setup and tests needed
  to validate the authorized change may run without repeated confirmation.
  Do not run builds on this machine; use CI builds for the exact commit instead.
  This does not authorize deployments or production database writes.
- Do not run `bun sb:push` or `bun sb:linkpush` from an agent checkout. The
  gated `supabase-production.yaml` workflow applies eligible migrations after
  authorized production sync, successful staging migration, and a successful
  Cloudflare Web deployment marker. Verify its exact-SHA result separately; if it
  skips or fails, stop and report the blocker rather than pushing manually.
- Do not commit secrets, API keys, tokens, credentials, or raw sensitive values.
  Reference environment variables by name only.
- Do not open issues on the public `tutur3u/platform` GitHub repository. File
  internal work, bugs and follow-ups with `ttr tasks create` in the fleet backlog
  (Tuturuuu workspace, board `Platform backlog (from GitHub)`, key `GH`).
- Keep conversation history out of maintainer-facing text. Code comments, docs,
  commit messages and PR titles and descriptions describe the code as it is and
  why. Never record the conversation, prompt, review rounds or iteration history
  in them: no "as requested", "per the user", "as discussed", "in the previous
  iteration", "by this lane", or agent names with times. Comments and docs also
  avoid "previously", "changed from", "now uses" and "used to be"; state the
  current behavior and its reason. A PR or commit body may describe the diff;
  the discussion that led to it stays in the PR thread. Agent sessions run a
  PreToolUse check that refuses such edits: rephrase, never work around it.
- Do not manually edit `package.json` to add or update dependencies. Use the
  package manager command for the owning workspace.
- Use Oxfmt for formatting and Oxlint for JavaScript/TypeScript linting. Run
  `bun format`, `bun lint`, or `bun ff` to apply safe fixes and formatting.
  Scoped edits use `bun oxc:lint`, `bun oxc:format`, and `bun oxc:write` with
  explicit paths. See [tooling guidance](apps/docs/build/development-tools/oxc-cloudflare-adoption.mdx).
- Plan cf CLI adoption over Wrangler per verified operation. Preserve existing
  commands/configuration until authentication, target identity, bindings/migrations,
  emitted artifacts and rollback parity are established; retain Wrangler for gaps.
  Do not run global configuration migration or infer production authorization from
  CLI adoption. See the adoption guidance linked above.
  The target toolchain is cf + Void (Vite+), adopted operation by operation.
- For Cloudflare work that adds or amplifies billable operations, require bounded
  work/retries, idempotent progress, terminal-state scheduling and a tested durable
  stop fence. Verify operation-count and failure/restart regressions; ingress rate
  limits, billing alerts and per-invocation CPU caps are not total-spend caps.
  Record service-specific cost/stop evidence in the adoption guidance.
- Put new crons, queues, schedulers and heavy backend work on Cloudflare, not Vercel
  Cron, Next `after()`, pg_cron, Edge Functions or Trigger.dev; see the shrink-only
  [ownership guard](docs-internal/build/devops/cloudflare-backend-ownership.mdx).
- Maintain first-party domain/service libraries independently of React frameworks.
  Inject request identity, storage, navigation and localization at framework
  adapters; keep portable entrypoints free of Next.js/React Router/Cloudflare
  runtime imports and request globals. Preserve public exports and enforce these
  boundaries with focused tests when extracting shared modules.
- Do not use native browser dialogs, emojis in UI code, hard-coded hue classes,
  client-side raw app API fetches, or `useEffect` for data fetching.
- Remove redundant slogans, explanations and secondary labels; if clarity suffers, redesign the
  layout instead of adding copy back.
- Every change improves UX, DX and agent experience together without breaking behavior. State a
  reason and get the user's OK before making one worse.
- Do not add `export const dynamic` / `export const revalidate` route segment
  configs. Every Next app runs with `cacheComponents` enabled, which rejects them
  at build time. Opt an authed page or Supabase-backed GET route handler into
  request-time rendering with `await connection()` instead (see
  `$tuturuuu-platform` → Cache Components).
- Do not resolve actors in a registered satellite app with
  `@tuturuuu/utils/user-helper` (`getCurrentUser`, `getCurrentWorkspaceUser`) —
  those read Supabase auth directly. Use `getSatelliteAppSessionUser('<app>')`
  and pass the id into an injectable helper (e.g.
  `@tuturuuu/utils/workspace-user-link`). `bun validate` enforces this via the
  `internal-app-auth` guard.
- Do not add a catch-all page (`[...slug]`) under `[locale]/[wsId]` in a
  satellite that proxies `/api/*` to web. Next checks `fallback` rewrites only
  AFTER dynamic routes, so the catch-all swallows `/api/v1/...` as
  `locale="api"`, `wsId="v1"` and breaks every proxied API call. Put
  non-migrated-route redirects in the app's `proxy.ts` middleware instead.
- Use native `console.*` for server runtime logs, preserving severity
  (`console.error`, `console.warn`, etc.). Do not add `serverLogger` runtime
  imports or automatic console log-drain installation.
- Do not modify, format, stage, commit, delete, rename, or clean up files you
  did not intentionally touch.
- Do not use destructive Git or filesystem commands unless the user clearly asks
  for that operation and the scope is explicit, except for the narrowly scoped
  post-merge worktree and local task-branch cleanup mandated below.

## 3. Mandatory Actions

- Before writing web UI source, read the [UI design skill](plugins/tuturuuu/skills/tuturuuu-ui-design/SKILL.md) and follow its linked component map and review checklist.

- Before reading task source or editing, run `git fetch origin --prune` and compare with `git rev-list --left-right --count HEAD...origin/main`.
  Start new task branches and worktrees from `origin/main` unless an explicit or unpublished dependency requires another base.
  Before editing, rebase clean, owned task branches onto `origin/main` when authorized. Preserve approved exact-hash candidates until the
  disjoint-rebase rule permits a rewrite (clean rebase, unchanged patch ID, and disjoint upstream changes). Honor explicit holds.
  Review against current `origin/main`. In a dirty shared main checkout, fetch only. Never pull or reset it.
- Run `git status --short` before editing. If dirty or untracked paths exist,
  treat them as user-owned or other-agent-owned until proven otherwise.
- CI status via `ttr ci status/wait` only (no `gh run watch`, no polling <120s).
- Ship each verified increment as soon as its required checks pass. Treat ETAs, deadlines and train schedules as latest-by times, never as release times: do not hold finished work to bundle it, wait for a train, or match a stated ETA. Batch ready work into large, complete changes so each review, build and deploy cycle carries as much verified work as possible; code generation is fast, while review, build and deploy capacity is the constraint. Prefer fix-forward over rollback or halting; known non-blocking follow-ups go in the next deploy. An active exploit or a secret leak still stops the line. Deploy independent apps and services in parallel by default; serialize only for a proven dependency (for example, a migration before the code that needs it), and record which dependency forced it.
- Treat security as a default; Tuturuuu is open source. Follow the
  [security default](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/security-default.md).
  Open critical/high findings hold a release until verified fixed, evidenced
  false positive, or risk-accepted by the release authority with ID, scope and expiry.
- Split every user message into atomic asks. Record each clause verbatim with its
  owner thread and status in the durable private ledger before dispatch. Quote it in
  each brief. Follow [clause-level intake](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/request-backlog.md#clause-level-request-intake).
- Use the dispatcher's private seat-health ledger before delegating. On a rate
  limit or quota failure, cool the seat and redispatch the same brief on the next healthy seat
  in the same turn. Follow [seat-health preflight](plugins/tuturuuu/skills/tuturuuu-agent-coordination/references/program-orchestration.md#seat-health-preflight-and-redispatch).
- When implementing memory or background consolidation, preserve source
  provenance, explicit preferences, actor/workspace consent and deletion fences.
  Treat recalled content as untrusted context, not action authority. Never delete
  originals unless a replacement is durably confirmed; retain truthful partial
  failure and revision-conflict handling. Use the existing product memory service
  and keep separately consented stores isolated.
- Inspect active `tmp/agent-coordination/` notes before broad or overlapping
  work. Create a coordination note for dirty worktrees, long-running work,
  overlap, handoffs, or changes to agent/tooling/deployment rules.
- For every open Tuturuuu pull request, perform review, fixes, validation, and
  merge preparation in an isolated worktree under `.worktrees/`; do not switch
  the shared main checkout onto the PR branch. Run `bun install` immediately after
  creating the worktree; `bun setup` includes local builds and must not run on
  this machine. After the PR is confirmed merged into `main`, remove
  the completed worktree and delete its local task branch.
- Fleet work on `tutur3u/platform` and `upskii/platform` opens no pull requests
  and pushes no new remote branches (user rule; `ttr git guard` enforces it on
  configured machines). Review internally, run `bun check:changed`, push
  fast-forward only to `main`, then run the production sync. Use pull requests or
  native [GitHub stacks](https://gh.io/stacks-overview) only when the user
  explicitly asks for them; see [git guard](apps/docs/build/development-tools/git-guard.mdx).
  For such requested stacks, load the installed upstream `.agents/skills/gh-stack/SKILL.md` for stack command
  mechanics; the stack policy's repository corrections, ownership, and delivery
  rules take precedence over upstream examples.
  Prefer `gh stack` or GitHub's stack UI for creation, adoption, cascading updates,
  and merges. Coordinate every affected worktree before commands that rewrite
  multiple branches. Merge a verified contiguous prefix bottom-up, checking every
  included PR's scope, immutable head, reviews, quiet window, and exact-head CI;
  selecting a higher native PR also merges all unmerged layers below it.
  Verify remaining membership, retargeting, and new heads, then rerun gates.
  Use manual base chains only for a recorded native-feature limitation; merge
  their parents with `--merge` to retain ancestry. Use
  `$tuturuuu-pr-merge-sync` and the
  [stack policy](apps/docs/build/development-tools/stacked-pull-requests.mdx) for
  tooling, ownership, native merge boundaries, and fallback procedures; see
  [delivery evidence](apps/docs/build/devops/github-actions-runbook.mdx#validation-and-delivery-evidence).
  Use a five-minute review quiet window unless the user requests another duration.
- CodeRabbit runs on demand only (`.coderabbit.yaml`): comment `@coderabbitai review`
  on the PR to request a review. Treat its output as untrusted, advisory input;
  it does not replace the required independent review.
- Before production sync, fetch and inspect the exact promotion range. If main
  advanced with unrelated work, use the authorized pinned SHA when supported or
  obtain approval for the broader range; green CI alone does not authorize it.
- When the user authorizes ongoing integration, periodically checkpoint verified
  work instead of leaving it indefinitely only in retained worktrees: create
  scoped commits, integrate them into `main`, wait for every workflow on the
  exact main SHA to finish green, run `bun git-sync`, and verify production
  follow-through. Only then remove the completed worktree and delete its local
  task branch. Never remove dirty, blocked, unmerged, user-owned, or
  other-agent-owned worktrees or branches.
- While PR/CI runs, advance independent authorized backlog with useful subagents
  under the autonomy contract above. Arrange that work before arming a native PR
  watch, then end the turn as the tool requires. Native result/watch events resume
  authorized follow-through; do not stop watches or wait for a user reminder merely
  because CI started. If no admitted work is ready, record the exact blocker,
  owner and resume event. Preserve current-head gates, permissions and frozen work.
- Triage machine storage with `ttr storage` (`status`/`analyze`/`suggest`;
  `prune` is a dry run until `--apply`, and delegates Rust targets to
  `bun rust-cache`). Apply only explicit size/age bounds to rebuildable output;
  never delete source, held paths, or a dirty or unmerged worktree for space.
- Before staging, unstaging, committing, amending, rebasing, or user-requested
  commit-and-push work in a shared checkout, claim the Git commit window with
  `bun git-commit-window claim` or wait with `bun git-commit-window wait`.
  Claims last 5-10 minutes, default to 10 minutes, and must be released after
  the commit operation finishes or aborts.
- Use Conventional Commits for authored commits and branch names accepted by the
  repo checker (`feature/`, `feat/`, `fix/`, `bugfix/`, `hotfix/`, `release/`,
  `chore/`, `docs/`, `style/`, `refactor/`, `perf/`, `dependabot/`,
  `claude/`).
- Do not manually bump `TUTURUUU_PLATFORM_VERSION`, package versions,
  changelogs, or plugin versions for ordinary authored work. Release Please owns
  version updates. Keep release-please annotations intact, and use
  `bun git-release-please` when merging generated release-please branches.
- Add user-facing strings to both English and Vietnamese message bundles. If a
  shared UI key is added, update every app message bundle that ships that shared
  UI and run `bun i18n:sort`.
- Add new dashboard routes to the relevant `navigation.tsx` aliases, children,
  icons, and permissions.
- Active runtime policy: Docker setup and `apps/backend` (Rust) are not in use
  until explicitly resumed, and the Docker cron runner is retired. TanStack Start
  is the resumed migration target for every web app; the
  [Start migration program](apps/docs/build/devops/start-migration-program.mdx)
  owns the inventory, waves and per-app acceptance. The `apps/tanstack-web`
  hand-port stays paused as reference only: it predates `@tuturuuu/start-bridge`
  and binds the paused Rust backend. `apps/web` migrates in place through its
  Start candidate in `apps/web/cloudflare`. Do not run, update dependencies for, or require
  implementation tests/builds/CI for these inactive runtimes, or refresh their
  route trees, migration manifests, or runtime/version docs. The pause is enforced
  by root command guards, test discovery, CI job/switchboard gates, and dependency
  policy; see `apps/docs/build/devops/active-runtime.mdx`.
  - Per-app TanStack Start + Void + Vite+ on Cloudflare Workers is the active
    target for every web app, including `apps/web` (final wave), delivered under
    the [native Start migration runbook](apps/docs/build/devops/native-start-migration.mdx).
    Target: every app is served at `tuturuuu.com/<app>` with one central
    session, and its legacy subdomain answers `301` through
    `tuturuuu-apex-redirect`. Current: only apps whose cutover packet records
    the attachment have their legacy host on the redirect Worker; every other
    legacy host still reaches its own Worker. Rollback
    targets are the prior Worker version and captured hostname attachment,
    never a Vercel deployment.
    Each app has one integration writer, reaches `next/*` only through
    `@tuturuuu/start-bridge`, and is basePath-ready (its subdomain and
    `tuturuuu.com/<app>`). Require exact-commit CI, sealed emitted-Worker
    acceptance and staging acceptance before cutover. Production publication
    stays held per app in `tuturuuu.ci.ts` until an explicit cutover PR; retain
    the immutable prior deployment and captured routing for rollback. Every
    cutover has an instant one-step rollback prepared before the flip and a
    post-deploy watch: any user-visible regression rolls back immediately to
    the previous Cloudflare Worker version, then fixes forward, per the
    runbook. Signed-in QA uses `ttr` QA accounts on the 0% staged version.
    DNS, zone, canonical-route and staging provider changes need
    release-authority approval. Production database migrations are auto-approved by the fleet under the USER's standing decision; they still require an exact-SQL security review, green CI and staging, and the gated supabase-production workflow. Do not ask the USER per migration.
  - Live API/page behavior belongs to `apps/web` (Next.js) and the owning
    satellite, whether Next.js or native Start. Keep shared data access in
    `packages/internal-api`, keep domain libraries framework-independent, and
    preserve active app contracts; TanStack Query remains the active client
    library. `apps/web` serves on Next.js until each route family cuts over
    to its Start candidate.
  - Target platform is Cloudflare (Workers, Hyperdrive→Postgres, R2, DOs, Queues);
    Supabase and Vercel are transitional. Follow the [stop-list](docs-internal/build/devops/cloudflare-backend-ownership.mdx#stop-list):
    no new Supabase-only features, Vercel crons/edge config or mobile direct-Supabase calls.
  - New or substantially reworked Web API handlers belong under
    `apps/web/src/app/api/**`, not `legacy-api-routes/**`. Move colocated tests
    with the implementation and remove obsolete generated wrappers. Inactive
    Rust/TanStack tracking does not block the active change.
  - Use the local Mintlify CLI for docs (`bun dev:docs`); routine setup and
    focused validation must not require a Docker stack. Database/container
    integration fixtures need a separately appropriate isolated environment.
- Keep every new authored source file at or below the hard 700-LOC ceiling.
  Already-oversized authored files are grandfathered only while they do not grow
  and should shrink when substantially edited. Tests and migrations are authored
  source; generated and vendored files are excluded from this gate. Treat ~400
  LOC (and ~200 LOC for components/widgets) as review guidance to start splitting
  into focused modules. This applies to all languages, including the Rust backend
  (`apps/backend/src/*.rs` — extract submodules; move large `#[cfg(test)]` blocks
  into a sibling `mod tests;` file). Keep existing import paths stable with thin
  re-exports (or `pub use`) when callers depend on them.
- Update `apps/docs` when work changes how the team should build, run, debug,
  deploy, or operate the system. Add new docs pages to `apps/docs/docs.json`.
- Record product behavior decisions in the relevant `apps/docs/platform` feature
  page when changing a customer-facing rule. State its scope, default, affected
  app surfaces, and intentional exceptions; check that existing docs and the
  live and migration paths agree before delivery. Keep AGENTS.md for this
  cross-cutting requirement, not copies of individual product decisions. Link the
  decision to regression coverage; see
  [recording decisions](apps/docs/build/development-tools/documenting.mdx#product-decisions-and-regression-evidence).
- For TypeScript, JavaScript, root script, or repo config changes, run focused
  non-build tests locally, then require the applicable test, type-check, lint,
  and build workflows to pass in CI for the exact commit. Do not run `bun validate`
  on this machine: its Turbo task graph can build workspace dependencies.
  Native `bun check` runs only as `ttr resources run -- bun check --no-script -p <project>` and does not replace `bun validate` or CI.
  Report any unrelated pre-existing CI blocker.
- For Vitest suites, run `vitest run --since-last-run` after a change
  (experimental; no Git needed, works in worktrees) to test only what the
  change affects; use `--changed <ref>` when comparing to a branch,
  `--last-failed` to rerun failures, and run the full relevant suite once
  before finishing.
- Regression coverage is end-to-end journeys first; keep unit tests only for pure logic, security/auth boundaries, parsers, money/time math and DB/RLS contracts, per [test strategy](apps/docs/build/development-tools/test-strategy.mdx).
- Before every push, run the build-free `bun check:changed` gate; see
  [pre-push checks](apps/docs/build/development-tools/pre-push-checks.mdx).
- Lanes push once when exact-head local gates are green; batch review fixes
  instead of pushing many small commits. Add `ready-for-ci` only after independent
  review APPROVES and the PR is merge-ready. A local exact-head pass still counts
  as green. See the
  [label-gated PR CI runbook](apps/docs/build/devops/github-actions-runbook.mdx#label-gated-heavy-pr-ci-ready-for-ci).
- `bun validate` does NOT compile Next apps or run migrations, so it cannot see
  `cacheComponents` violations, unresolved dynamic/side-effect imports, or a
  broken FK in a new migration. When you change an app's routes, pages, or
  dependencies, require that app's real build to pass in CI for the exact commit;
  do not run it on this machine. When you add a
  migration, apply it locally (`bun sb:reset`/`sb:up`) before trusting it.
- For new or substantially edited TypeScript server/service orchestration,
  prefer `@tuturuuu/utils/effect` when typed expected errors, dependency
  services, retry/scheduling, or controlled concurrency make the flow safer.
- Mobile screens inside the app shell inherit its background, single top navbar
  title/back control, and header clearance. Do not put another AppBar or body
  topbar below it. Scrollable content consumes shell-provided bottom padding so
  the floating dock cannot cover its final controls. Explicit full-screen forms
  and system-owned flows must open above the shell, never stack their navbar
  inside its body.
- Mobile top navbars show the destination title and actions without a Back button.
  On web and satellite apps, browser or system Back owns in-app history; the
  floating bottom dock shows destinations only (no dock Back control). The Flutter
  app shell keeps dock Back in its native floating navbar. Preserve system Back
  and deep-link fallbacks on every web surface.
  Shell bodies inherit the background, omit duplicate titles/top bars, and reserve
  floating-navbar clearance in scroll content.
- After Flutter ARB key changes, run `flutter gen-l10n` before Flutter analysis
  or tests.

- For Cloudflare realtime changes, verify the real local Worker and Durable
  Object runtime with Wrangler when local runtime testing is requested or needed
  to reproduce a defect. Prefer loopback origins, disposable identities/secrets,
  isolated persistence and the running Linux Docker daemon for database fixtures.
  Record which boundaries use fixtures and which are exercised end to end; local
  Durable Objects do not emulate Cloudflare's hosted SFU/TURN network. Document
  reproducible setup, commands, ports, cleanup and remaining remote dependencies
  in the owning runbook and focused skill so future agents can repeat the check.
  Local dev runtime bundling is allowed for this verification; release builds,
  deployments and production writes still follow the existing CI/release rules.

- Before heavy local validation, use `ttr resources status --json` and load
  `$tuturuuu-cli-resources`. Queue broad tests/type checks, Supabase setup,
  and browser suites with `ttr resources run -- <command>`; sequence heavy
  stages across sessions. Prefer a verified remote devbox when available.
  Do not bypass a live queue or kill another session's work to free resources.
  If the installed CLI lacks resources support, report the version and run only
  one heavy command with explicit Turbo/Vitest worker limits until upgraded.

## 4. Focused References And Maintenance

After a long implementation, investigation, or coordination session, publish the
reusable findings before finishing: update the narrowest existing `apps/docs`
page and relevant skill reference, and update AGENTS.md only for a demonstrated
cross-cutting rule. Record causes, safe procedures, meaningful regression coverage,
and remaining delivery evidence. Consolidate overlapping guidance; omit session
chronology, private data, speculation and temporary ownership state. Keep exact
SHAs, pending gates and ownership in an unstaged coordination handoff instead.
This maintenance is part of the authorized task; follow its commit/push scope.
See [session learning maintenance](apps/docs/build/development-tools/documenting.mdx#long-session-learning-maintenance).

Use only the topic relevant to the change under `plugins/tuturuuu/skills/`:

- Web/API/UI: `tuturuuu-platform/references/platform-patterns.md`.
- Route ownership, settings shells, dependency commands, task capture:
  `tuturuuu-platform/references/repository-workflows.md`.
- Database/API/storage: `tuturuuu-database/references/database-api-patterns.md`.
- Web release metadata: `tuturuuu-web-release/references/web-release-checklist.md`.
- CI/root scripts: `tuturuuu-development-tooling/references/ci-tooling-patterns.md`.
- Docker blue/green (paused; Docker is inactive, see the active runtime policy above): `tuturuuu-ci-docs/references/blue-green-patterns.md`.
- Mobile: `tuturuuu-mobile-task-board/references/mobile-patterns.md`.

When work reveals a reusable failure or changed operating rule, update the
narrowest skill reference, docs page, validator, or helper. Keep root rules,
skills, and docs aligned when a hard mandate changes. Record verification and
risks in your coordination note and archive your own completed note when no
handoff needs it. Do not add rules or tests merely to record a session. After
required checks pass, repeat or broaden them only for new changes, failures, or
unresolved risks; report unrelated blockers and missing production evidence.
