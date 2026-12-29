# Tuturuuu (React Native)

The Tuturuuu phone app for iPhone and Android, built with Expo and React
Native. It is being built to replace the Flutter app in `apps/mobile` as an
update of the same store entry.

`APP_VARIANT` chooses the identity in `distribution/identity.json`.
`development`, the default, is `com.tuturuuu.app.mobile.dev` and installs next
to the public app. `production` is `com.tuturuuu.app.mobile` and replaces it, so
it is built only for the stores' internal tracks.

A production build takes `MOBILE_BUILD_NAME` and `MOBILE_BUILD_NUMBER` from the
release ledger, and these public values, which must equal the reviewed ones in
`distribution/identity.json`: `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `API_BASE_URL`, `TURNSTILE_SITE_KEY` and
`TURNSTILE_BASE_URL`. `TASKS_BASE_URL` is optional.

## Checks and internal builds

Run `bun setup:mobile` and `bun check:mobile` from the repository root.
CI uses the same frozen workspace dependencies, checks both platform IDs and
requires all eight Jest shards. `development` builds start from
`index.preview.tsx` and open sample data. `production` builds start from the
package's own entry and connect to the servers. Use the
[internal delivery runbook](../docs/build/devops/mobile-store-deployment.mdx)
for both identities: store registrations, protected environments, signing and
store readback.

## Run locally on a development host

The app needs a development build; Expo Go does not include its native modules.
`ios/` and `android/` are generated from `app.config.ts` and are not committed.

```sh
bun run ios       # or: bun run android
bun run start     # later runs, when only TypeScript changed
```

Rerun `bun run prebuild` after changing `app.config.ts`, a plugin or a native
dependency.

## Data of the Flutter app

`src/flutter-upgrade` reads what the Flutter app stored on the phone. It never
writes or deletes there: a file that cannot be read completely is reported as
damaged and stays where it is.

`test/fixtures/hive.ts` contains a synthetic Hive fixture for read-only migration tests.
