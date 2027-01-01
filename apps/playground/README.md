# Playground

An internal surface for AI experiments, open to verified Tuturuuu staff. It
builds as a TanStack Start Worker through `@tuturuuu/start-bridge`: pages and
route handlers live in `src/app`, and `start-bridge.config.ts` holds its hosts
and response policy.

- `bun dev:app` starts the Vite+ development server on port 3003. It serves
  `cloudflare/worker.ts` on local addresses without the staff check; deployed
  Workers enter through `cloudflare/public-worker.ts`, which requires it.
- `bun run test` runs the contract tests.

The [isolation contract](../docs/build/devops/playground-isolation-contract.mdx)
lists the behaviour this app must keep.
