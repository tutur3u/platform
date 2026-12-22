# EASY Learning Center distribution

This folder owns the app's store identity and signing path. It does not hold
credentials, team IDs, store copy or EASY brand assets.

## Identities

`identity.json` is the single source. `check-identity.mjs` checks the Xcode
project, schemes, Info.plist, Gradle flavors and manifest against it.

| Flavor | iOS scheme / configs | Bundle and application ID | Display name |
| --- | --- | --- | --- |
| development | `Runner` / Debug, Release, Profile | `com.tuturuuu.partner.easylearningcenter.dev` | [DEV] EASY Learning Center |
| staging | `staging` / *-staging | `com.tuturuuu.partner.easylearningcenter.stg` | [STG] EASY Learning Center |
| production | `production` / *-production | `com.tuturuuu.partner.easylearningcenter` | EASY Learning Center |

Only the production flavor produces the production ID. Bundle IDs become
permanent once a build is uploaded, so confirm them before the first upload.

## Signing (fails closed)

- Android release builds are signed only from `EASY_ANDROID_KEYSTORE_PATH`,
  `EASY_ANDROID_KEYSTORE_PASSWORD`, `EASY_ANDROID_KEY_ALIAS` and
  `EASY_ANDROID_KEY_PASSWORD`. There is no debug-key or properties-file
  fallback. Any release task without a complete, readable keystore stops with an
  error naming what is missing. Debug and profile builds are unaffected.
- `verify-aab.sh` checks a bundle against a pinned upload certificate SHA-256,
  rejects debug signing, and checks the package with a pinned bundletool.
- iOS has no committed team or profile. `ios-signing.sh <staging|production>`
  verifies an App Store profile for the flavor's bundle ID (`verify-profile.swift`),
  imports the identity into a temporary keychain and writes the git-ignored
  `ios/Flutter/StoreSigning.xcconfig` and `ios/ExportOptions.plist`. Staging is
  always exported as TestFlight internal-only.
- `verify-ipa.sh` checks the exported IPA's bundle ID, display name, version,
  team, `get-task-allow`, internal-only flag and embedded profile before upload.

## Staging TestFlight path

`ci/easy-ios-staging-testflight.yaml` is an inert template: it sits outside
`.github/workflows`, so it never runs. It is manual dispatch only, from `main`,
with an exact approved SHA, in the protected `easy-store-staging` environment.
It needs every credential listed in its "Require staging configuration" step,
and it uploads the staging flavor as internal-only.

Promotion is a separate reviewed change by the release owner: copy it to
`.github/workflows/`, then run the repo workflow guard suites (`scripts/ci/*.test.*`).
The build number is the workflow run number, so it only goes up.

## Human-only steps (in order)

1. Decide which Apple Developer Program account publishes the app (see below).
2. In that account, register two explicit App IDs: `…easylearningcenter` and
   `…easylearningcenter.stg`. Add no capabilities; the app uses none.
3. In App Store Connect, create the app records. Use the staging record only for
   internal TestFlight, and create an internal tester group.
4. Create an Apple Distribution certificate and App Store provisioning profiles
   for each ID. Create an App Store Connect API key with the App Manager role.
5. Create the GitHub environment `easy-store-staging` with required reviewers and
   a `main`-only branch rule. Add these secrets: `EASY_APPLE_TEAM_ID`,
   `EASY_APPLE_DISTRIBUTION_P12_BASE64`, `EASY_APPLE_DISTRIBUTION_P12_PASSWORD`,
   `EASY_APPLE_STAGING_PROFILE_BASE64`, `EASY_ASC_API_KEY_ID`, `EASY_ASC_ISSUER_ID`
   and `EASY_ASC_PRIVATE_KEY_BASE64`. Add these variables:
   `EASY_STG_SUPABASE_URL`, `EASY_STG_SUPABASE_PUBLISHABLE_KEY`,
   `EASY_STG_API_BASE_URL`, `EASY_STG_TURNSTILE_SITE_KEY` and
   `EASY_STG_TURNSTILE_BASE_URL`. Without the two Turnstile values the app blocks
   sign-in. Confirm the Turnstile base URL is HTTPS and its domain is on the
   widget's allowed domains list.
6. Android: decide the Play Console account. Generate the upload keystore
   offline and enroll in Play App Signing. Store the keystore in the protected
   environment, and record its certificate SHA-256 as a variable.
7. Provide the EASY logo, icon set, palette and store copy with written usage
   permission from EASY. Until then the app keeps Flutter's default icons and
   the placeholder palette.
8. Confirm with the platform owner that the native-client checks on
   `/api/v1/auth/*` admit both bundle IDs.

### Apple account decision

App Review Guideline 4.2.6 says apps made from a commercialized template or
app-generation service are rejected unless the provider of the app's content
submits them. A single-client app branded for EASY is likely to be read this way.
The safer route is for EASY to enroll as an Organization, which needs a D-U-N-S
number and legal-entity verification, and then add Tuturuuu users in App Store
Connect. Publishing from Tuturuuu's own account risks rejection under 4.2.6.
Check the current guideline text before you choose.
