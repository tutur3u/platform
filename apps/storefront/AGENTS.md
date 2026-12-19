Storefront is a TanStack Start + Vite+ + Void app on a native Cloudflare
Worker. Next.js is not installed here: `next/*` APIs come from the
`@tuturuuu/start-bridge/next/*` shims, and `next-intl` imports resolve to the
bridge's intl aliases. Build with `bun run build` (`vp build`) and serve
locally with `bun run dev:cloudflare`.

The Worker answers `store.tuturuuu.com` in root mode and
`tuturuuu.com/storefront` in mounted mode through the gateway's
`MOUNT_STOREFRONT` binding, so links, assets and API calls must stay
base-relative.
