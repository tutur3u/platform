# Code Review Guide

Deterministic CI owns formatting, linting, types, and unit tests. Reviews catch logic, security, migration, and runtime defects without spinning on style.

## High-Severity Failure Bar (Block)

- **Auth, sessions, and tenant isolation:** missing workspace membership or role checks, client-supplied workspace/user identity trusted without server verification, or cross-tenant data leakage.
- **Database migrations and RLS:** missing RLS or policies, overly broad `PUBLIC` or role grants, unguarded `SECURITY DEFINER` routines, destructive or lock-heavy DDL without safety guards, or out-of-order migration timestamps.
- **Secrets and credentials:** leaked keys or tokens, unredacted logs, unsafe `env` inheritance in CI workflows, or weakening `.claude/settings.json`, `.github/CODEOWNERS`, or security CI guards.
- **Cloudflare Workers and runtime contracts:** Node-only APIs in Worker paths, mismatched bindings or env vars, stale `start-bridge` codegen, or SSR/hydration errors.
- **Billing, credits, and irreversible state:** double-charging, race conditions without idempotency or locks, or silent data loss.

## Review Rules

- **Evidence required:** cite `file:line` for every behavioral or defect claim. Do not infer behavior without reading the symbol or call path.
- **Flag patterns, not one-offs:** when a defect repeats across sibling routes, migrations, or components, list every instance so all are fixed in one pass.
- **Check prior regression hotspots:** SQL grant/ACL/definer guards (`bun run test:scripts`), cold internal-package `dist/` types (`@tuturuuu/internal-api`, `@tuturuuu/types`, `@tuturuuu/supabase`), `start-bridge` generated registries, and `oxc` / `shadcn` ratchets.
- **Skip noise:** do not comment on lockfiles (`bun.lock`), generated files, formatting, import sorting, or anything already enforced by `oxfmt`, `oxlint`, `tsgo`, or CI.
- **Bounded loops and nit cap:** cap non-blocking nits at **5** per review. Bound review-and-fix loops to **1–2 rounds**; do not block shipping on nits alone.
