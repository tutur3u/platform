# Tuturuuu (React Native)

The Tuturuuu phone app for iPhone and Android, built with Expo and React
Native. It is being built to replace the Flutter app in `apps/mobile` as an
update of the same store entry.

Until then it has only the test identity `com.tuturuuu.app.mobile.dev`, so it
installs next to the public app and cannot replace it. `app.config.ts` refuses
every other variant.

## Checks and internal builds

Run `bun setup:mobile` and `bun check:mobile` from the repository root.
CI uses the same frozen workspace dependencies, checks both platform IDs and
requires all eight Jest shards. The preview opens sample data. Use the
[internal delivery runbook](../docs/build/devops/mobile-store-deployment.mdx)
for the dedicated Play internal and TestFlight registrations, protected
environment, signing and store readback.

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
