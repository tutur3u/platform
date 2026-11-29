# Tuturuuu Docs

Docs is a TanStack Start satellite built with Void and Vite+. The production
artifact serves `docs-app.tuturuuu.com` and `tuturuuu.com/docs`. Workspace routes
are app-relative: the list at `/[locale]/[wsId]` and the editor at
`/[locale]/[wsId]/[documentId]`. The `docs-app` name keeps `apps/docs` and
`docs.tuturuuu.com` for developer documentation.

The app resolves its `docs-app` session before asking the Web documents API for
a workspace or document. Web checks membership, `manage_documents`, the
hierarchy flag and the live co-editing offer; a denied or missing read renders
not-found. Markdown import/export, print, sharing, citations and the realtime
client run in the browser against Web's `/api/v1/**`. The Markdown codec and
hierarchy rules come from `@tuturuuu/docs-core`. The public document reader,
share links and the realtime checkpoint stay in Web. The mounted app uses the
apex account session, while the subdomain uses the centralized verify-token
flow. Workspace storage admits only Drive and Finance app sessions, so image
upload on the subdomain needs the apex mount.

The proxy runs for every mounted path except emitted assets and fixed static
files, so dotted workspace handles still pass session checks.

## Validation

```bash
bun run --cwd apps/docs-app routes:check
ttr resources run -- bun run --cwd apps/docs-app type-check
ttr resources run -- bun run --cwd apps/docs-app test
```

`docs-app-cloudflare.yaml` checks and seals both Worker profiles. Staging uses
`VITE_DOCS_APP_NATIVE_PROFILE=staging` and serves `docs-app.tutur3u.com`. The
production profile admits the subdomain and the apex mount. The deployment
config uses the `ASSETS` binding. Use the auth env names from the
[Office satellite runbook](../docs/build/devops/office-satellites.mdx).
