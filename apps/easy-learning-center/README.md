# EASY Learning Center

Parent app for EASY Learning Center, built on Tuturuuu. Parents sign in with
their Tuturuuu account (password or email code, the same native endpoints as
`apps/mobile`) and see each linked child's results, grades, feedback and
invoices in English or Vietnamese.

## Requirements

- Flutter 3.50.0 (stable), the version CI and `pubspec.yaml` use
- Xcode with an iOS Simulator, or Android Studio with an emulator
- For a local backend: Node.js, Bun and Docker, as described in the
  [development guide](../docs/build/development-tools/development.mdx)

## Configuration

Pass values with `--dart-define`. No key is hard-coded.

| Name | Debug default | Release |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `http://localhost:54321` | required, HTTPS |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | none | required |
| `API_BASE_URL` | `http://localhost:7803` | HTTPS, defaults to `https://tuturuuu.com` |
| `TURNSTILE_SITE_KEY` | none | required |
| `TURNSTILE_BASE_URL` | none | required, HTTPS |

- Release builds refuse sign-in and name the missing values.
- Debug builds do not warn about missing values. Without the publishable key,
  sign-in fails.
- This repository's local Supabase listens on port 8001, so set
  `NEXT_PUBLIC_SUPABASE_URL` for local work.
- `TURNSTILE_BASE_URL` must be on the Turnstile widget's allowed domains list.
  Leave both Turnstile values unset for a local backend: the development server
  skips the check when Supabase is local.

## Run locally

1. From the repository root, install dependencies and start Supabase:

   ```sh
   bun install
   bun sb:start
   bun sb:up
   bun sb:status
   ```

   `bun sb:status` prints the publishable key. Set up `apps/web/.env.local` with
   the local Supabase values as the
   [local Supabase guide](../docs/build/development-tools/local-supabase-development.mdx)
   describes.

2. Start the platform on port 7803, in its own terminal:

   ```sh
   cd apps/web
   bun dev:app
   ```

3. On Android, forward both ports to the emulator or USB device. Repeat this
   after it restarts. The iOS Simulator needs no forwarding.

   ```sh
   adb reverse tcp:7803 tcp:7803
   adb reverse tcp:8001 tcp:8001
   ```

4. Run the app from `apps/easy-learning-center`. On iOS, leave out
   `--flavor development`:

   ```sh
   flutter pub get
   flutter run --flavor development \
     --dart-define=NEXT_PUBLIC_SUPABASE_URL=http://localhost:8001 \
     --dart-define=NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<local publishable key> \
     --dart-define=API_BASE_URL=http://localhost:7803
   ```

A physical iPhone cannot reach `localhost` on your computer. Use the simulator.

### Test parent

The seed creates `user1@tuturuuu.com` to `user4@tuturuuu.com`. The local-only
password is in [seed.sql](../database/supabase/seed.sql). Any of them can sign
in, but none has a linked child, so the app shows an empty list.

A child appears only when all of these exist in the local database:

- a non-personal workspace with the `ENABLE_EDUCATION` secret set to `true`
- an enabled `private.parent_portal_partners` row for partner `easy`
- a contact in `workspace_users`, linked to the student's account in
  `workspace_user_linked_users` before the parent accepts
- an active, accepted `tulearn_parent_student_links` row for the parent, student
  and contact
- a `private.parent_portal_verifications` row for that link, verified by someone
  other than the parent or student

No local seed or screen creates the first four. Copy the inserts from the setup
section of
[partner-parent-access.sql](../database/supabase/tests/partner-parent-access.sql)
and use the seeded user IDs. That file also shows how results and invoices are
released. Run them against the local database only. Never use real family data.

## Data handling

The app calls only EASY parent API v1 (`/api/v1/partners/easy/parent/...`)
with the parent's Bearer token. Responses stay in memory and are cleared on
child switch, sign-out, account change, authorization loss and any failed
refresh. The session lives in the iOS keychain or Android keystore.
If the server is unreachable when an expired session needs a refresh, the app
keeps the session and loads no data until the refresh succeeds.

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
flutter pub get --enforce-lockfile
flutter analyze
flutter test
node distribution/check-identity.mjs .
node --test distribution/check-identity.test.mjs
```
