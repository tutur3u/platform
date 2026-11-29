# Tuturuuu Sheets

Sheets is a TanStack Start satellite built with Void and Vite+. The production
artifact serves `sheets.tuturuuu.com` and `tuturuuu.com/sheets`. Workspace routes
are app-relative: `/[locale]/[wsId]` lists workbooks, `/new` creates one and
`/[itemId]` edits it with a file menu for CSV and XLSX import and export.

Each page resolves the Sheets app session, then asks the Web Office API for
admission with `GET /api/v1/workspaces/[wsId]/office/context?kind=sheet`. Web
checks membership and the `ENABLE_SHEETS` flag. Every refusal renders 404. The
workbook editor and labels come from `@tuturuuu/ui/office`. Saves and Mira
suggestions call the Office API through `@tuturuuu/internal-api/office`.

## Validation

```bash
bun run --cwd apps/sheets routes:check
ttr resources run -- bun run --cwd apps/sheets type-check
ttr resources run -- bun run --cwd apps/sheets test
```

`sheets-cloudflare.yaml` checks and seals both Worker profiles. Staging uses
`VITE_SHEETS_NATIVE_PROFILE=staging` and serves `sheets.tutur3u.com`. The
production profile admits the subdomain and the apex mount. Use the auth env
names from the [Office satellite runbook](../docs/build/devops/office-satellites.mdx).
