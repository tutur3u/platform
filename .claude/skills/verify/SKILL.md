---
name: verify
description: Headless end-to-end verification of changed flows against production builds on validation hosts (never M4, never dev servers).
---

# Headless Verification (`tutur3u/platform`)

Run this workflow on a build-allowed validation host (`skr-linux`, Studio, or a staged Cloudflare Worker preview). Never run repo builds, test suites, or servers on the M4 workstation, and never use `bun dev*`, `next dev`, or `vite dev` for verification unless explicitly requested by the owner.

## 1. Confirm Exact Head & Build Prerequisites

```bash
git rev-parse HEAD
bun install --frozen-lockfile
```

If `packages/internal-api`, `packages/types`, or `packages/supabase` changed (or declarations are absent), rebuild them at the exact head before type-checking:

```bash
bunx turbo run build --force -F @tuturuuu/internal-api -F @tuturuuu/types -F @tuturuuu/supabase
```

## 2. Run Deterministic Repo Gates

```bash
bun check:changed
bunx oxfmt@0.74.0 --check .
bunx oxlint@1.93.0 --deny-warnings --threads 2 .
```

When touching `scripts/`, `.github/`, `.claude/`, `CODEOWNERS`, or `apps/database/supabase/migrations/`, also run the full root script suite:

```bash
bun run test:scripts
```

When adding, moving, or removing app pages in a `start-bridge` app:

```bash
bun packages/start-bridge/src/codegen/cli.ts check apps/<app>
```

## 3. Exercise the Changed Flow Against a Production Build

Prefer the exact CI-built artifact or a staged 0% Cloudflare Worker version reached by preview URL or version-override header. When testing locally on a validation host:

1. Build the target app (`bun --filter @tuturuuu/<app> build`) and start its production server (`next start` or `wrangler dev` serving prebuilt output) while recording the exact server PID (`SERVER_PID=$!`).
2. Seed or authenticate with isolated QA fixtures (`ttr qa ...` or scoped test fixtures — never ask the owner for personal credentials and never bypass production Turnstile).
3. Exercise the changed happy path headlessly (`curl`, Playwright, or `agent-browser`) and capture observed HTTP status, response/DOM assertions, or screenshot paths.
4. Exercise at least **one negative / expected-fail check** (unauthorized or unauthenticated request, wrong workspace, invalid input, or guard rejection) and verify it fails closed.
5. Stop the server immediately by exact PID (`kill "$SERVER_PID"`) — never use `pkill -f` or `killall`.

## 4. Evidence Required Before Done

Report exact commit SHA, host, commands run, pass/fail counts, happy-path observation, negative-control observation, and screenshot or log paths.
