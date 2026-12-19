Storefront is a TanStack Start + Vite+ + Void app on a native Cloudflare
Worker. Next.js is not installed here: `next/*` APIs come from the
`@tuturuuu/start-bridge/next/*` shims, and `next-intl` imports resolve to the
bridge's intl aliases. Build with `bun run build` (`vp build`).

Run ordinary local development with `bun run dev` (`vp dev` via `dev:app` /
`dev:cloudflare`): local Vite dev mode allows local development without
production Cloudflare secrets, while every built Worker artifact (staging and
production) enforces `profile: 'production'` startup refusal. Inventory's E2E
suite serves a sealed staging Worker copy on `http://localhost:7822` via
`node cloudflare/e2e-serve.mjs` with pinned local Supabase demo keys and
configured-origin loopback-only egress.

The Worker answers `store.tuturuuu.com` in root mode and
`tuturuuu.com/storefront` in mounted mode through the gateway's
`MOUNT_STOREFRONT` binding, so links, assets and API calls must stay
base-relative.
