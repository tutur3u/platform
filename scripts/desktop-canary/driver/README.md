# Canary Computer use

The switch stays absent until a reviewed helper and its matching launch pin
are present. The unsigned transport must contain no helper. The protected
signer supplies it separately. No development certificate is valid here.

## Prepare the private helper

1. On the admitted Mac, run `node scripts/desktop-canary/driver/release.mjs SOURCE MANIFEST NEW_DIRECTORY`
   with the private c1dd050 source and its original tab-separated SHA-256
   manifest. The manifest digest and every copied file are checked. Use a new
   private directory and fresh output directories. Keep the source, model,
   signed artifacts and signing inputs out of Git.
2. In that copy use the helper's `packaging/sign-libraries.sh` on the two
   pinned libraries. Build on arm64 macOS 27 with Swift 6.4 using `build.sh`
   with ACT=1 and CERTIFICATE set to the Developer ID Application leaf
   fingerprint shared by Canary and the helper. The model embeds the signed
   library digests. Run the isolated helper and Act checks before signing.
3. Use `packaging/sign-helper.sh` with the same identity. It signs model and
   Act first, including Act's parent constraint, then the helper with no
   entitlements. Check the nested signatures, timestamps, licences, and
   `packaging/check-helper.sh` result. Test rejection of a different app ID,
   team, development certificate and damaged signature with
   `node scripts/desktop-canary/driver/check-fixtures.mjs FIXTURES`. Supply
   `parent/` and `helper/` with valid.app, wrong-id.app, wrong-team.app,
   development.app and broken.app. The broken fixture retains readable signing
   metadata and has a damaged sealed resource.
4. Run `node scripts/desktop-canary/driver/bundle.mjs HELPER_APP` to obtain the
   candidate JSON and digest. Independently review the file hashes and CDHash.
   Set the reviewed `{ sha256, cdHash }` in bundle.mjs and matching
   HELPER_CDHASH in the main process together. Replace the disabled-build
   assertions with approved-pin assertions only for an authorized activation.
5. The protected workflow must stage the verified helper at
   `$RUNNER_TEMP/Tuturuuu Computer Use.app` before `ci-sign.mjs inspect`.
   The outer signer must validate the manifest and preserve the exact subtree
   when signing the parent. Check the embedded helper again after signing and
   stapling. Re-signing a library or Act invalidates this release.

## Acceptance

Use the driver tests, desktop type check, Labs and menu tests, and the
Canary workflow tests. Then verify the signed app on a disposable Mac with
synthetic content under separate interaction approval. Check debug launch,
lock, quit, crash, session switch, stale marker, Stop during startup and
during typing, and Read only with no Act process. Verify that password
fields, secure input, uncertain field identity and focus changes receive
no text. Keep activation held if any case is unproven.

## Cua Driver candidate intake

[Cua Driver 0.87.0](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.87.0)
is a separate, dormant candidate. The [publishing workflow](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/.github/workflows/cd-rust-cua-driver.yml#L1878-L1888)
marks the release as a GitHub prerelease. Keep the private helper manifest,
bundle allowlist and launch pin unchanged. Never run an installer.

On an admitted validation host, put the universal binary archive, its
.sigstore.json sidecar and SHA256SUMS from that release in a fresh private
directory. Use a trusted Cosign installation with the upstream
[issuer and workflow identity](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/libs/cua-driver/scripts/_install-rust.sh#L1199-L1210).
From the repository root, with INTAKE set to the absolute directory, run

```sh
set -eu
(
  cd "$INTAKE"
  a=cua-driver-rs-0.87.0-darwin-universal-binary.tar.gz
  echo "e76bb4bda0a75246a23b89bf8145975d622545f9a0c79b6e00ef2eba7d34a24d  $a" > expected.sha256
  grep -Fx -f expected.sha256 SHA256SUMS
  shasum -a 256 -c expected.sha256
  cosign verify-blob --bundle "$a.sigstore.json" \
    --certificate-identity https://github.com/trycua/cua/.github/workflows/cd-rust-cua-driver.yml@refs/tags/cua-driver-rs-v0.87.0 \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com "$a"
  tar -xOf "$a" cua-driver > cua-driver
)
node scripts/desktop-canary/driver/cua.mjs "$INTAKE"
CUA_INTAKE_FIXTURE="$INTAKE" node --test scripts/desktop-canary/driver/cua.test.mjs
```

The offline verifier compares the archive, signature bundle and original
bytes of the extracted executable with fixed hashes. It does not authenticate
a new release or authorize execution. Recheck the signature and source commit
for each upgrade. Exclude the SDK, Node runtime and optional perception models.
Preserve the [MIT notice](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/LICENSE.md)
and applicable third-party notices. The [optional detector](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/libs/cua-driver/README.md)
is AGPL-3.0-only.

### Activation prerequisites

- Give every child a clean environment with DO_NOT_TRACK=1,
  CUA_DRIVER_RS_TELEMETRY_ENABLED=0 and CUA_DRIVER_RS_UPDATE_CHECK=0.
  [Telemetry](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/libs/cua-driver/rust/crates/cua-driver/src/telemetry.rs#L207-L225)
  honors the first switch before preferences. The [update flag](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/libs/cua-driver/rust/crates/cua-driver/src/version_check.rs#L551-L574)
  suppresses background checks only.
- Require a canonical path directly under the signed helper's
  `Contents/Helpers/cua-driver`. [Host ownership](https://github.com/trycua/cua/blob/58fd2cf726de3cfae1cba29e0498a2fd97b2bdd1/libs/cua-driver/rust/crates/cua-driver/src/updater.rs#L72-L109)
  blocks explicit updates and channel changes. Reject unresolved paths,
  links and standalone fallback. Deny update tools and verify zero outbound
  requests, including startup, with synthetic fixtures.
- Require independent review of a signed adapter and exact nested inventory.
  Prove private authenticated IPC, session revocation, parent constraints,
  no input capability in Read only, and all acceptance cases above before
  enabling anything. A general embedded daemon alone cannot establish these
  guarantees. Keep the candidate outside the app until they hold.
