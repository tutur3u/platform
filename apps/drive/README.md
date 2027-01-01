# Drive

Workspace file storage, served at `tuturuuu.com/drive`. It runs on TanStack
Start, Vite+ and Void behind `@tuturuuu/start-bridge`.

- Pages and route handlers live in `src/app`.
- `start-bridge.config.ts` holds hosts, response policy and mount options.
- `cloudflare/` holds the Worker entry and its production profile.

```bash
bun dev:app           # Vite+ dev server on port 7817
bun run routes:check  # bridge route registries are current
bun run test
```

The [Drive runbook](../docs/build/devops/drive-start-void.mdx) covers Worker
profiles, releases and rollback. Builds run in CI, not on a shared development
machine.
