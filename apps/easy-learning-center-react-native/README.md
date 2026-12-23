# EASY Learning Center (React Native)

Parent app for EASY Learning Center, built on Tuturuuu with Expo and React
Native. Parents sign in with their Tuturuuu account (password or email code,
the same native endpoints as `apps/mobile`; codes are offered only while the
platform's OTP settings allow them) and see each linked child's results,
grades, feedback and invoices in English or Vietnamese.

It replaces the Flutter app in `apps/easy-learning-center`, which gets no new
features. Both use the same application IDs, so a device holds one or the other;
uninstall the Flutter build first, because the two are signed separately.

## Run locally

The app needs a development build; Expo Go does not include its native modules.
`ios/` and `android/` are generated from `app.config.ts` and are not committed.

```sh
bun run ios       # or: bun run android
bun run start     # later runs, when only TypeScript changed
```

An Android emulator reaches services on the computer after:

```sh
adb reverse tcp:7803 tcp:7803
adb reverse tcp:8001 tcp:8001
```

Rerun `bun run prebuild` after changing `app.config.ts`, a plugin or a native
dependency.

## Configuration

Set these environment variables when starting or building. They are public
client values. Release builds refuse sign-in until all are set, with HTTPS URLs:

- `NEXT_PUBLIC_SUPABASE_URL` (development default `http://127.0.0.1:8001`)
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `API_BASE_URL` (defaults to `http://127.0.0.1:7803` in development and
  `https://tuturuuu.com` in release)
- `TURNSTILE_SITE_KEY` and `TURNSTILE_BASE_URL`, optional in development, where
  the local server skips the security check

`APP_VARIANT` picks the identity from `distribution/identity.json`:
`development` (default), `staging` or `production`.

## Data handling

The app calls only EASY parent API v1 (`/api/v1/partners/easy/parent/...`) with
the parent's Bearer token. Responses stay in memory and are cleared on child
switch, sign-out, account change, authorization loss and any failed refresh. They
load again whenever the parent returns to the app. The session lives in the iOS
keychain or Android keystore, and the first launch after an iOS reinstall removes
the earlier one. If the server is
unreachable when an expired session needs a refresh, the app keeps the session
and loads no data until the refresh succeeds.

The app switcher does not show child data: iOS covers the screen, and Android 13
and later do not store it. Android 12 and earlier still show the last screen.
Screenshots stay allowed.

## Release signing

`distribution/build-android.sh` and `distribution/build-ios.sh` work in two
steps that must run in separate jobs. `compile` runs the packages' build code and
refuses every credential. `sign` runs no package code, works only on a
GitHub-hosted runner and holds one key: EASY's own, never one of another app.
`plugins/with-unsigned-release.js` keeps Gradle from signing with the Expo
template's debug key.

Before any upload, `distribution/verify-ipa.sh` or `distribution/verify-aab.sh`
must pass. They compare the ID, name, build number, signer, servers and public
keys inside the finished file with what was meant to be built. No script uploads
anything.

The expected servers and public keys are in `distribution/identity.json`, not in
the variables the build uses. A changed variable therefore cannot point a store
build at another server. Moving to another server or key needs a reviewed change
of that file. Only `production` has reviewed values, so a staging store build
does not pass yet.

The iPhone app reaches only the team's own TestFlight testers unless
`EASY_TESTFLIGHT_INTERNAL_ONLY=false`. `EASY_BUILD_NUMBER` sets the build number
of both apps.

The workflow, the keys and the upload by hand are described in the
[EASY parent app release](https://docs.tuturuuu.com/build/devops/easy-parent-app-release)
runbook.

## Checks

```sh
bun run type-check
bun run test
```

`react` and `typescript` follow the repository versions, not Expo's suggested
ones, so `expo install --check` ignores them.
