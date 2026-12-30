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

## Google and Apple sign-in

`modules/provider-sign-in` is the app's own native module. It opens Google's
sheet on both platforms and Apple's on iPhone, and returns an ID token once. The
app sends that token with the raw nonce to
`POST /api/v1/auth/mobile/provider-login` and never to the auth provider itself.

- The buttons show only while `GET /api/v1/auth/otp/settings?client=mobile`
  answers `providerLoginEnabled: true`.
- Every attempt has a new nonce. Google and Apple get its SHA-256 only.
- No provider token is stored. On iPhone, Google's library is signed out after
  each attempt and when the person signs out. On Android, its state is cleared
  when the person signs out.
- A sign-in that was stopped, or replaced by a newer one, opens nothing. If its
  session arrives later, the app asks the auth server once, in the background, to
  end that session only.
- Google's client IDs are the ones `apps/mobile` uses, so both apps open the same
  account. They are public and belong in `distribution/identity.json`. Only the
  `production` identity has them, and Sign in with Apple.
- Android needs the SHA-1 of the installed app's signing certificate registered
  for its package name in the same Google project.
- GoogleSignIn 10.1.0 is the last version published to CocoaPods. A newer one
  needs Swift Package Manager.

The Google logo in `assets` is the unmodified one from GoogleSignIn (Apache-2.0).

## Data of the Flutter app

`src/flutter-upgrade` reads what the Flutter app stored on the phone. It never
writes or deletes there: a file that cannot be read completely is reported as
damaged and stays where it is.

`test/fixtures/hive.ts` contains a synthetic Hive fixture for read-only migration tests.
