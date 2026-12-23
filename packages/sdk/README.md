# tuturuuu

Official TypeScript/JavaScript SDK for the Tuturuuu platform.

## Installation

```bash
npm install tuturuuu
# or
yarn add tuturuuu
# or
pnpm add tuturuuu
# or
bun add tuturuuu
```

## Quick Start

```typescript
import { TuturuuuClient } from 'tuturuuu';

// Initialize the client
const client = new TuturuuuClient('ttr_your_api_key');

// List files
const files = await client.storage.list({ path: 'documents' });

// Upload a file
const file = new File(['content'], 'example.txt');
await client.storage.upload(file, { path: 'documents' });

// Create a document
const doc = await client.documents.create({
  name: 'My Document',
  content: { text: 'Hello World' }
});
```

## Features

- ✅ **Bun CLI** - Use `ttr` for browser login, workspace discovery, task workflows, and finance CRUD
- ✅ **Headless Login** - Copy a short-lived CLI token from the browser when no local browser callback is available
- ✅ **Storage Operations** - Upload, download, list, delete files and folders
- ✅ **Direct Uploads** - Generate signed URLs for client-side uploads without proxying
- ✅ **Document Management** - Create, read, update, delete workspace documents
- ✅ **Signed URLs** - Generate temporary shareable links for files
- ✅ **Image Resizing** - Request Supabase-powered image transforms on share/download
- ✅ **Storage Analytics** - Track usage, file counts, and limits
- ✅ **EPM Delivery** - Load normalized external-project payloads and adapter-specific loading data
- ✅ **EPM Management** - Manage collections, entries, workflow queues, imports, duplication, and preview with API keys
- ✅ **Type-Safe** - Full TypeScript support with type inference
- ✅ **Error Handling** - Comprehensive error classes for all scenarios
- ✅ **Validation** - Built-in input validation with Zod schemas

## API Reference

## CLI

The package ships a native Bun-powered CLI. `ttr` is the primary command, with
`tuturuuu` and `tutur3u` as aliases.

```bash
ttr --help
ttr login
ttr upgrade
ttr --version
ttr whoami
ttr box setup
ttr workspaces
ttr workspaces use
ttr boards
ttr boards use
ttr lists use
ttr tasks use
ttr tasks --board <board-id>
ttr tasks --compact
ttr tasks search "deadline review"
ttr tasks search "deadline review" --mode text
ttr tasks search "deadline review" --mode semantic
ttr tasks create "Add Tuturuuu CLI"
ttr tasks create --list <list-id> --name "Write release notes"
ttr task-templates create "Bug report" --key bug-report --title "Investigate bug"
ttr task-templates use bug-report --list <list-id>
ttr tasks create --template bug-report --list <list-id> --name "Investigate checkout bug"
ttr tasks done <task-id>
ttr tasks close <task-id>
ttr tasks update <task-id> --json-payload '{"completed":true}'
ttr finance wallets
ttr finance transactions --page-size 10
ttr finance transactions create --amount 150000 --wallet <wallet-id> --taken-at 2026-05-09
ttr finance budgets status
ttr calendar events list --start 2026-06-11T00:00:00Z --end 2026-06-12T00:00:00Z
ttr calendar events create "Focus block" --start 2026-06-11T09:00:00+07:00 --duration-minutes 90
ttr calendar schedule preview --window-days 14 --timezone Asia/Ho_Chi_Minh
```

Login opens the browser and creates a Tuturuuu-managed CLI app-session JWT pair
through `apps/web`. The terminal and browser confirmation page show the
signed-in account email when the web session exposes it. For headless
environments, use copy-token mode:

```bash
ttr login --copy
```

The CLI stores its session and selected workspace, board, list, task, label, and
project in the OS-specific app config directory. `personal` is the default
workspace after login and when no workspace has been selected. Set
`TUTURUUU_CONFIG` to use a custom config file, or
`ttr config set-base-url <url>` to target a non-production Tuturuuu instance.
Once per hour, the CLI checks the npm registry for a newer `tuturuuu` release
and prints update instructions to stderr when one is available. `ttr upgrade`
installs and activates the latest release side by side when
`~/.tuturuuu/cli/current` exists, leaving any globally installed package
unchanged, and otherwise runs `bun i -g tuturuuu`. Use
`--no-update-check` for a single command or set `TUTURUUU_DISABLE_UPDATE_CHECK=1`
to disable this notification.

Use `ttr box setup` on a self-hosted devbox runner before offloading heavy
workflows. It clones or reuses `https://github.com/tutur3u/platform.git`, runs
`bun install --frozen-lockfile`, starts local Supabase with `bun sb:start`,
reads `supabase status -o json`, and writes redacted local Supabase connection
values into ignored `apps/*/.env.local` files. Pass `--dir <path>` to choose a
checkout and `--yes` to install detected missing prerequisites with the platform
package manager.

Use `ttr box repair --dir .` on an already registered runner to regenerate the
runner wrapper and system service from the existing local token file without
registering a new runner token. Add `--dry-run` to inspect the repair plan
without writing service files or calling `sudo`.

CLI sessions are dedicated Tuturuuu gateway JWTs, separate from normal browser
and Supabase Auth sessions. The CLI stores a short-lived app-session access JWT
plus a longer-lived refresh JWT, refreshes shortly before access-token expiry,
updates the saved config with the rotated refresh token, and retries once after a
`401` response. Refresh JWTs only carry the CLI refresh scope, so they cannot be
used directly as API bearer tokens. If refresh fails because the user no longer
exists or the refresh JWT has expired, run `ttr login` again.

The SDK fetch wrapper must attach CLI bearer tokens, refresh sessions, and retry
`401` responses only for relative Tuturuuu API paths or absolute URLs whose
origin exactly matches the configured CLI base URL. Cross-origin absolute URLs
must be delegated without `Authorization` headers.

Scoped help is available without login, saved config reads, or update checks:

```bash
ttr --help
ttr upgrade --help
ttr box --help
ttr calendar --help
ttr calendar events --help
ttr finance --help
ttr finance transactions --help
ttr tasks --help
ttr tasks search --help
ttr tasks create --help
ttr task-templates --help
ttr task-templates import --help
ttr task-templates export --help
ttr tasks done --help
ttr tasks close --help
ttr tasks update --help
ttr workspaces --help
ttr help tasks create
```

Use `ttr whoami` to inspect login state, account email, selected workspace,
selected board/list/task/label/project ids, base URL, config path, and the
`Tuturuuu CLI` session label. For agents, prefer parseable output:

```bash
ttr whoami --json
ttr workspaces --json --no-update-check
ttr tasks --json --no-update-check
```

Task commands cover workspaces, boards, lists, tasks, labels, projects,
relationships, moves, and bulk task updates. Read-oriented groups list by
default, so `ttr tasks` and `ttr workspaces` are equivalent to their explicit
`list` forms. Unscoped `ttr tasks` starts from the personal workspace and lists
personal tasks plus open tasks assigned to the user in other accessible
workspaces; selecting a board/list or passing `--workspace` scopes the result
back to that context. `ttr tasks` shows open tasks by default by excluding rows with
`completed_at` or `closed_at` and by limiting task-list statuses to
`not_started` and `active`. That default hides tasks in `documents`, `review`,
`done`, and `closed` lists, and tasks from archived boards; use `--all`,
`--include-archived`, `--documents`, `--review`, `--done`, `--closed`,
`--include-documents`, `--include-review`, `--include-done`, or
`--include-closed` to adjust that filter. Results are paginated at 50 tasks by
default; use `--page`/`--page-size` or `--limit`/`--offset` to page through
larger task sets. Human-readable task lists show a footer with the total task
count and current page/max page. Add `--compact` to task lists when an agent
only needs the task title, task list name, and per-task workspace name. Task
lists are ordered by priority and due date, with prettier due dates and
configured task-list colors in table output. Use `--json` on read commands when
another agent or script needs machine-readable output.

Use `ttr tasks search <query>` for ranked task search. Search defaults to
`--mode hybrid`, accepts `--mode text` for PostgreSQL full-text search only and
`--mode semantic` for embedding similarity only, and supports
`--query`/`--q`, `--limit`/`--match-count`, `--threshold`/`--match-threshold`,
`--workspace`/`--ws`, `--compact`, and `--json`. Search output preserves API
relevance order and shows the score when available. Existing list filtering
with `ttr tasks --q <query>` is unchanged and remains the lightweight list text
filter.

`tasks create`, `boards create`, and `lists create` accept a quoted positional name as
a shorthand for `--name`. Task CRUD accepts either the task UUID or the board
identifier shown in the UI, such as `VHP-12`; prefixed identifiers resolve
within the selected workspace even when another list is selected. Marking a task
completed stamps `completed_at` so Tuturuuu moves it to the first
`done` list; pass `--list <done-list-id>` or include `list_id` in
`--json-payload` to choose another done destination. Use `ttr tasks done
[task-id]` as the quick shortcut. Use `ttr tasks close [task-id]` to stamp
`closed_at`; pass `--list <closed-list-id>` to choose a specific closed
destination.

Task templates are single-task starters, separate from board templates. Workspace
templates are managed with `ttr task-templates list/show/create/update/delete/use`
and can be imported from or exported to local markdown files. Local templates
live under `.tuturuuu/task-templates/*.md`, use YAML frontmatter for fields such
as `key`, `name`, `task_name`, `priority`, `label_ids`, `assignee_ids`, and
`project_ids`, and use the markdown body as the task description. Markdown
descriptions from `--description-format markdown` and local template bodies
support GFM pipe tables and are stored as TipTap/Yjs table content for the web
editor. `ttr tasks create --template <key-or-path>` resolves workspace keys or
local markdown paths; explicit flags such as `--name`, `--list`, `--priority`,
`--labels`, and `--projects` override template defaults.

```markdown
---
key: qa-handoff
name: QA handoff
task_name: Verify release handoff
priority: high
---

| Field | Value |
| --- | --- |
| Owner | Platform |
| Environment | Staging |
```

Finance commands cover workspace wallets, transactions, categories, budgets,
and recurring transactions through the same authenticated internal APIs as the
web app. Use `--workspace` or `--ws` to target a specific workspace, and
`--json-payload` to pass explicit create/update fields for scripted workflows.
Finance list output is paginated by default; use `--page`/`--page-size` or
`--limit`/`--offset` to move through larger result sets.

Common finance examples:

```bash
ttr finance wallets
ttr finance wallets --page 2 --page-size 10
ttr finance wallets --include-archived
ttr finance wallets archive <wallet-id> --yes
ttr finance wallets unarchive <wallet-id>
ttr finance wallets create "Cash" --currency VND --balance 0 --type STANDARD
ttr finance wallets update <wallet-id> --name "Operating Cash"
ttr finance transactions --page-size 10
ttr finance transactions --limit 25 --offset 50
ttr finance transactions create --amount 150000 --wallet <wallet-id> --taken-at 2026-05-09
ttr finance transactions update <transaction-id> --category <category-id>
ttr finance transactions export --wallets <wallet-id> --start 2026-05-01 --end 2026-05-31
ttr finance categories create "Travel" --expense --color blue
ttr finance budgets create "Marketing" --amount 1000000 --period monthly --start-date 2026-05-01
ttr finance budgets status
ttr finance recurring create "Rent" --amount 5000000 --wallet <wallet-id> --frequency monthly --start-date 2026-05-01
ttr finance recurring upcoming --days-ahead 30
```

Calendar commands cover event CRUD, schedule status/preview/apply, schedulable
tasks, default source selection, workspace calendars, categories, provider
accounts, provider auth URLs, provider calendar discovery, and calendar
connections. Calendar commands use the selected workspace by default; pass
`--workspace` or `--ws` to target another workspace. Event time input is exact
ISO datetime only. `events create` requires `--start` and exactly one of `--end`
or `--duration-minutes`; `events update --duration-minutes` also requires
`--start`. Human output uses resource-specific tables, and `--json` preserves
the raw structured API response for scripts. Use `calendar calendars reset
--yes`; without `--yes`, the reset command fails with a confirmation error.

Common calendar examples:

```bash
ttr calendar events list --start 2026-06-11T00:00:00Z --end 2026-06-12T00:00:00Z
ttr calendar events get <event-id>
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

Common task examples:

```bash
ttr tasks
ttr tasks --compact
ttr tasks --json --no-update-check
ttr tasks search "deadline review"
ttr tasks search "deadline review" --mode hybrid --limit 20 --threshold 0.25
ttr tasks search --query "deadline review" --mode text --json --no-update-check
ttr tasks create "Add Tuturuuu CLI"
ttr tasks create --list <list-id> --name "Write release notes"
ttr task-templates list
ttr task-templates create "Bug report" --key bug-report --title "Investigate bug" --priority high
ttr task-templates export bug-report --file .tuturuuu/task-templates/bug-report.md
ttr task-templates import .tuturuuu/task-templates/bug-report.md
ttr tiptap parse --text "| Field | Value |\n| --- | --- |\n| Owner | Platform |" --format markdown --output json
ttr tasks create --template bug-report --list <list-id> --name "Investigate checkout bug"
ttr tasks create "QA handoff" --description-file table.md --description-format markdown
ttr tasks done VHP-12
ttr tasks done <task-id> --list <done-list-id>
ttr tasks close VHP-12
ttr tasks close <task-id> --list <closed-list-id>
ttr tasks move
ttr tasks move VHP-12 --list <done-list-id>
ttr tasks update VHP-12 --json-payload '{"completed":true}'
ttr tasks update <task-id> --list <done-list-id> --json-payload '{"completed":true}'
```

For terminal workflows, omit an id from `use`, `get`, `update`, `delete`, or
`move` commands to pick a workspace, board, list, task, label, or project with
the keyboard. The interactive picker shows one-based indexes, colored badges
such as `[FREE] Tuturuuu` and `[PRO] Personal`, task-list color swatches, the
selected row, and muted metadata. Use up/down or `j`/`k` to move, space/enter to
select, and escape/`q` to cancel. Interactive selection is disabled for `--json`
output. Picker labels, descriptions, badges, and color names derived from
platform data must visibly escape terminal control characters before rendering.
Use `ttr -v` or `ttr --version` to print the installed CLI version.

### Client Initialization

```typescript
import { TuturuuuClient } from 'tuturuuu';

// Simple initialization
const client = new TuturuuuClient('ttr_your_api_key');

// With custom configuration
const client = new TuturuuuClient({
  apiKey: 'ttr_your_api_key',
  baseUrl: 'https://tuturuuu.com/api/v1', // optional
  timeout: 30000 // optional, default 30s
});
```

### Storage Operations

#### List Files

```typescript
const files = await client.storage.list({
  path: 'documents',
  search: 'report',
  limit: 50,
  offset: 0,
  sortBy: 'created_at',
  sortOrder: 'desc'
});
```

#### Upload File

```typescript
const file = new File(['content'], 'document.pdf');
const result = await client.storage.upload(file, {
  path: 'documents',
  upsert: true // overwrite if exists
});
```

#### Download File

```typescript
const blob = await client.storage.download('documents/report.pdf');
```

Resize an image during download:

```typescript
const blob = await client.storage.download('images/photo.png', {
  transform: {
    width: 320,
    height: 180,
    resize: 'cover',
    quality: 80
  }
});
```

#### Delete Files

```typescript
await client.storage.delete([
  'documents/old-report.pdf',
  'images/screenshot.png'
]);
```

#### Create Folder

```typescript
await client.storage.createFolder('documents', 'reports');
```

#### Create Signed Upload URL

Generate a signed URL for direct file uploads without proxying through your server. Perfect for client-side uploads with progress tracking.

```typescript
// Server-side: Generate signed URL
const { data } = await client.storage.createSignedUploadUrl({
  filename: 'document.pdf',
  path: 'documents',
  upsert: true // overwrite if exists
});

// Send the signed URL to the client
// Client-side: Upload directly to storage
const file = new File(['content'], 'document.pdf');
await fetch(data.signedUrl, {
  method: 'PUT',
  body: file,
  headers: {
    'Content-Type': file.type,
    'x-upsert': 'true'
  }
});
```

#### Share File

```typescript
const { data } = await client.storage.share('documents/report.pdf', {
  expiresIn: 3600 // 1 hour in seconds
});
console.log(data.signedUrl);
```

Resize an image before sharing it:

```typescript
const { data } = await client.storage.share('images/photo.png', {
  expiresIn: 3600,
  transform: {
    width: 320,
    height: 180,
    resize: 'contain',
    quality: 85
  }
});
```

#### Get Analytics

```typescript
const analytics = await client.storage.getAnalytics();
console.log(`Used: ${analytics.data.totalSize} bytes`);
console.log(`Files: ${analytics.data.fileCount}`);
console.log(`Usage: ${analytics.data.usagePercentage}%`);
```

### EPM Delivery

```typescript
const delivery = await client.externalProjects.getDelivery('workspace-id');

if (delivery.loadingData?.adapter === 'yoola') {
  console.log(delivery.loadingData.featuredArtwork?.title);
  console.log(delivery.loadingData.singletonSections.about?.bodyMarkdown);
}

const loadingData =
  await client.externalProjects.getYoolaLoadingData('workspace-id');
console.log(loadingData.artworkCategories);
```

For the Yoola adapter, `artworkCategories` reflects the explicit gallery taxonomy configured on the `singleton-sections/gallery` entry (`profile_data.categoryOptions`), filtered down to categories that currently have artworks.

External apps can also seed assets from their local `public/` folder without holding production Supabase keys:

```typescript
import {
  linkExternalProjectPublicFolderAssets
} from 'tuturuuu';
import { uploadExternalProjectPublicFolderAssets } from 'tuturuuu/external-projects/public-assets';

const linkedManifest = linkExternalProjectPublicFolderAssets(manifest);
const sync = await uploadExternalProjectPublicFolderAssets(
  client.externalProjects,
  workspaceId,
  manifest,
  { publicDir: './public' }
);

console.log(sync.uploaded.length);
console.log(linkedManifest.content.entries[0]?.assets?.[0]?.storagePath);
```

Set `metadata.publicPath`, `metadata.localAssetPath`, `metadata.sourcePublicPath`, or a relative `sourceUrl` on manifest assets. The helper uploads those files through the external-project asset app-server upload route, so Tuturuuu measures the actual bytes before writing storage objects, and rewrites assets to deterministic Drive paths under `external-projects/{adapter}/{collectionSlug}/{entrySlug}/{filename}`.

Yoola-style consumers can also use the helper accessors exported from the SDK:

```typescript
import {
  getYoolaSectionMarkdown,
  getYoolaSingletonSection,
} from 'tuturuuu';

const aboutSection = getYoolaSingletonSection(delivery.loadingData, 'about');
const aboutMarkdown = getYoolaSectionMarkdown(aboutSection);
console.log(aboutSection?.profileData.socialLinks);
console.log(aboutMarkdown);
```

### EPM Management

```typescript
import {
  buildEpmNavigationItems,
  getEpmCollectionNavigationTitle,
} from 'tuturuuu';

const workspaceId = 'workspace-id';
const summary = await client.epm.getSummary(workspaceId);
console.log(summary.counts.published);

const studio = await client.epm.getStudio(workspaceId);
const navItems = buildEpmNavigationItems(studio.collections);
console.log(navItems.map((item) => item.title));
if (studio.collections[0]) {
  console.log(getEpmCollectionNavigationTitle(studio.collections[0]));
}

const entries = await client.epm.listEntries(workspaceId, {
  collectionId: 'collection-id'
});

const draft = await client.epm.createEntry(workspaceId, {
  collection_id: 'collection-id',
  metadata: {},
  profile_data: {},
  slug: 'launch-asset',
  status: 'draft',
  title: 'Launch Asset'
});

await client.epm.bulkUpdateEntries(workspaceId, {
  action: 'schedule',
  entryIds: [draft.id],
  scheduledFor: '2026-04-20T09:00:00.000Z'
});

await client.epm.updateCollection(workspaceId, 'collection-id', {
  config: {
    navigation: {
      href: '/gallery',
      title: 'Archive'
    }
  }
});

await client.epm.updateAsset(workspaceId, 'asset-id', {
  metadata: {
    caption: 'Low-angle scene study built around pressure and steel.'
  }
});

await client.epm.deleteAsset(workspaceId, 'asset-id');
await client.epm.deleteEntry(workspaceId, draft.id);
```

For Yoola-style integrations, set `collection.config.navigation.title` from EPM to drive external navigation labels while keeping the collection title available for operator-facing admin surfaces. `buildEpmNavigationItems(...)` returns enabled collections with the resolved navigation title plus any configured `href`/visibility hints.

CLI operators can read and sync the same workspace surface with the spaced command group:

```bash
ttr external projects summary --workspace <workspace-id> --json
ttr external projects delivery --workspace <workspace-id> --preview --out tmp/delivery.json
ttr external projects snapshot --workspace <workspace-id> --out tmp/snapshot.json
ttr external projects collections --workspace <workspace-id> --json
ttr external projects entries --workspace <workspace-id> --collection <collection-id> --json
ttr external projects setup --workspace <workspace-id> --manifest external-project.json
ttr external projects diff --workspace <workspace-id> --manifest external-project.json --json
ttr external projects apply --workspace <workspace-id> --manifest external-project.json --confirm APPLY_EXTERNAL_PROJECT_SYNC
```

### External site registration and permissions

Use a signed-in user with root Infrastructure permissions for registrations and
root external-project administration permissions for templates/bindings. These
commands do not grant permissions to the caller or bypass workspace access.

```bash
ttr external apps list --json
ttr external apps get rennu --json
ttr external apps save --file app.json --dry-run
ttr external apps save --file app.json --confirm CONFIGURE_EXTERNAL_APP
ttr external apps scopes rennu --scopes external-projects:read,external-projects:manage,external-projects:publish --dry-run
ttr external apps scopes rennu --scopes external-projects:read,external-projects:manage,external-projects:publish --confirm APPROVE_EXTERNAL_APP_SCOPES
ttr external templates list --json
ttr external templates create --file template.json --confirm CREATE_SITE_TEMPLATE
ttr external binding get --workspace <workspace-id>
ttr external binding set --workspace <workspace-id> --template rennu --confirm LINK_SITE_TEMPLATE
ttr external binding set --workspace <workspace-id> --clear --confirm LINK_SITE_TEMPLATE
```

`app.json` contains only `id`, `displayName`, `enabled`, `origins`,
`allowedScopes`, and `allowedWorkspaceIds`. Both lists must be explicit;
workspace IDs must be UUIDs. Save replaces this configuration without rotating
the existing secret. Scope approval replaces the entire scope list; use
`--clear-scopes --confirm APPROVE_EXTERNAL_APP_SCOPES` to revoke all scopes.
Use `{"id":"rennu","display_name":"Ren Everheart","adapter":"custom"}`
for a custom template. Its ID must match the registered app ID. After binding,
run the existing `projects setup`, `diff`, and confirmed `apply` commands above.

Issue the initial secret, or explicitly rotate an existing one, separately:

```bash
ttr external apps rotate-secret rennu --secret-out /private/secure/ren-app-secret --confirm ROTATE_EXTERNAL_APP_SECRET
```

The parent directory must exist. The destination must be new and is created
with owner-only permissions (`0600`); secrets are never printed. Rotation
invalidates the old secret immediately. Install the new value in the app's
server-only environment, then remove the local secret file securely. A failed
request can leave an empty output file; inspect it before choosing a new path.
Never commit secret files or put secrets in app JSON. The SDK exposes the same
operations through `TuturuuuUserClient.external.admin`.

### Document Operations

#### List Documents

```typescript
const docs = await client.documents.list({
  search: 'meeting',
  limit: 20,
  offset: 0,
  isPublic: false
});
```

#### Create Document

```typescript
const doc = await client.documents.create({
  name: 'Meeting Notes',
  content: { text: 'Discussion points...' },
  isPublic: false
});
```

#### Get Document

```typescript
const doc = await client.documents.get('document-id-123');
```

#### Update Document

```typescript
const doc = await client.documents.update('document-id-123', {
  name: 'Updated Meeting Notes',
  content: { text: 'New content...' }
});
```

#### Delete Document

```typescript
await client.documents.delete('document-id-123');
```

#### Search Documents

```typescript
const results = await client.documents.search('meeting notes');
```

### EPM Delivery

Load a published external-project payload:

```typescript
import { ExternalProjectsClient } from 'tuturuuu';

const externalProjects = new ExternalProjectsClient({
  baseUrl: 'https://tuturuuu.com/api/v1'
});

const payload = await externalProjects.getDelivery('workspace-id');

if (payload.loadingData?.adapter === 'yoola') {
  console.log(payload.loadingData.featuredArtwork?.title);
  console.log(payload.loadingData.loreCapsules.length);
}
```

Load preview delivery with a workspace API key:

```typescript
import { TuturuuuClient } from 'tuturuuu';

const client = new TuturuuuClient('ttr_your_api_key');
const previewPayload = await client.externalProjects.getDelivery('workspace-id', {
  preview: true
});
```

Manage the workspace-facing EPM surface with the authenticated client:

```typescript
import { TuturuuuClient } from 'tuturuuu';

const client = new TuturuuuClient('ttr_your_api_key');

const studio = await client.epm.getStudio('workspace-id');
console.log(studio.collections.length);

const duplicate = await client.epm.duplicateEntry('workspace-id', 'entry-id');
await client.epm.publishEntry('workspace-id', duplicate.id, 'publish');
```

For operator workflows, prefer the authenticated `ttr external projects` CLI:

```bash
ttr external projects summary --workspace <workspace-id> --json
ttr external projects delivery --workspace <workspace-id> --preview --out tmp/delivery.json
ttr external projects snapshot --workspace <workspace-id> --out tmp/snapshot.json
ttr external projects setup --workspace <workspace-id> --manifest external-project.json
ttr external projects diff --workspace <workspace-id> --manifest external-project.json --json
ttr external projects apply --workspace <workspace-id> --manifest external-project.json --confirm APPLY_EXTERNAL_PROJECT_SYNC
```

## Error Handling

The SDK provides specific error classes for different scenarios:

```typescript
import {
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
  ConflictError,
  RateLimitError,
  NetworkError,
  ValidationError
} from 'tuturuuu';

try {
  await client.storage.upload(file);
} catch (error) {
  if (error instanceof AuthenticationError) {
    // Invalid API key
  } else if (error instanceof AuthorizationError) {
    // Insufficient permissions
  } else if (error instanceof NotFoundError) {
    // Resource not found
  } else if (error instanceof ConflictError) {
    // Resource already exists
  } else if (error instanceof RateLimitError) {
    // Rate limit exceeded
  } else if (error instanceof NetworkError) {
    // Network or timeout error
  } else if (error instanceof ValidationError) {
    // Invalid input
  }
}
```

## TypeScript Support

The SDK is written in TypeScript and provides full type definitions:

```typescript
import type {
  StorageObject,
  Document,
  ListStorageOptions,
  UploadOptions,
  CreateSignedUploadUrlOptions,
  SignedUploadUrlResponse,
  ShareOptions,
  CreateDocumentData
} from 'tuturuuu';
```

## Examples

See the [examples](./examples) directory for complete usage examples:

- [basic-usage.ts](./examples/basic-usage.ts) - Basic operations
- [error-handling.ts](./examples/error-handling.ts) - Error handling patterns

## Security Best Practices

### ⚠️ Never Expose API Keys Client-Side

API keys should **NEVER** be exposed to the browser. Always use server-side code:

#### ❌ **WRONG** - Client-Side Usage (Insecure)
```typescript
// BAD: API key exposed in browser
const client = new TuturuuuClient(process.env.NEXT_PUBLIC_API_KEY); // NEVER do this!
```

#### ✅ **CORRECT** - Server-Side Usage (Secure)

**Option 1: Next.js API Routes** (Recommended for web apps)
```typescript
// app/api/storage/list/route.ts (SERVER-SIDE)
import { TuturuuuClient } from 'tuturuuu';
import { NextResponse } from 'next/server';

const client = new TuturuuuClient(process.env.TUTURUUU_API_KEY);

export async function GET(request: Request) {
  const files = await client.storage.list({ limit: 50 });
  return NextResponse.json(files);
}
```

Then call from your client:
```typescript
// Client component (SAFE)
const response = await fetch('/api/storage/list');
const files = await response.json();
```

**Option 2: Node.js Backend**
```typescript
// server.js
import { TuturuuuClient } from 'tuturuuu';
import express from 'express';

const client = new TuturuuuClient(process.env.TUTURUUU_API_KEY);
const app = express();

app.get('/api/files', async (req, res) => {
  const files = await client.storage.list();
  res.json(files);
});
```

**Option 3: Serverless Functions**
```typescript
// netlify/functions/storage.ts
import { TuturuuuClient } from 'tuturuuu';

export const handler = async () => {
  const client = new TuturuuuClient(process.env.TUTURUUU_API_KEY);
  const files = await client.storage.list();

  return {
    statusCode: 200,
    body: JSON.stringify(files),
  };
};
```

### Security Checklist

- ✅ Use server-side API routes or backend servers
- ✅ Store API keys in environment variables (`.env.local`, never `.env`)
- ✅ Add `.env.local` to `.gitignore`
- ✅ Use `process.env.VARIABLE` (not `process.env.NEXT_PUBLIC_VARIABLE`)
- ✅ Rotate API keys periodically
- ❌ Never commit API keys to version control
- ❌ Never use `NEXT_PUBLIC_` prefix for API keys
- ❌ Never hardcode API keys in source code
- ❌ Never expose API keys in client-side JavaScript

## API Key Management

To use this SDK, you need a Tuturuuu API key:

1. Log in to your Tuturuuu workspace
2. Navigate to Settings → API Keys
3. Click "Create API Key"
4. Set a descriptive name
5. Assign a Workspace Role (determines permissions)
6. Optionally set an expiration date
7. Copy the generated key (starts with `ttr_`)

**Important:** Keep your API key secure and never commit it to version control.

### Permissions

API keys inherit permissions from their assigned **Workspace Role**:

- **Storage Operations** (list, upload, download, delete, folders, share, analytics) require `manage_drive` permission
- **Document Operations** (list, create, get, update, delete, search) require `manage_documents` permission

To modify what an API key can do, update its assigned role's permissions in Settings → Roles.

## Example Project

See the complete example in [`apps/external`](../../apps/external) which demonstrates:
- ✅ Secure server-side API routes
- ✅ File upload functionality
- ✅ Storage analytics dashboard
- ✅ Proper environment variable handling
- ✅ Error handling and loading states

## License

MIT

## Support

- Documentation: <https://docs.tuturuuu.com>
- Issues: <https://github.com/tutur3u/platform/issues>
- Discord: <https://discord.gg/tuturuuu>

### Keep local validation within the machine's capacity

`ttr resources` is an opt-in, local-only tool for macOS and Linux. It requires no
login and adds no background service. Setup registers project roots and their Git
worktrees, installs command shims, and backs up the shell files it updates:

```sh
ttr resources setup --root ~/code/project-a --root ~/code/project-b --shell zsh
ttr resources status
ttr resources run -- bun run test
ttr resources monitor --seconds 60 > resource-samples.jsonl
```

One finite validation command runs at a time across registered projects and
worktrees. Nested commands share the current slot. Turbo runs one task at a time;
Vitest and Cargo receive worker limits based on RAM and CPU capacity (two workers
on a 24 GiB, 10-core machine). Admission waits when macOS reports elevated memory
pressure or Linux has less than its memory reserve available. Started jobs are
never killed to recover memory. Exit codes and cancellation propagate to the
owned command group, and live jobs do not expire because of a time limit.

Use `--dry-run` to inspect setup and `--workers 2` to set a worker count. Zsh and
Bash hooks affect new shells. `--shell none` installs shims without editing shell
files; prefix `PATH` with the reported `bin` directory or use `resources run`.
Existing processes, absolute binary paths and commands that replace `PATH` can
bypass automatic admission. Shims cover recognized Bun/Node/Turbo/Vitest/
Playwright/Next/ESLint/TypeScript/Supabase/Cargo validation invocations; arbitrary
scripts should be wrapped explicitly. Persistent dev servers are not queued
unless explicitly wrapped. This is cooperative scheduling, not an OS memory cap.
Within a command, custom scripts can still spawn concurrent subprocesses.

```sh
ttr resources disable    # Stop automatic admission for future commands
ttr resources enable
ttr resources uninstall  # Remove only owned hooks/shims; retain config/backups
TTR_RESOURCES_BYPASS=1 bun run test # Deliberately bypass one command
```

Uninstall requires the queue to be idle. It preserves unrelated shell content.
Do not set `TTR_RESOURCES_HOME` differently between projects: that intentionally
creates separate queues. Diagnostics omit command arguments and environment
values; resident-memory totals differ from Activity Monitor's memory footprint.

For full builds, database setup and browser suites, prefer an independently
hosted runner with `ttr box run --runner <remote-id> -- <command>`. Verify the
runner's machine, checkout and credentials before queueing work. A CI runner or
Docker container on the same laptop still competes for its RAM. No jobs,
credentials, Docker settings or runner registrations are changed by resource
setup. On a 24 GiB Mac, consider an 8 GiB Docker VM budget after measuring the
required stack, and apply it only when restarting Docker will not interrupt work.
