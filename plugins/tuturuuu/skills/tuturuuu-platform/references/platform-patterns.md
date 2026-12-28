# Platform Patterns

These patterns were moved out of root `AGENTS.md` so the root file can stay a
hard-policy index. Load this reference when implementing broad `apps/web` or
shared-package changes.

- For shared Worker failure logs, use the bounded fields and tests in
  [Worker failure logs](../../../../../apps/docs/build/devops/start-bridge.mdx#worker-failure-logs).

## Web And Shared UI

- Sorbet mobile shell (`MobileDock` in `@tuturuuu/ui`, below `md`): browser or
  system Back owns in-app history on web and every satellite. The floating dock is
  a centered destination pill only—no dock Back lane or long-press root shortcut.
  Flutter keeps its detached dock Back circle. Preserve deep-link fallbacks in
  `*-mobile-dock-location` helpers without rendering a Back control. Product scope,
  gutters, and dock tokens live in
  [Sorbet mobile shell](../../../../../apps/docs/platform/personalization/themes.mdx)
  and root `AGENTS.md` Mandatory Actions.

- Render an authorized native Tasks board snapshot in the initial HTML. Let
  browser persistence and optional preferences settle while the board is
  visible. Keep date text, overdue styling and drag description IDs stable
  through hydration and skip the entrance animation for an already-painted board.
  Bound server reads and keep completed optional reads only after board
  authorization. Unknown guest-share metadata grants no access. Use the same
  deadline for board entry and preserve a successful create when list cleanup
  stalls. Derive the automatic entry board's id from the workspace so
  cross-locale retries create one board. Bound the shell and app-root reads
  too: admission fails closed, optional profile and preference reads fall
  back. An uncached browser board read retries in place on demand.
  Keep the entrypoint's empty state distinct from an API failure.
  See [Kanban first paint](../../../../../apps/docs/platform/applications/tasks.mdx#kanban-first-paint).

- Meet-to-Mail handoff is untrusted fragment draft data, with explicit Mail preview
  before composer initialization. Managed drafts can autosave after confirmation.
  Keep normal mailbox/account permissions and retained composers intact. Inspect
  native loaders before claiming fragment privacy: passing `location.href` to a
  server function serializes the hash too; strip it on the client side. Both Next
  and native workspace adapters must inject the verified UUID behind `personal`.
  See [Meet handoff](../../../../../apps/docs/platform/applications/meet.mdx#explicit-mail-draft-handoff)
  for protocol, replay limits and signed-out constraints.

- Saved Calendar attendee snapshots are organizer-only explicit reads. Keep them
  out of generic Save payloads and do not infer attendee mutation safety from
  create request reservations or expiring coordination leases. Mutation admission
  needs a durable event-level UNKNOWN fence and a verified provider conditional
  contract. See [existing guest snapshots](../../../../../apps/docs/platform/applications/contacts.mdx#existing-calendar-guest-snapshots).

- Calendar guest creates use the dedicated invitation-capabilities internal API
  submodule and shared hook, matched to the selected provider, connection and
  calendar. Keep Google color options separate: the save hook needs that query
  for uncertain provider-color create recovery. Capability discovery is read-only;
  retained-request and generation guards remain authoritative on submission.
  Expiring dialog capability needs an explicit Retry path that refreshes the read
  while retaining the draft; test expiry and recovery with a real QueryClient.
  Calendar runs through the native Start bridge: adding an App Router handler also
  requires its tracked API registry and client ownership patterns. Run
  `bun packages/start-bridge/src/codegen/cli.ts generate apps/calendar`, inspect
  the Calendar-only diff, then run the same command with `check`. This is source
  codegen, not a build. Keep source parity in `runtime/api-registry.test.ts`, and
  exercise real `dispatchCalendarEndpoint` and mounted `calendarApiPath` ownership;
  direct handler tests alone do not establish native reachability.
  See [Contacts Calendar invitations](../../../../../apps/docs/platform/applications/contacts.mdx#calendar-invitation-creates).

- Mira temporary chat credentials warm through the visibility/activity-bounded
  query hook in both Web and Workspace. Keep token values out of query state,
  preserve transport scope keys, share in-flight acquisition, and fence pending
  results at revocation. Hidden or idle panels must not refresh indefinitely.
  See [credential readiness](../../../../../apps/docs/platform/features/mira-client-actions.mdx#typed-chat-credential-readiness).

- Mira typed-chat activity spans queueing, creation and the Live save barrier,
  until the SDK user message replaces the optimistic snapshot by ID. Preserve
  immutable send configuration and cancellation checks after the Live barrier.
  Web and Workspace copies must agree. Use focused queue/conversation tests in
  each app; browser Performance entries separate activity, prepared request,
  first rendered text and finish. See
  [Mira client activity](../../../../../apps/docs/platform/features/mira-client-actions.mdx#typed-chat-response-activity).
  For dashboard code splitting, measure the empty Mira session and a restored
  conversation with the [shell performance benchmark](../../../../../apps/docs/build/devops/shell-performance.mdx#running-the-benchmark).

- Shared Google new-chat creation derives a bounded grapheme-safe title from the
  first message and returns after chat/message persistence. Keep title models off
  this path; background polishing requires a durable job and a rename fence.
  Preserve UUID, actor, workspace checks and model FK normalization. See
  [new conversation titles](../../../../../apps/docs/platform/features/mira-client-actions.mdx#new-conversation-titles)
  and `packages/ai/src/chat/google/new/route.test.ts`.

- Document hierarchy uses the shared `documentHierarchyQueryKey` across sidebar,
  rename, delete and create callers. Preserve the complete collection for move
  preflight; validate Undo's saved position independently of append allocation.
  Retain attempted and original locations across unknown writes so a read can
  restore Undo without replaying a mutation. See the [hierarchy behavior and
  regression coverage](../../../../../apps/docs/platform/features/document-hierarchy.mdx#web-navigation-and-moves).

- Drive export links use versioned, expiring tokens plus a service-only folder
  revocation marker in the Supabase `.tuturuuu/drive-export-revocations` namespace.
  Read markers uncached on every fetch and fail closed on missing markers or
  storage errors. Initialize with insert-only writes; never reset a version during
  issuance or provider migration. Require `manage_drive` before rotating it.
  See [Drive export lifetime and revocation](../../../../../apps/docs/platform/applications/drive.mdx#export-link-lifetime-and-revocation)
  for the seven-day default, override cap, legacy-token cutover, existing private-root
  RLS prerequisite, and already-issued read URL limitation.
- Shared JSON content validation bounds streamed bytes and structural complexity
  before constructing and scanning leaf paths. Keep skipped emoji fields inside
  structural bounds except for explicit machine-state exemptions. Whiteboard
  PATCH saves strip the top-level snapshot and use an 8 MiB streamed cap; other
  fields retain generic checks. Preserve route-specific body limits and test adversarial
  structure with small deterministic fixtures. See [request validation bounds](../../../../../apps/docs/platform/features/mobile-workspace-tools.mdx#request-content-validation-bounds).
- Provider execution requires a newly acquired metered reservation; an existing
  idempotent reservation returns 409 before invoking a provider. AI-chat attachment
  reads require the authenticated source-chat owner even when a different product
  uses the same UUID. Prompt preparation and conversion tools share the owner
  and workspace-membership fence before storage reads/signing; AI chats have no
  workspace column. Keep workspace admission in each route. See [AI Studio](../../../../../apps/docs/platform/ai/ai-studio.mdx#execution-and-attachment-authorization).


- Workspace user reads share the users-core field projection and effective
  public/private permissions. Attendance and score adapters verify every requested
  user/class against the permission workspace. Preserve app-session actors and
  authorized response shapes; see [user read permissions](../../../../../apps/docs/platform/features/user-management.mdx#workspace-user-read-permissions)
  and the linked route regressions.

Shared middleware rejections use `@tuturuuu/utils/guard-rejection` to attach a
fixed scalar reason and a generated correlation ID, expose them alongside
existing CORS headers, and emit one warning with a fixed route template. Keep
credentials, request-provided IDs and raw paths out of diagnostics. Preserve
status/retry/MFA-cookie behavior. See the [guard diagnostics decision](../../../../../apps/docs/platform/features/mobile-workspace-tools.mdx#guard-rejection-diagnostics)
and its focused regression coverage before adding a reason or changing middleware.

- Native satellites consume shared `@tuturuuu/start-bridge` adapters; app configs
  own hosts and SEO/security headers. Preserve forwarded WebGL sandbox CSP without
  handler-level CSP. Limit asset caching to GET/HEAD paths; keep config imports strippable.
  Suppliers authorize direct calls; preserve disabled service-worker registration.
  Native request adapters use `@tuturuuu/satellite/auth-request` with the current
  request, registered target and verified Supabase resolver. Next callers retain
  `@tuturuuu/satellite/auth`; do not duplicate its actor/profile fallback policy.
  Use the [Nova/Inventory qualification guide](../../../../../apps/docs/build/devops/nova-inventory-start-bridge.mdx)
  for action/offline parity and separate raw-Host, header and browser acceptance.

- Workspace ID boundary pilot: `@tuturuuu/utils/workspace-id` exports
  `workspaceIdSchema` and its inferred `WorkspaceId` brand. The schema is the
  only constructor; it reuses `normalizeWorkspaceContextId` for `personal` and
  `internal` (the root UUID), accepts UUID literals, and has no framework imports.
  In template background GET/HEAD, retain authentication and
  `normalizeWorkspaceId` first so personal workspaces and existing handles keep
  their resolution behavior, then parse the result inside the existing 400
  handler. Pass `WorkspaceId` to the downstream `getBackgroundTemplate` query;
  never cast raw route params into the brand. Parsing does not grant access:
  preserve membership, workspace filters, visibility and creator checks.
  Expand one resource at a time with its existing error envelope and regression
  coverage. See [typed workspace boundaries](../../../../../apps/docs/build/development-tools/codex-plugin.mdx#typed-workspace-boundaries).
- Hive product handlers live in `apps/hive/src/app/api/v1/hive` and use
  `HIVE_DATABASE_URL`; membership/platform roles still use platform services.
  Trace the current handler before applying a historical Supabase world-event
  fix. A maintenance Worker is an approval-gated routing operation, not app
  restoration. See the [Hive migration plan](../../../../../docs-internal/build/devops/hive-cloudflare-migration.mdx)
  and [maintenance runbook](https://github.com/tutur3u/internal-docs/blob/main/docs-internal/build/devops/hive-cloudflare-maintenance.mdx).

- Calendar provider cron failures retain failed dashboard diagnostics while
  isolating accounts and bounding work. Rejected Google credentials stop siblings
  and become inactive only if storage still matches; transient failures retry.
  Carry cancellation through refresh, reads and database clients; drain owned work.
  Defer unstarted work. Microsoft calendar errors continue siblings; auth/rate
  limits stop the account. See the [Calendar cron runbook](../../../../../apps/docs/platform/applications/calendar.mdx#bounded-cron-execution-and-revoked-consent)
  and focused regressions before changing limits or response policy.
- Product feedback staff reads reuse eligibility/list/detail factories and
  `staff-service.ts`. Resolve current Auth identity before service-only RPCs;
  the canonical SQL registry remains authoritative. Map only `PT403` to denial,
  missing schema/provider faults to unavailable. Retain operation transport,
  abort signals, separate private detail/list projections and default-off flags.
  Product submission is distinct from workspace CRM feedback. Every submission,
  including null media, uses the media wrapper and canonical quota/receipt
  transaction. Screenshot removal must conflict; a missing wrapper fails closed.
  Never trust client actors or insert directly. Preserve body/image bounds,
  fresh Turnstile and single-dispatch native transport.
  Unknown attempts retain their original key and immutable draft. A rejected
  retry or missing receipt cannot unlock editing; observe the original receipt.
  Cover unknown-then-rejected transitions and repeated unknowns. Seed and verify
  source metadata before testing removal, including a retention negative control.
  Screenshot reads repeat staff authorization and expose no storage URLs.
  See the Mobile product decision for flags, regressions and local SQL checks.

- Private Studio membership facets use only roles returned in the current
  authorized overview. Combine them with existing search/publication facets,
  clear every facet together, and key the local state boundary by workspace so
  navigating between workspaces cannot carry a hidden filter. Do not discover
  additional membership or change access from a browse control. See the
  [Studio membership decision](../../../../../apps/docs/platform/features/lettin.mdx)
  and `studio-membership-filter.test.tsx`.

- Private saved-reference filters should operate only on the current authorized
  projection. Do not recover withdrawn titles from identifiers or historical
  caches. Keep filters ephemeral and reset their component boundary on actor
  changes, while preserving actor-scoped query and mutation keys. See
  [Lettin saved libraries](../../../../../apps/docs/platform/features/lettin.mdx).
  Sort a copy of the authorized projection, preserve ties, and explicitly handle
  invalid timestamps and unavailable titles without identifier fallbacks.

- Private creative previews must distinguish local edits from saved publication
  snapshots. Render only the selected authorized snapshot, reset to the draft on
  reopening, and disable the published choice after unpublishing. A stored
  snapshot does not establish live reader access; retain parent publication and
  media permission checks. Preview controls must not implicitly save or publish.
  See [Lettin previews](../../../../../apps/docs/platform/features/lettin.mdx).

- For public catalogue facets, filter the published snapshot in the authoritative
  query before applying pagination and its next-page sentinel. Keep URL filters
  through search and paging, and share bounded validation between the page and
  API. Expanding a summary projection must still exclude unpublished drafts and
  entry documents. Cover exact matching and snapshot isolation with the local
  store fixture; see [Lettin discovery](../../../../../apps/docs/platform/features/lettin.mdx).
- For cross-app creative handoffs, prefer canonical source IDs over embedding
  private draft text in navigation URLs. Authenticate with the destination app's
  own session and retain its API permission checks. Persisting even a private
  source link into a shared destination needs explicit, initially unchecked
  consent and a clear statement that the link grants no source access. Keep
  source-reading and publication operations separate. Optional destination fields
  should use the canonical API enum and require a creator choice rather than
  deriving values from private source content. Load optional destination choices
  only after opt-in, validate selection against the current read, and let users
  explicitly omit the optional association when that read fails. Canonical API
  authorization remains the final write boundary. Optional authored destination
  notes start empty, use bounded literal text, and keep source-link consent separate.
  Preserve them in an unconfirmed-create recovery state without automatic retries. See the
  [Lettin product decision](../../../../../apps/docs/platform/features/lettin.mdx).

- For a customer-facing behavior fix that spans apps, trace the setting from its
  writer through server-prefetched and client-only views, summary counts, and
  exports. Share the decision logic when possible, and record the scope, default,
  and deliberate exceptions in the owning `apps/docs/platform` feature page.
  Verify the maintained Next.js app surfaces against that decision. Rust and
  TanStack Start are paused; do not update their implementations until resumed.
- TanStack Query keys must identify the cached value's shape. A raw workspace
  config string and a parsed attendance boolean cannot share
  `['workspace-config', wsId, configId]`: navigating between settings and the
  attendance roster can reuse the wrong type. Use a distinct parsed-value key
  and invalidate it when the raw setting changes.
- Server Components are the default. Add `'use client'` only for browser APIs,
  local state, or interactivity.
- A client component must not `cloneElement` a node it received from a Server
  Component (for example a `form` prop). Under vinext, React Flight delivers an
  element whose client module is still loading as a lazy node, and cloning it
  yields an element with an undefined type (React error #130) that only shows
  when the node renders, such as on dialog open. Unwrap the lazy node in a
  Suspense-wrapped child first, as `ModifiableDialogTrigger` does, or create the
  element on the client.
- Client data fetching and mutations use TanStack Query. Do not fetch data in
  `useEffect`.
- Client/shared UI app API calls should go through `packages/internal-api/src/*`
  helpers instead of scattered raw `fetch('/api/...')` calls.
- Apps with a strict Web allowlist expose it as `webApiOrigin` in their bridge
  config. Credentialed reads of `INTERNAL_WEB_API_ORIGIN` use
  `getValidatedInternalWebApiOrigin` from `@tuturuuu/internal-api/client` before
  URL normalization or fallback. Keep the resolver independent of requests and
  read live bindings on each call. Cover refusal with a zero-fetch assertion;
  see `apps/workspace/start-bridge.config.test.ts`.
- Mounted app adapters register `registerDefaultAppBaseResolver` from `@tuturuuu/internal-api/client`
  once for helpers without options. Read request context in the callback; SSR returns an absolute URL.
  Never capture a request. Select app-owned routes when central APIs are also used.
  API helpers take raw validated `/api/...` inputs; the resolver applies the mount.
  Prefix rendered href/src separately, including CID image replacements. See the
  [bridge resolver contract](../../../../../apps/docs/build/devops/start-bridge.mdx#internal-api-resolver-registration)
  for browser setup, teardown and regression coverage.
- Mail inline-image diagnosis starts with the rendered frame's `img.src` and the
  message's stored attachment metadata. A working attachment preview does not
  prove that the body URL is valid. Replace the entire outgoing attachment URL,
  preserve the MIME Content-ID's case when sending, and normalize only reader
  lookup. Verify the authenticated preview inside the existing sandbox before
  considering CSP changes. Use synthetic multipart/related fixtures; keep private
  message bodies out of regression files. See [Mail reading and source access](../../../../../apps/docs/platform/applications/mail.mdx#reading-and-attachment-previews).
- Every `fetch` inside a query function should include `{ cache: 'no-store' }`.
- Web mounts the Sonner toaster. Client mutations should import `toast` from
  `@tuturuuu/ui/sonner`; the legacy `hooks/use-toast` store has no mounted Web
  consumer and can silently hide failures. Preserve safe API errors, pending
  confirmation and mutation retry policy; see the workspace deletion regressions.
- Use `@tuturuuu/icons`, `@tuturuuu/ui/dialog`, and dynamic design tokens.
  Emojis in UI code and hard-coded hue classes are not acceptable.
- Operational status surfaces use `@tuturuuu/ui/custom/ops` (`StatusPill`,
  `StatTile`, `ResourceMeter`, `StatePanel`, `OpsSection`, `OpsPageHeader`,
  `LogLines`) and
  the `OpsTone` vocabulary instead of app-local tone maps. `unknown` is not
  `neutral`: stale or missing telemetry and unreachable workers render as
  unknown, never as zero or healthy. `OpsPageHeader` shares FeatureSummary's
  surface for read-only pages; keep FeatureSummary for create/settings flows.
- Settings panels use `SettingsSection` for grouped cards and `SettingItemTab`
  rows (`layout="inline"` for compact controls, stacked for lists and textareas)
  inside the shared shell, which owns the page title. `.settings-surface` scopes
  dialog contrast tokens, so a panel embedded elsewhere must still read well
  without it. See [settings dialog](../../../../../apps/docs/platform/features/settings-dialog.mdx#layout-and-contrast).
- If a client admin surface grows large, keep the main shell focused on query
  state, mutations, and routing; extract heavy render branches nearby.
- **Tiptap extensions are fixed at editor creation.** `Editor.setOptions({
  extensions })` only refreshes editor props — it does **not** rebuild the
  extension manager or schema (verified in `@tiptap/core` 3.28), so "attach the
  Collaboration extension once the provider connects" silently does nothing. The
  only way to change a binding after mount is `useEditor(options, deps)` with the
  binding in `deps`, and only identity-stable values may go there (a
  `collaborationUser` object literal would rebuild the editor every render). When
  collaboration is on, content lives **only** in the Yjs doc: the `content` prop is
  ignored, so an editor that was created before collaboration turned on shows an
  empty document forever — and that empty document then reads as an unsaved local
  edit ("a tracked description version is available", "still syncing" on close).
- Keep that `deps` array as narrow as correctness demands — **the Yjs document
  only**. A rebuild tears down the ProseMirror view (losing selection and scroll)
  and re-runs the Yjs binding over the whole document, which is a visible hiccup
  on a large one. The provider only feeds `CollaborationCaret` (cosmetic remote
  cursors) and is normally already present when the subtree mounts, so it does not
  justify rebuilding a live editor.
- Do not mount a collaborative editor against a placeholder record. Render a
  skeleton until the real row has hydrated, so the editor is created once with its
  final binding (`isHydratingTask` in the task dialog is the reference).
- Task-description recovery compares documents through the active editor schema,
  with a lossless check for supported nodes, marks and attributes before schema
  normalization. JSON key order and filled defaults are not a recovery conflict.
  Reconcile banner metadata when history matches both saved content and the
  initial hydrated editor baseline, or a causally confirmed same-opening save;
  never auto-restore history into a live Yjs document. Keep pre-clear history and
  genuine divergence available for explicit restore. The task-dialog loading
  shell hides/inerts pending content while preserving the mounted editor binding.
  Browser layout checks must include delayed hydration, a short description,
  long-content scrolling and reopening; fixtures do not prove live transport.
- **A fixed-height `DialogContent` needs its content column to declare
  `min-h-0`.** The shared default variant is `display: grid`; a grid item defaults
  to `min-height: auto`, so a `flex-1` column inside it grows to its content
  instead of the dialog. The inner `overflow-y-auto` region is then sized to the
  content too, the dialog clips the overflow, and **nothing scrolls at all** — the
  focused task dialog shipped that way (`TASK_DIALOG_CONTENT_COLUMN_CLASS_NAME`).
  The fullscreen variant escaped it only because it lays out with flex. jsdom does
  not compute layout, so no unit test can catch this: assert the class contract
  instead, and verify real scrolling in a browser.
- **Never register a service worker an app does not serve.** `OfflineProvider`
  registers `/serwist/sw.js`, which only exists in apps that also expose
  `src/app/serwist/[path]/route.ts` (`createOfflineRoute`). Copying a layout
  without that route logs a failed registration on every page load; seven apps had
  drifted that way. Either add the route or pass
  `<OfflineProvider register={false}>`. `bun validate` → `offline-worker-wiring`
  enforces it.
- Central-login app identity comes from `packages/utils/src/internal-domains.ts`,
  not the infrastructure project's reserved-host list or shared-cookie domains.
  Nova (`https://nova.ai.vn`) is an internal satellite with an exact HTTPS
  production origin outside `tuturuuu.com`. Rewise is served only at
  `https://rewise.tuturuuu.com`; the released `rewise.me` and `rewise.school`
  domains are rejected by `@tuturuuu/utils/retired-app-hosts` and must never
  be trusted.
  Preserve their registrations when changing canonical SEO hosts; verify the
  domain, cross-app mapping, and web return-validation regression suites.
- **Never copy the multi-account vault into another app.**
  `apps/web/src/lib/auth/multi-account` (device cookies, encrypted Supabase
  sessions, the account-switch handover) belongs to the app that serves
  `/api/v1/auth/accounts/*`, which is only `apps/web`. `apps/admin`
  carried a byte-for-byte copy with no consumers: nothing imported it, so
  nothing tested it and nothing broke when it drifted — it was hand-synced once
  during a cross-app change and then missed two production auth fixes while
  still reading as live code. If another app needs the behavior, extract it into
  a shared package. `bun validate` → `multi-account-vault-owner` enforces it.
- If a file exceeds about 400 LOC or a component/widget exceeds about 200 LOC
  after significant edits, split it by concern and keep import paths stable
  with a thin barrel when needed.

## Effect Orchestration

Employee management inspection uses the Web `employees/[userId]` GET route and
the portable restoration boundary in `packages/utils/src/internal-accounts`.
Keep its RPC port inspection-only and recheck the same request actor before SQL
and private disclosure. Preserve UUID/email binding and unresolved operation
receipts; an observation is not permission to retry activation or migrate a
legacy address. See the Infrastructure application guide's managed employee
inspection section and the colocated Web route/transport regressions.

The unbound legacy-address migration protocol is separate from RESTORE. Never
wire its injected journal/provider ports from source tests alone: a concrete
durable supplier, atomic one-time attempt claim, independent committed readbacks
and real Auth identity/email qualification are missing activation gates. See
[employee address migration](https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/development-tools/employee-address-migration.mdx) for the
protocol and its explicitly in-memory regression boundary.

- Import Effect through `@tuturuuu/utils/effect`, not directly from `effect`,
  so Tuturuuu code uses one curated server/service orchestration entrypoint.
- Prefer Effect for new or substantially edited TypeScript server/shared flows
  that coordinate multiple async resources, expected failures, dependency
  services/layers, retry/schedule policy, resource lifetime, or bounded
  concurrency.
- Keep client fetching in TanStack Query and shared app API boundaries in
  `packages/internal-api`; Effect programs can sit behind those boundaries, but
  should not replace query hooks or React state.
- Keep input validation in Zod and generated DB types. Use Effect to compose
  validated operations, not as a replacement for existing schema contracts.
- Use the Tuturuuu helpers (`withTuturuuuRetry`, `withTuturuuuTimeout`, and
  `forEachConcurrently`) for common service reliability policy before adding
  ad hoc retry loops, raw timeout races, or unbounded parallel maps.
- Do not wrap simple pure helpers, formatting utilities, or one-line data
  transforms in Effect unless they are part of a larger Effect workflow.
- Expose adoption through additive subpaths such as `@tuturuuu/ai/effect` or
  `@tuturuuu/trigger/effect`; avoid rewriting stable call sites solely to make
  them Effect-based.

## Routes, Auth, And API Boundaries

- For localized HTML such as Web’s `/home/new`, verify two locale cookies
  through the proxy and keep negotiated responses private. Check static
  assets through the staged gateway as well as in the sealed bundle. Compare
  the serving family, status, MIME type, content hash and cache policy for
  each font. A file in the bundle can still reach a workspace catch-all.
  See [public home preview](../../../../../apps/docs/platform/architecture/routing.mdx#public-home-preview).
- For Worker subrequests that must never follow redirects, use
  `redirect: 'manual'` and accept only the expected success status.
  Workerd rejects `redirect: 'error'` before sending the request. Exercise
  the successful path on workerd with a local outbound service, since a
  mocked fetch can hide that failure. See the Worlds dashboard shortcut in
  `apps/worlds/src/worker.test.ts`.
- Bind the Worker global fetch to `globalThis` when storing it as a
  dependency or client method. Workerd rejects a call with the dependency
  object as its receiver, even when Node-based mocks accept it. Use the
  receiver-sensitive tests and the `fetch-receiver` gate to check the adapter.
- Pass a `Buffer` or typed array, or an explicit input encoding, to cipher and
  decipher `update()`. Workerd rejects a bare string that Node and Bun accept,
  so crypto that runs on Workers needs a workerd test; the
  `crypto-update-encoding` gate checks apps and packages.
- Serialize every CSV export with `objectRowsToSafeCsv` / `matrixToSafeCsv`
  from `@tuturuuu/utils/csv-safe`, and pass XLSX rows through
  `escapeSpreadsheetRows` / `escapeSpreadsheetMatrix` before `json_to_sheet` /
  `aoa_to_sheet` (exceljs: `escapeSpreadsheetFormula` per cell). Formula-leading
  text gets an apostrophe; numbers stay numeric. Array and object cells become
  text (`normalizeSpreadsheetCell`) because SheetJS and exceljs otherwise read
  them as cell objects or formulas. Do not call papaparse
  `jsonToCSV`/`unparse`, import `csv-stringify`/`fast-csv` writers, or
  hand-roll cell quoting or TSV, even in a file that already imports the
  helper. Each sheet write (SheetJS writers, exceljs rows and `.value(s) =`)
  must itself receive escaped data or an inline literal, constant headers
  included; `table_to_sheet` / `table_to_book` / `sheet_add_dom` read DOM
  text the helper cannot escape (read the table into rows and write them with
  `aoa_to_sheet(escapeSpreadsheetMatrix(rows))`), and a type-only helper
  import exempts nothing. Call a writer directly or through a plain alias:
  a callback, `?:` / `||` choice, `Reflect.apply` argument or a writer call
  in a comment is flagged; a writer name in a string, JSX text or a
  truthiness check (`if (utils.aoa_to_sheet)`) is not. The
  `csv-export-safety` guard ([`scripts/check-csv-export-safety.js`](../../../../../scripts/check-csv-export-safety.js)) enforces
  this, with a reasoned allowlist and verbatim trigger mirrors for
  dependency-free packages.
- Dashboard routes should stay thin server gates when the UI needs search,
  sorting, pagination, explorer state, or frequent mutation.
- Protected workspace/user CRUD belongs behind `apps/web` API routes and
  `@tuturuuu/internal-api` helpers.
- AI memory access belongs behind `@tuturuuu/ai/memory`, workspace API routes,
  and internal API helpers. Browser code must not call Supermemory directly or
  receive server-only Supermemory credentials.
- Browser AI chat surfaces that stream through `/api/ai/chat` must create or
  resume a durable user-owned `ai_chats` UUID before model invocation. Do not
  use prefixed local UI session ids as chat ids; the route must verify requested
  chat ownership before streaming so message persistence and credit deduction
  cannot be split.
- API routes should parse JSON inside a `try/catch` before Zod validation and
  return explicit `400` for malformed JSON.
- For secret writes that can select a service-role client, use one strict Zod
  allowlist before choosing the client, and construct mutations from parsed
  editable fields only. Reject caller-supplied identity, workspace and timestamp
  columns with HTTP 400. Keep editor request bodies aligned with that contract;
  workspace-secret edits carry the id in the URL, not the JSON body. Regression
  tests must cover unknown fields on both client paths and workspace predicates
  on successful elevated updates.
- Validate UUID path params with shared Zod GUID schemas instead of ad-hoc
  regex checks.
- Initialize Supabase with `createClient(request)` in API routes that must
  honor both web cookies and mobile Bearer tokens. **`createClient(request)` is
  not enough for a route satellites proxy** — see the app-session bullet under
  Satellite Apps; it returns an intentionally unauthenticated client as soon as
  the request carries an app-session cookie.
- New or substantially reworked web API routes belong in
  `apps/web/src/app/api/**`, not `apps/web/src/legacy-api-routes/**`. Moving one
  out means `git mv` route + colocated test, deleting the legacy file (so
  `bun web:api-routes:check` stops wanting a generated wrapper), re-keying the
  active live route references. Refresh the active inventories using the
  [Web API inventory commands](../../../../../apps/docs/build/development-tools/pre-push-checks.mdx#web-api-route-inventories),
  including the standalone API registry and Web Start census. Retired
  Rust/TanStack migration manifests are frozen;
  do not refresh them until explicitly resumed. Validators that scan web
  API routes must cover **both** trees — `check-workspace-member-type-guard`
  scanned only the legacy tree, so a moved route would have escaped it.
- AI chat attachment read/list verification is side-effect free: reject serving
  failed checks while preserving stored objects. Cover historical UTF-16 BOM text
  and files above new upload limits. Follow the lifecycle and regression policy in
  [Mind attachments](../../../../../apps/docs/platform/applications/mind.mdx).
- When using admin clients after access checks, re-apply explicit workspace,
  owner, or resource predicates before reading or mutating protected rows.
- Admin-backed lookup/status routes must not return workspace, user, invite, or
  resource metadata for `none`/not-authorized states. Build and return resource
  summaries only after membership, a matching invitation, or the route's
  intended authorization proof has succeeded.
- Routes that proxy local helpers, model runtimes, or upstream providers must
  not copy raw upstream `detail`, stderr, traces, URLs, filesystem paths, or
  credential-bearing diagnostics into browser JSON. Return a generic public
  message and log sanitized server-side context instead.
- Dynamic-programming aligners in request-time routes must enforce explicit
  cell budgets and safe fallbacks before allocating trace matrices from
  user-controlled transcripts, tokens, or model output.
- For nested route resources, bind the child row to all trusted parent route
  params in the same admin query, such as `wsId + groupId + postId`. Do not load
  by child ID first and rely on a separate parent lookup or an empty related RPC
  result to prove tenant ownership.
- Admin-backed user-group course module routes must verify workspace
  membership, require `manage_users`, validate the group with `ws_id`, and keep
  update/delete predicates bound to the module's original `group_id`.
- Personal task-board external reads can hydrate candidate source tasks with an
  admin client, but they must re-filter every source workspace through the
  request user's `workspace_members.type = 'MEMBER'` rows before returning
  default or placed external cards. Guest source membership is not sufficient
  for personal-board task data.
- Forward request auth when server-side loaders call internal API helpers.
- Keep password login, OTP send, OTP verify, MFA verify, and reauth verify on throttles that do not write hard IP blocks for shared-IP classrooms and centers. Do not route human auth or backend-service `429`s into
`recordSuspiciousApiRequestEdge`/`blockIPEdge`; preserve `Retry-After`, retry only idempotent `GET`/`HEAD` `429`s in the fetch interceptor, and rely on per-email cooldown/failed-attempt controls for account-specific abuse. Generic anonymous
scanner traffic, malformed auth-cookie abuse, `api_auth_failed`, and manual blocks can still hard-block IPs. For a live incident, check the customer public IP in Abuse Intelligence, clear confirmed false-positive blocks, and add a
time-bound IP/CIDR trust or rate-limit uplift only when traffic is organic.
- Treat workspace/resource IDs embedded in rich-text documents, Yjs payloads,
  mention nodes, or other user-authored content as untrusted hints. Resolve
  stale content through the current route/document workspace or a server-returned
  resource workspace, not through the embedded attribute alone.

## Retired apps/tanstack-web Compat Layers

Retired historical reference, unrelated to per-app native Start (which reaches
`next/*` only through `@tuturuuu/start-bridge`). Do not execute, update, or
revive this tree.

- Shared `@tuturuuu/ui` clients import Next-only framework APIs. apps/tanstack-web
  resolves them at runtime via three compat layers so ported routes keep the
  shared imports AS-IS (no source rewrites):
  - `next/navigation` -> vite `resolve.alias` to
    `src/lib/platform/next-navigation-shim.tsx` (useRouter/usePathname/
    useSearchParams/useParams/redirect/notFound on TanStack Router).
  - `next/link` -> vite `resolve.alias` to `src/lib/platform/next-link-shim.tsx`
    (renders identical `<a href>`, upgrades plain internal left-clicks to SPA
    navigation).
  - `nuqs` (useQueryState/useQueryStates) -> the OFFICIAL
    `nuqs/adapters/tanstack-router` `NuqsAdapter`, mounted in `__root.tsx`
    `RootComponent` (inside router context). Prefer this first-party adapter
    over a hand-rolled shim.
- nuqs gotcha: the TanStack adapter reads URL state from router `state.search`
  (filtered to watched keys) and writes via `navigate({ to: pathname + query })`.
  So a route hosting nuqs hooks MUST let its nuqs-managed query keys pass through
  TanStack Router `validateSearch` — a strict whitelist that drops unknown keys
  silently breaks nuqs reads. Pass through unknown keys (or include the nuqs keys
  in the route's search schema).
- nuqs writes every update as a navigation, including clearing a key that is
  already absent, so it can land on the current URL. TanStack Router treats a
  same-URL navigation as a refresh and, with `defaultStaleTime: 0`, re-runs a
  route loader that has no matching `loaderDeps`. For a page whose loader mints
  per-visit state (Meet mints a call token), declare `loaderDeps` with only the
  params the loader reads and a `shouldReload` that keeps the committed match;
  `router.invalidate()` still reloads. Meet's `/$` route and
  `apps/meet/src/runtime/page-loader-deps.test.tsx` are the reference.
- Keep the route that hosts long-lived sessions out of route code splitting
  (`codeSplitGroupings: []`). A split route component loads through
  `lazyRouteComponent`, which reloads the document once when a deploy removed
  its chunk.
- Auth-gate ported routes fail closed: call `requireCurrentUser({ locale,
  nextPath })` FIRST in the loader (before workspace resolution), so anonymous or
  unreachable-backend requests redirect to `/{locale}/login?nextUrl=...` with the
  original `/{wsId}/{route}` path preserved. The unauthenticated redirect is
  covered offline by `e2e/dashboard-auth-gate.noauth.spec.ts`.
- Route porting is gated on backend readiness: a route is portable only when an
  EXISTING `@tuturuuu/internal-api` reader already ships all its data. Raw
  `fetch('/api/...')`, `/internal/...`, or direct `@tuturuuu/supabase` client use
  is rejected by [`scripts/check-tanstack-api-access.js`](../../../../../scripts/check-tanstack-api-access.js) — wire an internal-api
  facade instead, or leave the route for the backend wave that builds the reader.

## Cache Components (every Next app)

`createTuturuuuNextConfig` enables `cacheComponents` (PPR) for every app —
`isTuturuuuNextCacheComponentsEnabled()` returns `true` unconditionally, and no
app opts out. `await connection()` is the only opt-in to request-time rendering
([the segment config guard](../../../../../scripts/check-route-segment-config.js) checks the exports). The
consequence that bites hard:

- Supabase-js issues `fetch()` under the hood, so **every server-component query
  is a fetch**. A page with no dynamic signal gets prerendered, and that
  prerender runs with **no cookies** — so `getWorkspace` finds no principal
  ("Workspace not found: personal") and the in-flight fetch is aborted
  ("During prerendering, fetch() rejects when the prerender is complete"). This
  took down contacts in production.

Rules:

- Add `await connection()` as the first statement of any authed page/layout that
  touches Supabase, `getPermissions`, `getWorkspace`, or the app session. A
  dynamic layout does **not** make its child pages dynamic — each page needs it.
- `cacheComponents` also prerenders **GET route handlers**. A Supabase-backed GET
  route with no dynamic signal is statically generated and its response baked in
  at build. Add `await connection()` there too; every API route should report
  `ƒ (Dynamic)` in the build output.
- Prefer the PPR shape where it fits: a static shell with the dynamic part in
  `<Suspense>` and `await connection()` *inside* the suspended component
  (see `apps/meet/src/app/[locale]/(app)/plans/[planId]/page.tsx`).
- Unit tests invoke pages/handlers outside a request scope, where `connection()`
  throws. Stub it in the app's vitest setup, keeping the real module:
  `vi.mock('next/server', async (o) => ({ ...(await o()), connection: vi.fn() }))`.
- `bun validate` cannot see any of this. Require the app's real CI build on the
  exact PR head; do not run builds on this machine.

## Satellite Apps (contacts, pay, tasks, …)

- Consumer apps' Tailwind automatic detection does not scan
  `packages/satellite`. A class that appears only there (typically an
  arbitrary value such as `h-[min(680px,calc(100dvh-1.5rem))]`) is silently
  omitted from every app's CSS unless `packages/ui/src/globals.css` registers
  that directory with `@source`. The global command launcher overflowed the
  viewport for this reason. When satellite UI depends on such a class, add a
  scoped `@source` and extend `packages/ui/src/globals-sources.test.ts`.

- Logout menus navigate to central confirmation before any session mutation.
  App-only logout uses the selected registered host's POST handler; it must not
  call central account logout or expire parent-domain cookies. Preserve exact
  configured-origin checks and verify rejected requests emit no cookie changes.
  Same-host mounts cannot promise host-based cookie isolation. Keep product
  scope and regression links in the shared-session feature documentation.

- Cold satellite unit checks should select workspace `bun` source exports in both
  Vitest `resolve.conditions` and `ssr.resolve.conditions`. Keep existing source
  aliases for dist-only packages and inline `next-intl` where its extensionless
  Next imports require adapter resolution. Do not build dependencies locally to
  make focused tests load; retain the app's exact-commit CI build gate.

- Custom page proxies must consume claims only from a successful
  `refreshAppSessionForRequest` result. Never reconstruct authority from raw
  cookies after a failed result: a required MFA proof can expire during refresh
  while the access signature and expiry still verify. Return terminal MFA and
  availability responses before locale, workspace or deployment-cookie handling;
  native runtime bridges must return these responses unchanged before merging
  response headers or request-context cookies. Cover this with a pending-cookie
  negative control in `src/runtime/proxy-bridge.test.ts`. For other failures,
  use the existing unauthenticated redirect. Preserve explicit
  anonymous routes. See the [browser refresh policy](../../../../../apps/docs/platform/architecture/satellite-apps.mdx#browser-refresh-replay-store-outages)
  and each custom adapter's `proxy-refresh.test.ts` for denial, composed deadline,
  outage and healthy controls.

- **Actor resolution**: registered satellites must use
  `getSatelliteAppSessionUser('<app>')`, never `@tuturuuu/utils/user-helper`
  (`getCurrentUser` / `getCurrentWorkspaceUser` read Supabase auth directly). When
  a shared helper needs the actor, give it an injectable `userId` rather than
  letting it resolve one — `@tuturuuu/utils/workspace-user-link` is the pattern
  (`getCurrentWorkspaceUser` delegates to it, so web is unchanged). The
  `internal-app-auth` guard in `bun validate` enforces this.
- Put non-migrated-route redirects in `proxy.ts`, not in an all-dynamic
  catch-all page. Next fallback rewrites run after dynamic routes. Route
  Web-owned API requests ahead of matching dynamic pages
  using `beforeFiles` or the proxy. Preserve app-owned API handlers and session
  middleware. See the [satellite routing guard](../../../../../scripts/check-satellite-api-catchall.js).
- A local dynamic API route can also shadow a Web-owned static subtree and return
  405 for unsupported methods before fallback rewrites. Route only the Web-owned
  subtree through `beforeFiles`; verify its zero-segment base and descendants with
  installed Next path matchers, while preserving local siblings. Infrastructure's
  employee routing regression in `apps/admin/next.config.test.ts` covers
  this case. For external collection rewrites, use an exact collection rule plus
  nonempty `:path+` descendants. Also test the deployment converter: an empty
  `:path*` backreference can leave a trailing slash that produces a same-path
  redirect loop when the upstream canonicalizes it. Next runtime interpolation
  alone misses this case. Keep session/API guards unchanged and verify the exact app build in
  CI plus production routing after authorized deployment.
- Route ownership is an explicit list (contacts: `CONTACTS_OWNED_ROUTE_PREFIXES`).
  Add an entry when you migrate a module, or the middleware bounces the new route
  straight back to web. Beware prefix-vs-exact: a bare `users` entry that
  prefix-matches makes every `/users/*` path look owned.
- **Actorless workspace calls are the #1 satellite production bug.**
  `getWorkspace(id)` and `getPermissions({ wsId })` with no actor fall back to a
  cookie-backed Supabase client — **anonymous** on a satellite domain, where the
  session is an app-session JWT. The lookup returns null, the page 404s
  (`Workspace not found: personal`), and the aborted render leaves Supabase
  fetches in flight that surface as `HANGING_PROMISE_REJECTION`. That digest is a
  *symptom*: do not go hunting for a stray `after()`/`setTimeout` — there isn't
  one. Give the app a `src/lib/workspace.ts` that resolves the actor once
  (`getSatelliteAppSessionUser`) and threads it through
  `getWorkspace(id, { useAdmin: true, user })` / `getPermissions({ user, wsId })`.
- **The mirror image of that bug lives in `apps/web`.** A web route that
  satellites proxy must opt into app-session actors. `createClient(request)`
  short-circuits to a deliberately *unauthenticated* isolated client the moment the
  forwarded request carries the host-only `tuturuuu_app_session` cookie, so
  `resolveAuthenticatedSessionUser` / `getPermissions({ request })` find no user
  and the route answers `401 Unauthorized` — from every satellite, while the exact
  same code keeps working on tuturuuu.com. Opt in explicitly:
  `resolveWorkspaceRouteAccess(request, wsId, [permissions])` for workspace routes,
  or `withSessionAuth(handler, { allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH })`,
  then authorize on workspace permissions (the actor's app grants nothing).
  `preferSupabaseSessionAuth` keeps the browser Supabase identity ahead of a
  stale app session. Chat forwards both that cookie and a `ttr_app_` bearer, and
  `createClient` would ignore the Supabase cookie and answer 401. Session auth
  removes those app-session markers before the Supabase read and still does not
  accept the app session while the Supabase cookie is present. A
  narrow per-app allowlist such as `{ targetApp: 'teach' }` silently 401s every
  other app, so widen it when a second app starts calling the route.
  Symptom to recognise: **one action inside an otherwise-working panel fails while
  its neighbours succeed** — workspace member invites 401'd from every satellite
  while the member list, roles, and invite links all worked, because those had been
  migrated and `members/invite` had not. When you fix one route, audit its whole
  surface: `grep -L 'resolveWorkspaceRouteAccess\|allowAppSessionAuth' <route dir>`.
- Drive signed uploads bind finalization to the verified uploader, normalized
  workspace and signed object key. Forward the response's `uploadId` only to
  the authenticated finalize API. The shared replay store claims the intent
  once before provider checks and archive processing. Regression coverage in
  `storage/drive-upload-auth.test.ts` checks expiry, cross-actor denial,
  simultaneous replay and unavailable stores. The temporary no-ID path is
  limited to authenticated cookies without an Authorization header and
  verified Supabase user bearers. That path compares the provider's object size
  against the signed intent and performs no extraction or cleanup. Track its
  retirement with the legacy finalize counter. Keep the Drive, SDK and mobile
  callers on the signed upload contract documented in
  `apps/docs/platform/applications/drive.mdx`.
- When moving a read/preview API into a satellite, inject its verified workspace
  access into a shared service rather than importing another app's route or
  trusting forwarded actor headers. Keep the central app's existing access policy
  explicit. A local collection GET also captures unsupported methods: Next returns
  405 before fallback rewrites. Preserve intentionally central collection mutations
  with an exact-method rewrite after the satellite's unchanged session and API
  guards, and test local GET/preview POST, forwarded POST, and denied sessions.
- **The same trap bites satellite API routes, not just pages.** A route that does
  `const supabase = await createClient()` and then passes that client to
  `verifyWorkspaceMembershipType` (or any RLS-scoped authorization query) denies
  every app-session caller: the cookie client is anonymous, the membership row
  comes back empty, and the route answers 403 or "not found". It reads as missing
  data, not as an auth bug, which is why it shipped three times — satellite member
  invites, every cross-workspace task deep link, and a dozen tasks/pay endpoints.
  Resolve the actor with the app-session-aware helper and authorize with the
  client it returns, or with an admin client filtered by the authenticated user id
  (then keep explicit `ws_id`/owner predicates on the data queries, since admin
  bypasses RLS). `bun validate` → `satellite-cookie-auth` enforces it.
- **A satellite must not use `@tuturuuu/ui/custom/workspace-wrapper`** — it calls
  bare `getWorkspace(wsId)` internally, so every page rendering it inherits the
  bug above (it broke all 20 contacts users pages). Use an app-local wrapper built
  on the app's `src/lib/workspace.ts`. `check-internal-app-auth` enforces both
  halves; the actorless rule is per-app via `ACTORLESS_CHECK_APPS`.
- **`@tuturuuu/internal-api` is emitted as CommonJS** (`tsconfig.build.json`
  uses `NodeNext` without `"type": "module"`), so a Vite+ app that imports it
  from `dist/` bundles the whole client (~1 MB raw, every zod schema) into its
  entry chunk; this was the single largest download on every Meet and Mail
  page. Vite+ satellites alias `@tuturuuu/internal-api` and its subpaths to
  `packages/internal-api/src/*.ts` in `vite.config.ts`, and the package declares
  `"sideEffects": false`, so rolldown keeps only the readers a page uses. Keep
  new internal-api modules free of import-time side effects, and check
  `dist/client/assets` for a `dist-*.js`/`join-outcome-*.js`-sized chunk after
  changing the alias list.
- **Client bundles must not import both message bundles.** Meet's `en.json` and
  `vi.json` weigh ~940 KB raw; `NextIntlClientProvider` now reads them through
  `runtime/locale-messages.ts`, which keeps the static import on the server
  (`createIsomorphicFn`) and fetches only the active locale from the hashed
  `?url` asset the route head preloads. Route pending copy lives in
  `loading-labels.ts` with a test that pins it to the JSON. Load heavy views
  (call shell, collaboration editors, live plan editor, meeting detail) with
  `lazy()` inside `page-view.tsx`; the server still renders them and hydration
  waits for the chunk, so no layout shift. Preload the Noto Sans subsets and
  use `font-display: swap` with the metric-matched `Noto Sans Fallback` face in
  `typography.css` rather than `block`, which hid text until the font arrived.
- For native Meet load investigations, follow the
  [signed-in list loading contract](../../../../../apps/docs/platform/applications/meet.mdx#signed-in-list-loading).
  Trace page-model fields through their actual consumers before retaining a
  server query alongside client pagination. Verify emitted dependencies as well
  as lazy declarations: a workspace module can eagerly import another view and
  make unrelated routes wait for it. Preserve actor and workspace checks.
- For shared document and whiteboard load failures, capture the document join
  status and the browser's failed import or panel error separately. The panel's
  Reload action follows one retry of a failed client import, a document fetch
  that receives no response, or the initial document socket. Document HTTP
  failures use their own in-place retry. Capture paths without
  ticket query strings. See the
  [collaboration behavior](../../../../../apps/docs/platform/features/meet-calls.mdx#collaboration-layout-and-document-presence).
- A satellite that renders broad shared UI must be in the **checked** `APPS` list
  in [`scripts/i18n-namespace-check.js`](../../../../../scripts/i18n-namespace-check.js), not `UNCHECKED_APPS`. Scanning only the
  app's own source cannot see namespaces used *inside* `@tuturuuu/ui` /
  `@tuturuuu/satellite`, so a missing one surfaces as a runtime
  `MISSING_MESSAGE` instead of a CI failure.
- Having the namespace is **not enough — it can be half-empty**. The shell
  components (`user-nav-client`, `sidebar-structure-header`, `workspace-select`,
  `settings-dialog-shell`) use a bare `useTranslations()` then `t('common.x')`.
  With no namespace argument the key scan can only require such keys from apps in
  `BARE_ROOT_KEY_APP_SCOPES` — `common` was scoped to none, so contacts passed the
  check while missing 850+ keys and shipped `MISSING_MESSAGE` to production. Apps
  rendering the full shell belong in `BARE_ROOT_KEY_FULL_SCOPE_APPS`.

## Moving A Feature Between Apps

Resolve imports to **absolute paths** before moving anything — a `from '@/'` grep
is not enough, and every trap below cost a broken build or a failed test:

- **Relative-sibling** imports are invisible to a search for the `@/` alias.
- **Dynamic** imports — `await import('@/...')` has no `from` clause.
- **Side-effect** imports — `import '@/lib/dayjs-setup'` has no `from` clause.
- **npm deps of the extracted file** must be added to the *target package*
  (`nuqs`, `react`, `@tuturuuu/storage-core` all bit us).
- **`vi.mock` paths silently break**: a web test that mocks
  `@/lib/require-attention-users` stops intercepting once the extracted module
  imports the users-core copy directly, so the real module runs unmocked.

Then classify each external dependency:

- Already a re-export shim of a package → rewrite to the package.
- Used only by the moving module → move it along (a satellite maps `@/` to its
  own `src`, so the specifier often needs no change at all).
- Still used by the origin app → extract to `@tuturuuu/users-core` (server) or
  `@tuturuuu/users-ui` (client) and point both apps at it. Keep a re-export shim
  in the origin app when many files import it; repoint directly when few do.
- Mutually coupled modules (reports ↔ groups) must move **together**; preserving
  their relative layout keeps every cross-import valid unchanged.

Finish with: `connection()` on data pages, the owned-routes list, the origin app's
nav entry, i18n backfill, active docs inventory, focused non-build checks, and
exact-commit CI type/lint/test and real Next build evidence. Do not update paused
migration manifests. Deleted Web pages can leave generated `.next/types` stale;
refresh generated type evidence through the owning supported CI path.

## Active runtime and paused implementations

`apps/web` (Next.js) and the satellite apps are maintained; satellites move per
app to native TanStack Start + Void + Vite+ on Cloudflare Workers under the
native Start migration runbook. Rust (`apps/backend`) is paused, and the
`apps/tanstack-web` tree is retired and unrelated to per-app Start. Do not port
changes, regenerate migration trees/manifests/version docs, run implementation
checks/builds, or update dependencies for either inactive tree. Maintain
live Web first-class API handlers and shared `packages/internal-api` boundaries.
Docker setup is inactive and the Docker cron runner is retired; local docs use
`bun dev:docs` without Docker. See `apps/docs/build/devops/active-runtime.mdx`.

## Translations And Navigation

- Add, remove, or replace translation keys with `bun i18n:add --app <app>` or
  `bun i18n:add --all` plus `--mode add|remove|replace`; use `--entries` or
  `--entries-file` for bulk updates so every detected locale file is updated
  and sorted together.
- Shared UI translation keys must exist in every app-level bundle that ships
  that shared UI.
- Reserve manual message JSON edits for broad prose rewrites or value-only updates,
  then run `bun i18n:sort`.
- Dashboard routes require navigation aliases, children, icons, and permission
  updates in the owning app navigation file.

## UX Density Patterns

- Dense admin editors should keep one summary/editing surface and move heavy
  item editing into a dedicated route, sheet, or near-fullscreen dialog.
- Avoid duplicating the same editor inline and in overlays.
- Preview/admin hybrids should use explicit Preview/Edit modes instead of
  layering admin chrome over the delivered visual surface.
- Visual content indexes should use one full-width gallery/list and route depth
  elsewhere instead of squeezing gallery and detail preview columns together.
- Keep repeated action labels scoped in tests with `within(...)` when multiple
  zones intentionally expose the same command.
- Give form controls concise labels and attach help with `aria-describedby`.
  Hint text nested inside a wrapping label becomes part of the accessible name
  and breaks exact-label browser selectors. Cover names and descriptions in
  both supported languages; diagnose a missing input before waiting on its API.


## Bounded billing projections

Inventory reconciliation totals use `@tuturuuu/utils/finance-money` at API/database
and display boundaries. Parse raw minor units once into `Money`, add with
`addMoney`, and format with `formatMoney`; derive major-unit JSON only when
serializing. Keep other Finance flows scoped to their existing contracts. See
`apps/docs/platform/applications/finance.mdx` and the deterministic money/token
property tests for the supported invariants and the separate #6840 follow-up.
Inventory allocations retain their distinct Intl unit scale. Use the safe
`finance-reconciliation-display` boundaries for rendered totals and allocations;
malformed values render a neutral placeholder. Summary rows must validate every
affected bucket before mutation; skip invalid/overflowing rows and warn with a
count so one bad row cannot fail the whole summary or leave partial totals.

Keep subscription group defaults separate from explicit operator choices. An
empty selection after clearing a paid class is intentional; do not reapply
select-all defaults during context or membership refetches. Reset that preference
at workspace/customer changes and preserve URL-prefilled groups. Exercise the
actual selector and membership/product/context query transformations, as in
`subscription-group-selection.test.tsx`; direct hook happy paths omit selection
effects. See the Finance product decision on subscription group choices.

Treat a schedule response as authoritative only within its explicit civil-date
window. Replace legacy dates inside that window, including for a present empty
group list; retain dates outside it. Missing keys, pending reads and failed or
malformed receipts cannot authorize invoice creation. Validate nullable linked
inventory relations from the actual RPC/route shape before rendering or billing:
block the full create action and handler with an actionable instruction rather
than omitting a charge or substituting an arbitrary unit. Preserve cancellation,
coverage and historical records. Exercise the real internal-api mapper and form
admission in regressions; application builds and customer runtime verification
remain separate delivery evidence.

## Search and documentation ownership

Every maintained Next app declares `seoApp` in the shared Next config. Public
URL patterns are explicit; other paths receive HTTP noindex, including auth/API,
workspace, embed, shared-link, and buyer transaction responses. Public forms keep
their author/access-aware metadata controls. Keep robots crawlable so noindex
and redirects can be observed. Regenerate static app assets with
`node scripts/generate-app-seo.js`; Web retains its publication-aware sitemap.
See `apps/docs/platform/features/search-indexing.mdx` and
`apps/docs/build/development-tools/seo-strategy.mdx`.

Docs inventory refreshes with `node scripts/generate-docs-inventory.js` and is
checked with `--check`; inactive Rust/TanStack sources are excluded. Product
guides explain actual behavior and access, while generated routes locate source.
Use `node scripts/docs-audit.js` for navigation, internal links, and assets.

## Managed artwork collections

Adding artwork outside rich text requires updating the atomic draft artwork guard
and auditing media publication and retention together. Lettin gallery items use
the existing `image` JSON key, so published media lookup and recursive cleanup
retain the same permissions without a new storage policy. Exclude collection
payloads from discovery projections and test draft edits against older published
snapshots with real local D1/R2. Keep upload operations tied to the editor lease,
block save/discard/publish while pending, and reject stale results after unmount.
When integrating saved-draft duplication, exercise collection artwork ownership
inside its insert fence, including retirement between the source read and insert.
## Duplicating creator drafts

Duplicate from a server-owned saved revision, with explicit destination scope and
a user-supplied title. Recheck source revision, creator/collaborator permission
and artwork ownership in the insert, rather than trusting an earlier read. Keep
copies unpublished and clear structured references whose semantics should not
transfer. A completion callback must not navigate away from edits made while the
request was pending: offer a separate guarded open action. Fence double submits
synchronously and avoid automatic retries for non-idempotent creation.
Lettin's duplicate-entry D1 and component tests exercise these boundaries.

## Calendar consent restart admission

Automatic Google consent restarts use `admitGoogleConsentRestart` after callback
authorization and the scoped provider-account lookup. Keep admission in the
existing atomic nonce ledger (one account/user/workspace slot per ten-minute
window), fail closed on unavailable storage, and preserve fresh-state/PKCE and
quarantine reuse guards. HTTP 429 includes Retry-After and localized Calendar
copy. A fresh provider refresh token bypasses restart admission. See the
Calendar product decision and callback/consent-restart tests.

## Notification email admission

Immediate and batched notification email share `notifications/cron-helpers.ts`
and `email-eligibility.ts`. Keep recipient-domain admission separate from the
intentional root-workspace rollout. External account destinations require a
matching confirmed Auth email; never infer verification from a queued or profile
address alone. Recheck current email preferences for each queued event through
`should_send_notification`, including account channel/category opt-outs, before
rendering a digest. Lookup failures must stop admission.

Keep EmailService suppression authoritative; auth/recovery mail retains its policy.
For queued deadline reminders, `task-reminder-lifecycle.ts` rechecks current task,
tenant, due-date instant, resolution and watcher before email/push dispatch.
Lookup/binding failures remain errors. Preserve history and ordinary task events.
This read does not make provider sends or producer deduplication atomic. See
`apps/docs/platform/features/task-reminder-delivery.mdx` for scope and regressions.


## Saved versus published browsing

Creator search/filter controls operate on authorized saved drafts; public search
must operate on the published-only projection. Never pass private search indexes
or draft-change indicators to reader surfaces. “Published” and “saved changes”
are overlapping states, not mutually exclusive. Compare structured document
values rather than serialization key order. Apply relationship facets to both
endpoints before edge text search, and preserve semantic timeline ordering when
adding card sorts. Keep dirty-editor navigation guards and clear-filter recovery
in real component regression coverage.

### Local reference pickers

When a creator edits references among already-authorized notebook records, derive
search results from the supplied collection rather than adding broader source
reads. Keep search/kind filters transient, batch large lists, and require an
explicit target action. Fence self references, duplicate target/type pairs and
collection limits both in options and the update helper. Do not silently drop
unavailable references: retain their labels until explicit removal. Preserve
other draft fields and use the existing Save permission/revision boundary.
Lettin's `relationship-authoring-model.test.ts` and
`wiki-relationships-editor.test.tsx` exercise this contract; local DOM acceptance
remains distinct from hosted browser and publication verification.

## Private reader references

Social saves must not silently become public profile data or popularity signals.
Store actor-owned source IDs instead of private document copies; project live
published card fields when reading and return unavailable references after
unpublishing. Bound insertion quotas atomically, make explicit save/remove
idempotent, and bind both reads and writes to the expected app-session actor.
Include the actor in client cache keys. Standalone library routes must be excluded
from workspace-alias probes and use request-time suspended auth boundaries.
Lettin's bookmark D1 and route regressions cover these contracts.

## Derived reader document navigation

Derive reader outlines from the selected published projection, not workspace
queries or editor buffers. Match the renderer's tree paths, depth cutoff and
ignored leaf children when assigning bounded navigation targets. Plain labels
must escape markup and exclude author IDs/link/image metadata. Scope targets per
document and keep duplicate heading titles distinct. Open enclosing folds before
focusing/scrolling, respect native modified clicks, and avoid forced motion or
history churn. Record that tree-position targets can change after republishing;
DOM fixtures verify actions and boundaries, while real layout/focus remains a
hosted browser gate.

## Creator-authored guidance

Keep advisory creation metadata separate from access grants and profile sharing.
Bound plain-text fields in the server draft schema and validate enumerated
preferences; no choice should mutate collaboration roles. Save and publish through
existing revision/permission fences, exclude long guidance from catalogue
projections, and test later edits/clearing against older published snapshots with
real local D1. Source copies can retain authored metadata only within their
explicit private-copy scope. Review portability allowlists independently.

## Reports dashboard totals

Contacts shares Daily semantic report status cards with Periodic. Daily totals count
recipient rows; Periodic totals count report records. All periodic excludes Daily
because these units differ. Preserve legacy view/report filter URLs and independent
Daily/Periodic date/status scopes. Server totals and categories must use the same
complete active predicate as rows, before pagination. Never display loaded-row
category counts or stale/unknown totals as zero. Ordered scans must reject incomplete
count receipts and duplicate IDs; scopes above their explicit read bound require
narrowing instead of truncated totals. Preserve 100-report delivery selection and
actor/scope epochs. See `apps/docs/platform/applications/reports.mdx` and the focused
report-list/query and panel-counts regressions.


## Parley practice and Meet handoff

Parley shares the Meet runtime but owns discovery, scenario selection and private
facilitator review. A review link must resolve the `meet` app origin explicitly:
the shared runtime’s `BASE_URL` points at Parley when running there. Participant
invitations must instead remain on the current Parley origin at `/r/<code>`,
never `/sessions/<id>`. Codes do not confer authorization.

Reset participation acknowledgement when switching scenarios. Keep filtered selections
visible. Load private rubrics only after session-owner and meeting-host checks;
render the session snapshot. See the Parley product guide and studio setup,
invitation, review-route and Meet-link regression tests. Keep shared chat mention
markers lazy and unguessable; see the [native import checks](../../../../../apps/docs/build/development-tools/local-e2e.mdx#native-worker-imports).

## Calendar OAuth operator alerts

Calendar OAuth spike alerts use the existing `create_notification` queue. Configure
`CALENDAR_OAUTH_ALERT_RECIPIENTS` on Calendar. Resolve each address to a confirmed
root-workspace member and pass only p_user_id to create_notification; email-only
account_update rows are unsupported. Distinguish unresolved, preference-suppressed,
HTTP-failed and status0/unknown writes. Verify queue acceptance separately from
actual operator delivery. Keep the five-recipient bound, aggregate-only
payload, hourly recurring-hold cadence and nonfatal delivery status; never retry
an unknown notification write in the same run. The Calendar product decision
and `oauth-spike-notification`/provider-cron tests define this contract.

## Immediate notification selection

Read immediate request bodies after authentication with the256KiB/4096chunk
stream bound before JSON parsing, cancel overflow and return413 before database
work. Preserve400 malformedJSON and original transport errors. Count empty-chunk
no-progress reads as operations; byte limits alone do not bound chunk loops.
Apply a10second total incoming-body deadline and return408 before deliverywork.
Do not renew it on chunks or await an uncooperative cancellation; clear timers
on every exit and retain original overflow/transport errors. Cover stalled/drip
streams, exact deadlines, cancellation hangs and zero provider/database calls.
Explicit immediate batch_ids requests accept at most100 IDs with existing
single-ID length bounds; select deduplicated IDs using one capped private-schema
query. Unrequested batches remain pending. Preserve complete logs and atomic
provider-in-flight reconciliation. Empty-body automatic draining retains complete
pagination: capping its oldest window before rollout filtering can starve later
eligible deliveries. Add durable rollout-aware progress before bounding that path.
A request bound does not cap logs, devices, automatic prefetch or total spend.
See the Cron Control runbook and immediate-selection/request-budget regressions.
## Colab expiry runtime regression

Colab stores its completed expiry deadline in private state row3, atomically with
room/audit writes. Keep schedule extensions independent and preserve existing room
modes/end events. Use `apps/colab/src/server/room-alarm.test.ts` for bounded-operation,
duplicate/restart/deadline regressions and
`node --test apps/colab/scripts/verify-expiry-runtime.mjs` for the real local Worker
and SQLite transaction behavior. Queue local execution with `ttr resources run`;
use a private writable TMPDIR when shared temporary storage rejects writes. The
fixture uses isolated configuration, loopback requests and no production bindings;
its harness closes after tests. RPC handler invocation does not prove hosted alarm
delivery or automatic retry semantics. See the Colab feature page for cost units
and remaining acceptance evidence; release builds stay in CI.

## Typed quick capture

Reuse the existing notebook entry-kind list and authorized create command for
plain text capture. Default to a page, retain the selected kind on failure, and
reset it only after successful capture, explicit confirmed local discard or context replacement. Keep pending and
dirty-editor fences on every input, including kind selection. Do not inject
structured starter metadata or publish captured entries implicitly. Cover the
supported kinds against the draft schema, translated rendered labels and actual
D1 publication/workspace/revocation boundaries; local fixtures do not establish
hosted dialog acceptance. See the Lettin feature decision and quick-note tests.

Local draft discard requires an explicit review and confirmation, leaving saved
entries untouched. Closing the form preserves its nondurable draft and dismisses
discard review. Fence save, editing and discard against pending commands and editor
blocking; check the handler as well as disabled buttons. Regression coverage should
exercise cancellation, close/reopen, context boundaries and the saved-entry Open
action after a later local discard.

### Local D1 quota fixtures

Seed large boundary datasets with a set-based SQL statement and assert the exact
seed count before testing concurrent production mutations. Hundreds of separate
prepared statements in a fixture batch can exhaust the per-test timeout under CI
load without exercising more application behavior. Preserve the real mutation,
quota race and cross-actor assertions; do not raise global timeouts or replace D1
with mocks. Catalogue pagination fixtures should seed published snapshots in one
set-based write; preserve separate real publish/save mutation tests and assert the
row count before queries. A timed-out sequential seed can keep running and contaminate
the next test even when its cleanup hook ran. Lettin's creator-bookmark quota regression uses 499 seeded references
and two concurrent saves to verify the 500-reference boundary.

## Scoped artwork reading dialogs

Use the already projected gallery item and its validated media URL for a larger
reading view. Preserve alt text, caption and credit; use accessible dialog titles,
localized close controls, focus return and Escape behavior. Keep the dialog closed
until the reader asks to open it. Direct media URLs preserve revocation checks;
do not introduce optimizer caches, download endpoints or permission changes.
In jsdom, assert the rendered referrer-policy attribute and allow the shared
Radix focus scope's deferred unmount callback to settle before asserting focus
return; keep the actual dialog interaction rather than replacing it with a mock.

### Published outline search

Filter only the current bounded displayed heading labels, with Unicode/case
normalization and a bounded ephemeral query. Keep full content and truncation
feedback intact. Reset local search when labels or scoped targets change; isolate
articles and retain disabled private-preview defaults. Clear/empty recovery must
keep heading navigation and enclosing-fold focus behavior. Do not search source
IDs, omitted content, drafts or unavailable projections, or persist reader queries.
Coverage: `document-outline-search.test.tsx`.

### Public profile projections

Public profile reads must use explicit query and response allowlists, independent
of authenticated current-user DTOs. The default visible identity is avatar,
banner, display name, and biography. Saving or publishing a notebook does not
consent to sharing other profile details. Owning app surfaces must persist an
explicit sharing choice, default legacy records to private, and enforce it on
server reads and metadata. Lettin About sharing is separate from canonical
account identity; see the profile decisions in the Lettin and user-management
feature docs and their projection/privacy regression tests.

## Date-only creator planning handoffs

For navigation-only ecosystem integrations, use registered app origins and carry
only the minimal explicitly chosen navigation value. Validate Gregorian day
strings without rollover or server timezone conversion; keep notebook IDs and
private text out of a date-only Calendar handoff. Destination session/workspace
permissions remain authoritative. Block navigation during unresolved editor
changes and reset context-local selections together with their owning context.
See the Lettin Calendar decision and URL/rendered regressions.

## Reviewing collaborator capabilities

Stage owner access changes with immutable member IDs and workspace/notebook
context. Describe edit/publication capabilities explicitly before confirmation;
recheck current eligibility and ownership without treating UI checks as authority.
Cancel sends no command, failure preserves review, and a synchronous submission
fence prevents duplicate clicks before mutation state rerenders. Reset controls
on context changes. Recipient acceptance is a distinct workflow; do not claim
an owner confirmation establishes recipient consent. Lettin's collaborator DOM
and D1 role/revocation regressions cover these boundaries.

## Staging a published snapshot as a draft

Keep snapshot restoration separate from persistence and publication. Confirm the
local replacement, clone the available published value, replace the whole draft
rather than merging authored optional fields, and reset tag/rich-text buffers together.
Retain current private workflow labels separately from the public authored snapshot;
never restore historical public labels over current private metadata.
Preserve the last saved draft for local discard. Pending mutations and every cover, inline or gallery upload, together with
source editing, must block restoration, including confirmation after availability
changes. Use existing save commands and actor/workspace/revision/target fences;
staging a snapshot does not revive unavailable references or grant publication.
See the Lettin decision and restore/editor/local D1 regression coverage.
## Published notebook collections

Use only the public snapshot payload when composing reader collections and search.
Keep overview documents, selected-entry URLs, chronological ordering and
relationship-label/endpoint search distinct. Count entries only where that count
matches the displayed collection; do not present entry counts as connection
counts. Empty-filter recovery should reset the visible controls together. Reuse
cards so content notices and published context remain visible before entry
selection. See the Lettin decision and public-entry collection regression.
Context-reset keys must include the control's identity when stateful components
share a parent. Workspace/notebook IDs alone collide between sibling quick-note
and Calendar controls. Lettin's Studio browsing regression checks key warnings,
state retention across section changes and reset on notebook changes.

## Apps picker access

Use the launchable app registry for the complete picker catalog and destination
URLs. Resolve availability through the shared dashboard access policy and the
signed-in workspace actor. Scope client queries to the actor and workspace.
Render pending, denied and unavailable options without anchors so pointer,
keyboard and speculative navigation all respect the access result. Keep
authorization on each destination. See the
[Apps picker behavior](../../../../../apps/docs/platform/personalization/sidebar-navigation.mdx#apps-picker).

## Scoped document export

Use explicit publication scope and affirmative owner consent for bulk private
exports, rather than assuming ordinary collaborator reading permission implies
private portability consent. Project through the active document schema, omit
identity/grant metadata, and filter structured references against included IDs.
Bound entry counts and encoded bytes before large reads, then recheck notebook
permissions before response. On the client, reuse the server-verified workspace
actor lifetime and an intent lease to suppress stale downloads after account
change, dialog closure or unmount. State clearly when URLs rather than asset bytes
are exported and when saved reads do not form an atomic database snapshot.


For portable file imports, treat source IDs and export provenance as untrusted
context. Use a schema-projected, actor/workspace-bound expiring preview followed
by explicit apply; allocate fresh IDs and remap only included references. Source
consent never grants access to referenced media. If asset bytes and transfer
permission are absent, remove image and hyperlink targets and explain the loss
before apply. Reuse the private D1 import transaction and fence preview source so
one importer cannot apply another importer's privileged plan. Keep consent,
publication and creator revocation regression evidence separate from hosted CI.

## Explicit public routing links

Public copy/share controls must derive destinations from an already-public server
projection, not `window.location`, arbitrary search values or private workspace
routes. A canonical route helper validates shape but does not grant source access.
Copy only the public routing URL and whitelist supported query keys; avoid actor,
tracking, draft and profile metadata. Do not freeze publication by copying a link.
Use explicit visitor intent, clipboard failure/manual selection recovery, duplicate
submission fences and keyed destination lifetimes to suppress stale completion.
Shared components can receive localized labels from owning apps instead of adding
implicit shared translation keys to unrelated app bundles.

## Private creator workflow metadata

Treat internal drafting labels as distinct from publication status and access
roles. Exclude private metadata in the atomic publication write and again in all
public projection reads, including historical snapshots and nested entries.
Retain the saved draft and existing permission/revision checks. Test real D1
publication plus historical JSON, revocation and workspace fences. Compose studio
filters over saved authorized records, preserve search, and explicitly document
whether relationship filters require both endpoints. Never infer publication from
a readiness label or add it to public profiles.

Scope mounted studio regression selectors to the labeled control. Calendar date
inputs and publication facets can precede search or work-stage controls; selecting
the first input or select can exercise the wrong flow. Verify sibling controls
remain unchanged when composing filters.

### Explicit source references on copies

Keep source references optional when copying saved creative records. Derive the
source ID from the already-authorized, revision-fenced record instead of accepting
an arbitrary target. Default the choice off, clear it on reopening, and explain
that later publishing the copy retains the reference ID without publishing
source content or granting source access. Preserve public projection filtering
so unavailable source references remain omitted. Clear inherited graph references and
retain the existing same-notebook, artwork and atomic write fences. Test the
private copy and later published projection independently with real local D1.

## Private document statistics

Derive writing metrics from the current authorized editor buffer without storing
new fields or enriching public projections. Join adjacent inline text but preserve
block boundaries; exclude attributes and ignored leaf children. Use Unicode word
and grapheme segmentation and state the whitespace rule. Label bounded partial
results and unapplied source-mode exclusions explicitly. Count depth-clipped nodes
against the same traversal budget so a wide rejected frontier remains bounded. Memoize against the
content object so metadata edits do not traverse the document again. Lettin's
writing-statistics model and bilingual DOM regressions cover these boundaries.

## Ordered creator properties

Reorder authored array properties in the existing private editor buffer, preserving
values and unrelated metadata. Duplicate labels need position-specific accessible
controls; disable boundary moves and keep keyboard focus with the moved item.
Saving and publishing remain distinct existing revision/permission operations.
Lettin's fact editor DOM and real D1 snapshot tests cover order persistence and
private revisions without introducing storage fields or access grants.

### Creator reference availability previews

Review reference availability from authorized notebook records only. Deduplicate
links and relationship targets; render no raw ID or guessed title for an unavailable
target. Treat a current published target snapshot as availability information,
not reader authorization or an immutable historical version. Keep notebook
publication and server-side reference filtering authoritative. A private preview
must not publish targets, copy private text to readers or grant access. Lettin's
reference review and version-switch regressions cover this boundary.


### Optional localized fact labels

Keep creative fact starters explicit and append-only. Do not replace matching
labels or values, infer personal profile data, or store hidden template metadata.
A localized label becomes ordinary authored text at addition time; changing the
interface locale must not rewrite it. Preserve existing collection limits and
save/publication fences. Lettin's character fact starter, ordering and local D1
regressions cover this behavior.

### Explicit context facts in private copies

Append context metadata only when explicitly requested, validate its bounded
label/value and entry-kind scope, and preserve existing facts rather than matching
or replacing labels. Respect the original collection limit. Keep source-link
consent separate, read the saved source revision, and repeat actor/workspace/media
fences in the atomic copy. Context copies never transfer grants or publication.
Lettin's context-copy D1/UI regressions cover these boundaries.

## Published reader sequences

Derive previous/next destinations from the same filtered public projection used
by the reader sidebar. Hide the controls for an excluded selection or a list
with fewer than two entries; never wrap to another notebook or resolve missing
IDs through private APIs. Reuse the public reader's entry selection/URL handler.
Cover filter changes and both list ends alongside localized accessible labels.

## Session writing aids

Keep optional session targets separate from authored drafts and public projections.
Use the existing keyed editor lifetime to reset local state on source changes.
Count current body content through the bounded Unicode statistics helper; withhold
completion claims while source edits are unapplied or traversal is partial.
Document session-only retention and avoid interpreting a reached target as a save.

## Published entry tag discovery

Build tag suggestions from projected published entry metadata, not notebook tags
or private studio drafts. Keep suggestions bounded while permitting exact manual
input. Apply tag admission before sidebar/collection/sequence and relationship
endpoint filtering; retain selected-document reading without stale neighbor links.
Clear all local reader filters together and test combined search/kind/tag behavior.

## Scoped public catalogue recovery

Check public creator eligibility with an unfiltered published catalogue, separate
from search/tag/page results. Empty filtered lists need scoped clear-filter links,
not an identity 404 or a switch to global discovery. Reuse public filter validation
and first-page results, preserve owner-sharing projection rules, and cover
malformed parameters plus unpublished creators before accepting empty recovery.

### Private saved-stage summaries

Derive organization counts from the already-authorized saved notebook entries,
not the editor buffer or published records. Keep the summary dataset separate
from browsing facets, count historical missing stages using the documented
Unstarted default, and show zero stages. Explain that Ready is authored progress
rather than publication or completion evidence. Do not persist computed metrics
or extend public projections. Lettin's bilingual summary and studio filter
regressions preserve these boundaries.

### Composed creator browsing reset

When private browsing adds facets outside shared controls, pass an explicit reset
callback through the panel so Clear filters resets every facet together. Keep the
standalone controls' default reset, current section/selection and dirty-state
disabling. Do not clear editor drafts or persist browsing state. Regression:
`world-studio-progress.test.tsx` covers work-stage and standard-facet recovery.

### Character card fact previews

Use the card's existing authorized draft projection: public readers must replace
private draft fields with published snapshots before rendering previews. Show a
bounded number of escaped nonempty facts in authored order, with Unicode-safe
text bounds and full values retained in the entry reader. Do not infer profile
fields or add source reads/publication commands for presentation. Keep content
notices first and preserve the card's single explicit selection control. Coverage:
`character-card-facts.test.tsx`.

### Scoped published section links

Build heading links from the rendered published projection, rather than the raw
query selection. Preserve the owning route/locale and keep only the published
entry parameter plus a bounded rendered-heading fragment. Scope fragment lookup
to the current article and validate it against its outline before opening folds
and focusing; malformed or removed headings must not select a fallback target.
Private previews use local outline navigation. Preserve browser modified-click
behavior and history state; explain that node-position anchors can move after
republishing. Cover actual rendered folds, reload fragments, query omission and
private projection boundaries with document-outline-navigation regressions.

### Scoped notebook copies into Drive

Use the canonical workspace storage client for explicit bounded JSON-copy actions.
Keep source-export consent separate from unchecked destination-sharing consent,
unique generic filenames and overwrite disabled. Guard each injected transport
stage against actor/context changes, including signed PUT and finalization; omit
progress/XHR paths when they would bypass that guard. Preserve successful, partial
finalization and uncertain results rather than equating upload with saved metadata.
The canonical storage client retries a failed signed PUT without Content-Type.
Fence transport admission to one PUT per explicit action when this copy contract
forbids retries; a context guard alone does not prevent that fallback.
No automatic retry or deletion; previously admitted writes may finish, and source
retirement does not retract separately authorized copies. Keep default downloads
and their local-only behavior intact. Coverage: notebook-drive-copy and
notebook-export-drive tests; hosted access acceptance is independent.


### Scoped Lettin-to-Drive authentication

Notebook copies use dedicated first-class web upload and finalization endpoints
under `workspaces/:wsId/lettin/drive-copy`. They accept a verified Lettin app
session, recheck the expected actor and workspace membership, and require Drive
management permission. Generic Drive routes retain their existing Drive/Finance
session audiences. Copy endpoints restrict uploads to non-overwriting, uniquely
named JSON objects in the Lettin directory, bounded to 10 MiB. Finalization
rechecks the workspace provider and actual object metadata; a provider change or
unconfirmed object does not report success. No source permission, publication,
automatic retry, rollback, or runtime migration is inferred from this boundary.
Signed-session route fixtures use the production token verifier, with workspace
and provider adapters isolated. Hosted authorization and upload acceptance remain
separate gates.


### Published reading counts

Public reader indicators must derive from the selected `published.content` only.
Reuse Lettin's bounded writing-statistics model for body length; opt in explicitly
from PublicWorld so private DocumentView previews keep their existing behavior.
Count expandable body text, exclude metadata/marks/media, and retain the partial
warning at traversal limits. Do not imply reading time or draft publication from
these counts. Regression: `published-reading-statistics.test.tsx` and
`writing-statistics-model.test.ts`.


### Reader-local presentation

Keep reader size and spacing controls outside the published projection. Scope
styles to the mounted reading wrapper, use finite choices and a combined reset,
and key the local state to the notebook rather than each selected entry. Suspend
styles in browsing without discarding choices; keep private previews and author
theme settings separate. See the Lettin reader decision and
`reader-presentation.test.tsx`/`public-world.test.tsx` transition regressions.

### Authorized overview facets

Private Studio facets must derive both visible records and options from the
current authorized overview. Do not keep an independent record cache or query
extra source content to populate a facet. When a selected tag disappears, remove
its option and reset the selection; workspace changes reset all local facets.
Cover combined facets and revocation with rendered tests, and distinguish those
fixtures from hosted account acceptance.

## Invoice export recovery verification

For an invoice PNG failure, verify a retry on the same mounted card, not only
the error notice. Cover renderer rejection and a null blob, no download on failure,
one pending retry despite repeated clicks, and one successful download with URL
cleanup. Retain the actor/workspace/content replacement tests so recovery cannot
clear a newer attempt. `invoice-png-lifetime.test.tsx` exercises these synthetic
boundaries; real browser canvas and authenticated customer recovery remain separate
evidence. Reconcile existing invoice fixes before changing billing date rules.

## Connected Mail provider boundaries

Personal Gmail/Outlook accounts remain separate from managed Mail domains and
shared mailbox roles. Bind every credential read to actor + workspace; consent
must use browser-bound, expiring, atomically consumed state and PKCE. Keep tokens
encrypted with owner-associated data and compare credential revisions on refresh.
After a successful refresh, update every coalesced request account snapshot so
message metadata fan-out does not repeatedly refresh an obsolete revision. Clear
the OAuth state cookie using its original callback path.
Provider mail actions must update provider state, not only a local projection.
Preserve To/Cc roles and Reply-To multiplicity, omit Bcc from replies, and resolve
forwarded attachments from the authorized provider account. Gmail reply sends
and drafts need the source thread ID as well as References/In-Reply-To and a
matching subject; forwards and changed subjects should not force that thread. Use persisted send
claims; never automatically replay an ambiguous provider mutation. Graph MIME
draft edits require a confirmed replacement before deleting an unchanged original
with an ETag fence. Preserve original draft HTML, inline content IDs and threading
from authorized source bytes, rather than copying the sanitized preview as the
new source. Bound aggregate attachment bytes before base64 allocation. Record
partial replacement failures truthfully.

Task previews must preserve external Google/Outlook meetings even when local
copies are unlocked. Keep Web, Calendar and Tasks on the shared blocked-event
policy. See the Mail and Tasks application docs and connected-provider regression
suite for setup, behavior scope and real-account delivery evidence.

### Calendar native response protocol

Google meeting replies must retain the freshly read ETag in `If-Match`; missing
versions reject before dispatch, including outside the recoverable mutation mode.
Patch only the invited self attendee with `attendeesOmitted` and explicit guest
notifications. A stale version must not silently refresh and retry the intent.
`apps/calendar/src/lib/calendar/meeting-provider-protocol.test.ts` runs the real
SDK serializer behind a closed synthetic fetch boundary; response-route tests
check private conflict propagation. These fixtures are not organizer receipt
proof. Real-account acceptance requires an authorized dedicated calendar and
separate organizer observation; keep production provider admission held.

## Employee restoration transport

RESTORE and reconciliation POST routes use the portable restoration helpers in
`packages/utils/src/internal-accounts`; Infrastructure entries are compatibility
exports. Keep the RESTORE runtime gate independent of CREATE and default off.
Before provider unban, separately read back the exact reserved and attempted
operation; before reporting restored, read back completed state and revision.
Repeat the same request actor authorization before each RPC/provider boundary and
before response disclosure. Never retry an unknown provider outcome or replace
its operation UUID. See the Infrastructure application docs for real SQL/Auth
qualification gates and the Web restoration transport/runtime regression suites.


## Legacy employee address migration surface

Web owns the default-off `address-migrations/{inspect,migrate}` POST endpoints;
Infrastructure uses the typed internal-api consumer. Reuse the existing confirmed
root-admin Infrastructure authorizer and browser action/origin/fetch-site fences.
Never accept a client actor. Readiness needs independent journal/provider reads;
retained operations stay inspection-only. Keep actor/workspace recovery tuples
and consume the single client dispatch before awaiting it; independently inspect
even a completed mutation reply. No provider retry or replacement UUID after an
unknown outcome. See the employee address migration runbook and Infrastructure
product decision for supplier/mailbox/activation gates and regression coverage.

For employee POSTs behind Infrastructure external rewrites, use the shared
employee origin predicate and Web's verified Infrastructure bearer resolver.
Next's external proxy preserves Origin but changes Host; never infer trusted
browser origin from forwarded headers. Keep origin acceptance separate from
fresh actor/permission checks. See the Infrastructure application guide's
"Employee POST origin boundary" and `employee-request-origin.test.ts`.

- Attendance acknowledgements retain later drafts and invalidate the submitted scope;
  keep drafts outside server cache and send complete notes while RPC omission clears.
  Contacts recipient completion saves current dirty remarks with their revision;
  omit pristine snapshots. Prove persistence with real cards/transport and remounts
  from stored rows. See Contacts modules decisions and deferred/remount regressions.

## Original employee CREATE observation

Recover uncertain CREATE replies through the authenticated uncached original
operation GET, never employee RESTORE/reconcile or a repeated POST. Preserve the
actor/workspace-scoped operation reference before dispatch without a password;
fail closed when storage fails. Completion needs independent exact active
onboarding provider identity and fresh SQL account/profile/mailbox/grant proof,
followed by actor reauthorization. Keep the GET supplier observation-only and
retain attempted phase fences. Bound read admissions across remounts and stop on
conflict, revocation, retired scope or budget exhaustion. See
[employee schema qualification](https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/development-tools/employee-schema-qualification.mdx) for the
contract, limits and regression/hosted evidence distinction.

### Simple Infrastructure account forms

Use automatic read-only readiness on Restore open and retain exact email confirmation.
After explicit Restore submission, at most one matching-operation reconciliation
may follow through the portable consumer; never replay RESTORE or mutate on open.
Keep technical readbacks and audited CREATE adjudication in Advanced recovery,
while ordinary messages give a plain next action. Unknown CREATE retains the original
operation and requires its existing explicit adjudication; password fields and secure
generation stay in memory and clear on close. Preserve independent completion proof,
actor/workspace fences and the separate retained-mailbox adoption workflow. See the
Infrastructure application decision and creation/restoration/reset dialog regressions.

### Calendar civil dates and timer teardown

Use `allDayEventCivilDates` for both date lookup and rendered all-day end bounds;
pass the resolved calendar timezone into classification, including DST spans.
Check zoned midnight using wall-clock fields, since Day.js `startOf('day')`
can depend on the host timezone. Preserve UTC-midnight legacy import dates and
exclusive ends. Test browser/calendar timezone disagreement and both DST changes.
Tracker completion notifications need effect-owned timeout cleanup in addition
to the elapsed-time interval cleanup. Fake-timer regressions must unmount before
restoring real timers; see the Calendar application decision and tracker tests.

### Native timezone preference throttling

Trace mobile preference requests through `ApiOrigins.baseUrlForPath`, not only `ownerForPath`: personal/workspace calendar-settings GET/PATCH now default directly to Web, while older published builds retain Infrastructure-to-Calendar routing. Keep Web settings paths out of satellite rewrites; changing the mobile host alone can still send traffic back to Calendar. Inspect the Web Worker configuration and the active hosting policy separately: application MFA cannot bypass a provider challenge before application execution. Reuse the Bearer actor already verified by the MFA guard for exact preference GET/PATCH quotas; do not add an authentication request or rely on a warm trust cache.
Keep preferences bounded and separate from unrelated gateway traffic. Retain anonymous quotas, MFA, IP blocks and route permissions. Test cold-cache/shared-IP rejection, token rotation, actor isolation, forged credentials and Settings mount request counts.
Middleware logs alone cannot attribute a TestFlight incident; obtain safe rejection headers and correlate both hosts. See the Calendar settings decision, native API protection runbook and `api-proxy-calendar-preference-reads.test.ts`. Keep the calendar preference Web routing fix independently deliverable before native integrity. `NATIVE_INTEGRITY_MODE` defaults to `off`; `monitor` may record only scalar verification verdicts and must continue through existing auth/MFA/quota/permission controls on every integrity failure. Enforce only after operator acceptance of real providers, signed devices, nonce/counter replay storage, key deletion and unsupported/older-client policy. The guard also covers existing Web browser/server consumers without proofs, so keep enforce inactive until their proof coverage or a separately reviewed trusted-browser policy is accepted; never bypass by omitted header or User-Agent. Do not infer Vercel hosting clearance from a valid app proof. Follow the [native integrity runbook](https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/devops/calendar-native-api-protection.mdx#native-integrity-rollout-default-off) for configuration, acceptance and rollback; keep tokens, key IDs and request bindings out of logs. Turnstile fallback is separately default-off and requires server-owned unsupported-actor eligibility; live Apple or verified Play capability bars the downgrade. Request-owned verified-user reuse applies only to the exact unchanged Request in one process; distinct proxy/route objects or runtimes resolve identity normally, never through a trusted client header or assumed cross-runtime WeakMap.

### Storage object key transport

At Supabase URL-interpolating upload boundaries, encode logical object keys once
with `encodeStoragePath` from `@tuturuuu/utils/storage-path`. Keep metadata,
duplicate checks and returned application paths logical. Audit components,
hooks and generic file helpers: even UUID prefixes can carry raw user filename
extensions. Use the real installed SDK and a synthetic fetch transport to
assert the once-decoded request pathname and empty URL search/hash, including
`%41`, `?`, `#`, and Vietnamese NFC/NFD names. See the object key transport
section in [storage egress protection](../../../../../apps/docs/build/devops/storage-egress-protection.mdx).


### Drive and private attachment storage

Use `@tuturuuu/storage-core/drive-path-policy` at Drive boundaries, including
mutations and export capabilities. `view_drive` and `manage_drive` never authorize
`chat/**`, `chats/**` (AI chat, Mind, temporary/native/voice resources),
`external-apps/**`, `AI Agent Imports/**`, `mira/images/**`, or `recordings/**` private
media. Use the owning application's authorization and content guard for private
reads. Preserve private-byte quota accounting while
excluding private filenames/sizes from Drive listings and analytics. Do not put
this Drive-only denial in the generic storage read signer: authorized native chat
and Meet callers also use it. See the Drive application's private attachment
boundaries decision and its route/policy regressions.

## Standalone API foundation

For the explicitly authorized `apps/api` Worker migration, use the [standalone API runbook](../../../../../apps/docs/build/devops/standalone-api.mdx). Domain operations register through one policy/schema pipeline. Protected operations fail closed until the concrete Web guard and principal adapter is verified; retained Next routes keep their existing guards. Do not import Node-only graphs or treat generated inventory as runtime acceptance.

Calendar provider-sync envelopes distinguish productive `ok` runs from a
provider whose entire nonempty sample failed transiently. Keep the bounded
`degraded` / `transientProviders` contract wired through Cron Control's real
reader and durable ledger. Degraded runs reset the fatal streak without
advancing the last productive completion; holds and revocations remain nonfatal.
See `apps/docs/platform/applications/calendar.mdx` and the scheduler contract tests.


### Verified mailbox identity

Use `getVerifiedAuthEmail(admin, userId)` from `@tuturuuu/supabase/next/user`
for recipient-email authorization. It reads Auth by the authenticated subject,
requires a matching id, and returns no mailbox unless `email_confirmed_at` is set.
If Auth was already fetched and subject-bound, use `getConfirmedAuthEmail(user)`.
Keep editable profile/contact emails and supplied session emails for display only.
Direct recipient ids remain valid without a confirmed mailbox. Cross-app SQL must
canonicalize at both minting and redemption so outstanding handoffs follow the
same rule; preserve the signed MFA transfer and existing bearer-redemption ACL.


### Staff-session authorization

Use `@tuturuuu/utils/email/staff-session` only with a current subject-bound Auth
user containing provider identities. App-session and profile projections require
`getVerifiedAuthUser` first. Preserve independent workspace/role and feature gates;
an address syntax predicate or UI visibility flag never grants staff authority.
See the staff-session decision in `apps/docs/platform/architecture/authorization.mdx`
and the shared helper's identity matrix and route denial regressions.

For AI memory or billing attribution, resolve the request scope with
`authorizeAiWorkspace` before provider or memory work. Temporary authentication
does not grant workspace membership; retain a canonical authorized workspace id.
### Web cron scheduler handover

The five web Vercel schedules have a dormant candidate in the existing Cron
Control Worker. Follow [the web cron migration runbook](../../../../../apps/docs/build/devops/web-cloudflare-migration.mdx)
for the shared execution gate, default-off/shadow modes, operation bounds and
stop/drain/owner-switch sequence. A dispatch slot claim alone does not fence a
Vercel invocation. Retain the web boundary gate through rollback; an expired or
unknown operation requires reconciliation with its original identity. Validate
the real local workerd SQLite stop and restart test as well as the pure ledger
tests before enabling a job. This preparation grants no deployment authority.


## Abuse-guard command fairness

For assigned replay/password callers, pass trusted source and verified principal
identity through a request-scoped `client.withFairness` view. Never mutate a shared
client, key quotas by token/target, or replace durable quotas with a local cache.
The control object checks identity quotas and family spend in one transaction;
subject denials, retries and successful refunds still count. Bounded caches are
shortcuts whose misses recheck durable admission after eviction or restart.
Follow the [store runbook](https://github.com/tutur3u/internal-docs/blob/main/apps/docs/build/devops/abuse-guard-store.mdx#durable-command-fairness)
for defaults, canonical IP buckets, tests and remaining activation holds. Command
allowances do not establish a total bound on Worker/control-DO request billing.

All abuse-guard RPCs reserve family commands durably before subject execution.
Retain reservations for interrupted or skipped work; never defer accounting to an
isolate-local flush. Verify the budget across isolate replacement in workerd.
This limits subject commands, while the request-cost activation hold remains.

The shared `ratelimit` family has a two-second default call deadline for
cold-shard admission. Fail-closed callers return an unavailable response when a
counter times out. An increment can commit after its caller times out, so do
not retry it or fall back to another store. See the
[Upskii admission contract](../../../../../apps/docs/platform/features/upskii-account-link.mdx#rate-limit-store-availability).

#Public capability endpoints can share `admitPublicRequest` from
`@tuturuuu/utils/abuse-guard/public-admission`. Charge the trusted source before
database access and pass a stable digest to the subject gate only after verifying
the resource. Keep rate-limited and absent resource responses equivalent for
capability reads. Finance settlement uses this sequence with a Turnstile
challenge, tier verification and an allowlisted no-store projection.

## Staff identity checks before permission reads

For staff-only routes, reject unverified, foreign-tenant and disallowed-domain
identities before calling workspace permission readers: those readers query data.
Keep role permissions as an additional gate after verified identity checks.
The export and crawler denial matrix is covered by
`apps/web/src/lib/staff-session.test.ts` and `staff-exact-domain.test.ts`.
When a role gate is added to an identity-policy test, mock its permission boundary
and assert denied identities never call it; keep role-reader coverage separate.

### Tutoring payroll

Report and payroll export totals share internal-api's pure
`calculateTutoringPayroll`. Preserve the duration-bearing slot key until a
product decision changes it. Apply `view_payroll` or a verified actor-to-workspace
teacher link before reading sessions with the admin client. Never trust a client
teacher filter as authorization. Apply the same self scope to detailed exports,
session lists and teacher pickers, which otherwise reveal reconstructible work
hours. Require both export dates and an inclusive span of at most 366 days. See the tutoring feature page and export route
permission/parity regressions.

Keep optional Support reads separate from the required Detailed XLSX request.
Check the original account and workspace after failed reads and again after
workbook serialization. Test a switch away and back during a pending export,
and reopen the workbook to check that a failed roster page leaves no partial
Support rows. See the tutoring feature page for the timeout and retry copy.

Parent-message previews also expose teacher work hours. Apply the shared teacher
read scope to both the preview session lookup and save, and return no preview
when a concurrent reassignment makes the scoped save miss. Keep the editor gate.

### Private native Worker admission

For owner-only native apps, keep admission at the Worker entry before assets,
Start server functions or rendering. Use the request-injected satellite auth
core with an explicit app target and secret; legacy satellite helpers may
fall back to database identity. Never permit that fallback before an owner
gate that promises zero data reads on denial. Mastermind's binding/key rotation,
short session and publication gates are documented in
`apps/docs/build/devops/mastermind-web.mdx`.

Keep emitted-Worker acceptance behind an explicit `test:runtime` command and
`.acceptance.mjs` filename so source-only gates cannot invoke it without an
artifact. Use `.invalid` hosts for isolated runtime preview fixtures; retain
production-like preview refusal in the source auth matrix.

### Multi-account switch verification

Account switches use service-role REST CAS on existing private tables. Match
sessions by device/user plus observed `updated_at`; match devices by ID, secret
hash, null-aware active user, observed `last_seen_at` and unrevoked state. Advance
both timestamps strictly; require one returned row from each update. Read outgoing
cookies without provider refresh, refresh the target detached at most once, and
flush buffered session cookies only after both CAS updates. Active removal must
sign the browser out if fallback fails. Run `rest-cas.test.ts`,
`rest-transport.test.ts` and `account-switch-auth.test.ts`; these use synthetic
provider transport and do not prove deployed provider or cross-origin ordering.
See [shared-session scope](../../../../../apps/docs/platform/architecture/shared-session.mdx#account-switch-serialization).

### Native Tasks navigation and diagnostics

The catch-all native Tasks route pairs its resolved model with its loaded
pathname. Hide it when the router location differs, before awaiting the next
server function, and key board/workspace state by actor and resource identity.
Do not use a previous board's local snapshot as a loading placeholder. See
`apps/tasks/src/runtime/page-transition-router.test.tsx` and the Tasks
application page for the query-only navigation exception.

Native Tasks router, startup and root fallback diagnostics use fixed messages
without raw exceptions. CSP report diagnostics retain only allowlisted directive
and disposition classifications. See the Tasks native runbook for artifact
inspection and diagnostic privacy.

### Workspace picker component verification

The network-fenced fictional fixture and capture matrix are documented in
`apps/docs/platform/features/hidden-workspaces.mdx` under isolated component
verification. Preserve cached list choices on refresh failure, explicit retry,
and actor-scoped visibility gates when adjusting picker presentation. Verify
A → B → A resets for search, restore mode, pins, and recent selections with
`workspace-picker-content.test.tsx` alongside the actor lifetime hook tests.

### Native Worker HSTS boundary

Keep HSTS enforcement outside app-owned response wrappers and startup guards.
Use `withHstsResponsePolicy` from `@tuturuuu/start-bridge/response-policy` at
native Worker fetch boundaries with exactly `max-age=63072000`. Preserve
WebSocket upgrade responses. Regenerate only the owned boundary or runtime
assertion from the codemod template; retain app-specific startup and routing
content. Run the policy tests and fleet enumeration, then require sealed emitted
Worker runtime checks for delivery evidence. Source enumeration alone does not
prove emitted runtime behavior. See `apps/docs/build/devops/start-bridge-codemod.mdx`.
For bespoke Tasks, Drive and Shortener entries, run
`node --test scripts/hsts-bespoke-boundaries.test.mjs`; route suppliers are
isolated, startup guards are real, and WebSocket runtime acceptance stays separate.

The Apps primary Worker applies the outer HSTS policy after its staging cookie
wrapper, including the canonical-host refusal. Run
`node --test scripts/hsts-apps-boundary.test.mjs` for source-boundary regression
coverage. The staging gateway entry and asset-service bypass require separate
ownership and runtime qualification.

The handwritten Apps staging gateway finalizes HSTS after staging cookie and HEAD
wrappers. Its source entry regression is [`scripts/hsts-apps-gateway-boundary.test.mjs`](../../../../../scripts/hsts-apps-gateway-boundary.test.mjs);
it covers canonical-host refusal, missing assets, redirects, binding failures and
hostile duplicate headers. Route/framework suppliers are isolated; emitted Worker,
WebSocket upgrade and deployment acceptance require separate execution evidence.

The Mail HTTP Worker finalizes HSTS outside its handler, covering local 404,
mounted-session 409, build-info and RUM returns. Run
`node --test scripts/hsts-mail-boundary.test.mjs` for the source-entry regression.
The entry and handler execute with isolated framework/service suppliers and inner
response wrappers. Emitted Worker, real WebSocket upgrades and deployed behavior
require separate acceptance evidence.

Mail Worker type checks require the canonical declaration producer
`bun run --cwd apps/mail type-check:boundary` before the Worker program. The full
`type-check` script sequences app, declaration, Worker and config checks. Qualify
binding declarations with `wrangler types --include-runtime=false` against the
emitted `dist/server/wrangler.json`; preserve the checked-in declaration preimage
when generating temporary qualification output. Keep Void scratch output outside
the authored patch when running changed-file gates.

### UI SDK category-order pilot boundary

Keep `CategoryOrderPilot` explicitly opt-in and separate from the legacy editor
and active satellite persistence. Its controlled `value`/`onChange` contract
commits only on drop; Escape/Tab must cancel without persistence. Reject
ambiguous category names, localize live announcements, and keep exactly one
roving tab stop. Run its focused keyboard contract tests before proposing
changes; browser accessibility, hydration and exact-commit CI remain distinct
acceptance gates. See the Calendar application decision for scope and coverage.

### IME composition in custom keyboard submission

For text controls that commit or send on Enter, inspect the native keyboard
composition flag before acting. React handlers read `event.nativeEvent.isComposing`;
key code 229 also catches Safari composition-confirmation ordering. Preserve the
IME default action while composing, plus existing ordinary Enter, Shift+Enter,
Escape and explicit button behavior. Test the actual handler with composing and
non-composing events; a source-string assertion cannot prove the action is
suppressed. AI Studio model policy entry has focused regression coverage in
`apps/ai/src/components/policy/model-list-field.test.ts`.

### Legal footer presentation

Render legal footers through `stripInternalReviewSentences` from `@tuturuuu/legal`
in canonical and proposal surfaces, including native adapters. Preserve stored
legal text and public contact sentences. Canonical legal pages omit the
upcoming-changes line and links to `/legal/changes`; keep that route directly
reachable and retain its own view/language controls. See
[legal publications](../../../../../apps/docs/platform/features/legal-publications.mdx)
and both apps' `src/components/production-legal-notices.test.tsx`.

## Meet activities browser fixtures

Use the [Meet fixture runbook](../../../../../apps/docs/platform/applications/meet.mdx#meet-activities-browser-fixtures)
for checkout smoke tests and screenshots. Resolve workspace imports in the
fixture's Vite config so browser verification starts after dependency install.

## Meet managed-WAF transport

Inventory Start transports before changing them: structured Meet inputs use POST
and the inputless workspace read also avoids GET framework-context serialization.
Keep auth, validators and query cache keys intact. The invite continuation cookie
is host-only and compact; shared Supabase cookies remain auth-owned. A Worker
header filter cannot prevent an ingress cookie-rule match. WAV upload parts are
binary multipart and the chunks route denies transcription before input reads.
See [Meet managed-WAF contracts](../../../../../apps/docs/platform/applications/meet.mdx#managed-waf-request-contracts)
for the inventory, contributor-only exception proposal and hosted acceptance gaps.

Request-only consumers use `@tuturuuu/start-bridge/request-context/reader`;
store installation belongs in the server adapter. Preserve the legacy `/core`
installer export. Run request-context graph and store-boundary tests after
changes. Client provenance qualification is opt-in and requires real emitted
artifact CI evidence; unit hook tests alone cannot establish client isolation.

### Board task page caches

Board-wide task views use an infinite query under `tasks-full`. The same query
prefix also contains array-backed sprint and ticket queries. Use the task
cache adapter in `packages/utils/src/task-helper/board-task-query-cache.ts`
for writes and rollbacks across the prefix so task edits preserve cursor
state. Keep the route's 50-row response budget and the List view's bounded
initial render covered by the Tasks performance tests.

### Mounted document security

Use `withDocumentSecurity` from `@tuturuuu/start-bridge/start/app-config` around
app-owned Worker options and `createBridgeRootRoute({ trustedTypes: true })` for
bridged roots. Custom roots place `trustedTypesHeadScript()` before application
scripts and propagate `requestNonce()` into Router SSR. Custom Workers must
create a nonce inside their request context and use the same value in the CSP.
The shared handler answers `/api/csp-report` locally when CSP is configured.
Pass each app's extra named policies explicitly; do not allow wildcard policies.
See `apps/docs/platform/architecture/one-origin-security.mdx` for binding names,
clean-window acceptance, custom LMS/Apps handling, and rollback scope.

For external script loaders, pass exact URLs through
`createBridgeRootRoute({ trustedTypes: { scriptUrls: [...] } })`. Include required
query parameters and cover rejection of sibling URLs. The default policy runs
even during report-only rollout, so an incompatible loader needs this explicit
configuration before traffic acceptance.

### Mounted satellite proxy authentication

Use `createMountedAppAuth` from `@tuturuuu/auth/proxy` for shared-origin page
and API admission. Select it with `isMounted(request)`, resolve protected APIs
with `resolveSession`, and send page/verify-token requests through `auth`.
Keep public routes and machine transport exceptions explicit in the owning
proxy. The factory requires the registered base and shared origin; it retains
LMS aliases in the login callback. Its dependency argument accepts the shared
resolver and verify consumer for focused tests. Do not refresh an access-token-only
mounted session or create a separate mounted login redirect. See
`apps/docs/platform/architecture/shared-session.mdx` and
`packages/auth/src/proxy/mounted-app-auth.test.ts` for behavior and coverage.

### Docs realtime

Docs live editing uses the dedicated Worker and a service-only SQL epoch fence.
Keep both REST document update paths under the database guard and keep Meet-owned
documents outside this pilot. For loopback drills, fixture boundaries, cleanup
and stop verification, use the
[co-editing runbook](../../../../../apps/docs/build/development-tools/docs-realtime-coediting.mdx#local-runtime-drill).
Keep the reconnect snapshot, cursor and replay acknowledgments behind the
snapshot transaction. The focused room recovery tests inject a failed storage
transaction and verify that the pending batch remains unacknowledged.


## Fetching public URLs from a server

Use `@tuturuuu/utils/public-fetch/server` for public HTTP(S) downloads and
managed cron requests. Keep each caller's byte budget, timeout, redirect cap,
and response policy. On Workers, keep `global_fetch_strictly_public` enabled and
use native fetch with per-hop URL and A/AAAA DNS pre-checks. Opt untrusted
download URLs into `blockPlatformHosts`. The Worker resolves again at dispatch,
so the hosted routing flag remains required. Undici's dispatcher pins vetted DNS
records on Node.

Run `bun run --cwd packages/utils test:workerd` for the offline runtime regression
and the affected callers' Node SSRF suites for destination and DNS coverage. See
the [native migration runbook](../../../../../apps/docs/build/devops/native-start-migration.mdx#fetching-public-urls)
for the hosted routing boundary.

## AI model catalog operations

The root-admin model catalog API and `ttr ai models` share the private catalog
RPCs. Keep entitlement writes and their audit rows in one transaction. Empty
Studio and plan allowlists mean unrestricted access. The global language
preference is a separate nullable column and applies when the plan has no
explicit language default and allows the model. Refresh Vercel metadata only
through the bounded catalog snapshot path, which preserves enablement and
checks the durable stop lease at commit. See the
[model catalog operator contract](../../../../../apps/docs/platform/ai/model-catalog.mdx).

### Meet live Upskii assessment verification

Keep live assessment commands on the existing native Upskii gateway and
room service. Provider preparation authorizes and pins the assessment
revision. The durable room owns pacing and elapsed-time admission. It
stores only readiness, timing and receipt status, so neither a countdown
tick nor an answer requires a room write. Use the same provider attempt
and canonical submit on a deliberate retry after checking disposition.

Run the realtime Meet Vitest suites, the Meet Core Upskii Vitest suites, the
Web gateway and CSRF Vitest suites, and the Bun
`apps/meet-realtime/src/room-do-settings.test.ts` fixture. Exercise closure
after room restoration, after provider authorization and before dispatch,
and during an already admitted submission. Provider acceptance must cover
canonical gradebook writes, guest eligibility, revision isolation, and
name-only ranking after canonical release. Configuration and behavior
are documented in the [Meet Upskii feature](/platform/features/meet-upskii-presenter).
