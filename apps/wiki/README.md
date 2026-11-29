# Tuturuuu Wiki

Wiki is a TanStack Start satellite built with Void and Vite+. The production
artifact supports `wiki.tuturuuu.com` and `tuturuuu.com/wiki`. Workspace routes
are app-relative under `/[locale]/[wsId]`, with a space and nested page path after
the workspace. Page views append `/_edit` or `/_history`. Create a page at the
space's `/_new` route.

The app resolves its Wiki session before asking the Web Wiki API for a
workspace, space or page. Web checks membership, the `ENABLE_WIKI` flag and
space permissions. The public share entry and reader, the token exchange and
EduFest prep use Web. The mounted Wiki uses the apex account session, while
the subdomain uses the centralized verify-token flow.

## Validation

```bash
bun run --cwd apps/wiki routes:check
ttr resources run -- bun run --cwd apps/wiki type-check
ttr resources run -- bun run --cwd apps/wiki test
```

`wiki-cloudflare.yaml` checks and seals both Worker profiles. Staging uses
`VITE_WIKI_NATIVE_PROFILE=staging` and serves `wiki.tutur3u.com`. The production
profile admits the subdomain and the apex mount. The deployment config uses the
`ASSETS` binding. Use the auth env names from the
[Tuturuuu Wiki satellite runbook](../docs/build/devops/office-satellites.mdx#tuturuuu-wiki).
