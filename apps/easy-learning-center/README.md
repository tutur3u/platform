# EASY Learning Center

Parent app for EASY Learning Center, built on Tuturuuu. Parents sign in with
their Tuturuuu account (password or email code, the same native endpoints as
`apps/mobile`) and see each linked child's results, grades, feedback and
invoices in English or Vietnamese.

## Configuration

Pass values with `--dart-define`. Nothing is hard-coded; release builds refuse
sign-in until these are set to HTTPS values:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `API_BASE_URL` (defaults to `https://tuturuuu.com` in release)

## Data handling

The app calls only EASY parent API v1 (`/api/v1/partners/easy/parent/...`)
with the parent's Bearer token. Responses stay in memory and are cleared on
child switch, sign-out, account change, authorization loss and any failed
refresh. The session lives in the iOS keychain or Android keystore.

## Flavors

Builds use a flavor: `development`, `staging` or `production`. On iOS the
development flavor is the default `Runner` scheme, so it takes no `--flavor`
(`flutter run`); `--flavor development` fails there because no `development`
scheme exists. Android always needs the flag (`flutter run --flavor development`).
Staging and production use `--flavor staging` or `--flavor production` on both
platforms. Release builds are signed only in CI and fail locally by design. See
[distribution/README.md](distribution/README.md).

## Checks

```sh
flutter pub get
flutter analyze
flutter test
node distribution/check-identity.mjs .
node --test distribution/check-identity.test.mjs
```
