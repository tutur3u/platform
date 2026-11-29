# Tuturuuu Slides

Slides is a TanStack Start satellite built with Void and Vite+. The production
artifact serves `slides.tuturuuu.com` and `tuturuuu.com/slides`. Workspace routes
are app-relative: `/[locale]/[wsId]` lists decks, `/new` creates one,
`/[itemId]` edits it and `/[itemId]/present` presents it from `?slide=N`.

Each page resolves the Slides app session, then asks the Web Office API for
admission with `GET /api/v1/workspaces/[wsId]/office/context?kind=slides`. Web
checks membership and the `ENABLE_SLIDES` flag. Every refusal renders 404. The
editor, presenter and labels come from `@tuturuuu/ui/office`. Saves and Mira
suggestions call the Office API through `@tuturuuu/internal-api/office`.

## Validation

```bash
bun run --cwd apps/slides routes:check
ttr resources run -- bun run --cwd apps/slides type-check
ttr resources run -- bun run --cwd apps/slides test
```

`slides-cloudflare.yaml` checks and seals both Worker profiles. Staging uses
`VITE_SLIDES_NATIVE_PROFILE=staging` and serves `slides.tutur3u.com`. The
production profile admits the subdomain and the apex mount. Use the auth env
names from the [Office satellite runbook](../docs/build/devops/office-satellites.mdx).
