# Nightly publication gateway

The gateway is a separate, unpublished Worker with one R2 binding to
`tuturuuu-desktop-nightly`. Deploy it only after its private decision service,
caller workflow, ingress limits, recovery procedures and exact build tests are
qualified. The publication job uses a GitHub OIDC token and has no R2 key. The
`desktop-nightly-publish` GitHub environment must restrict deployments to
protected `main`. Grant `id-token: write` to its publication job only. Bind the
repository's numeric ID in `NIGHTLY_REPOSITORY_ID`. The exact workflow is
`desktop-nightly-publish.yaml`; it and the environment require separate approval
before provisioning.

The gateway verifies the GitHub issuer signature and expiration, the dedicated
audience, repository and numeric ID, environment subject, protected branch
identity, exact workflow reference and commit, event and first attempt. The
environment branch rule enforces branch protection on GitHub. The signed OIDC
token supplies the workflow identity. The private authority must bind the exact
run and workflow commit, version and source to the publication approval and to
the reviewed signed-file and test proofs. It supplies expected sizes and
SHA-256 digests for the exact bytes the gateway may store. A caller cannot
supply its own authority record. [GitHub's OIDC reference](https://docs.github.com/en/actions/reference/security/oidc).

## Operations

| Keys | Reads | Writes |
| --- | --- | --- |
| `fixed/1.1.BUILD/Tuturuuu-Nightly-macos-arm64.zip` and corresponding `.dmg` | GET | Create only, with `If-None-Match: *` and server-side SHA-256 verification |
| `publication-receipts/1.1.BUILD.json` | GET | Create only, with `If-None-Match: *` and server-side SHA-256 verification |
| `current/publication.json` | GET | Create if absent or replace using the ETag in the decision |
| `current/latest.json` and `current/releases.json` | GET during legacy reconciliation | None |

There is no delete, list, arbitrary key, multipart operation or Stable bucket.
The R2 binding enforces conditional writes. Size is bound to the authority's
record and the payload checksum is passed to R2 for verification. Qualify the
actual ingress request size against both app files. If either file exceeds that
limit, keep publication held until a bounded multipart design is approved and
tested. [R2 Workers binding](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/),
[R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/).

The private authority reads the shared protected Nightly stop switch
(`scripts/desktop-nightly-release/stop.json`) afresh. The gateway checks the
decision again directly before a PUT. Unavailable validation, a missing switch,
a stopped record or a changed decision refuses. The gateway records the build
version, validated workflow run, decision ID, operation, outcome and HTTP
status. It omits tokens, URLs, payload bytes, headers and dependency error
messages. The signing gate reads the same switch before using the certificate.

## Retention and recovery

Plan two bucket-lock rules scoped to `fixed/` and
`publication-receipts/`. Leave `current/` outside both rules so withdrawal, the
stop path and conditional publication can update the offer. Decide the retention
window before provisioning. Locks apply to existing objects as well as new
ones, allow creation at unused keys and take precedence over lifecycle deletion.
The stricter of overlapping rules wins. An S3 write to a locked key can return
`409 ObjectLockedByBucketPolicy` before the conditional check returns `412`.
[Cloudflare R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/).

After a lost or interrupted upload response, read the targeted key. Reuse it
only when its full checksum and size match. A missing key allows another
conditional create, which safely arbitrates with an upload still in flight.
If only one of the two immutable files was created, retain it and retry creating
the other. Offer waits for both. An existing key with other bytes stops the
attempt. Allocate a fresh build number for a replacement, leaving the existing
object for investigation. If a later design uses multipart, abandoned parts
need a scoped abort or a tested lifecycle policy. They must not be treated as
a completed object. [R2 consistency](https://developers.cloudflare.com/r2/reference/consistency/),
[R2 uploads](https://developers.cloudflare.com/r2/objects/upload-objects/).

A normal withdrawal changes the mutable offer and records the withdrawn build.
For an approved legal removal, stop publication and arrange an origin or route
block for the exact version as soon as possible, including any affected cache.
Use a separate, audited storage-administrator procedure. Wait out all applicable
locks or obtain explicit authority to change the matching rules, remove the
required objects, verify the public result, and restore the rules. The gateway
has no operation for this procedure. Restore the rules before reopening writes.
[Removing bucket-lock rules](https://developers.cloudflare.com/r2/buckets/bucket-locks/#remove-bucket-lock-rules-from-your-r2-bucket).

## Deployment custody

Restrict production deployment and changes to the Worker, either service binding,
or the bucket to the authorized release infrastructure administrators through the
reviewed deployment path. Restrict writes through the public download Worker and
revoke the legacy publisher's bucket credential at activation. The new gateway
uses the bucket binding exclusively. Record deployment and binding changes in the
release audit. Withdrawal has its own decision and works while publishing is
stopped. The approved caller supplies an exact version, operation and hashes.
The gateway confirms both immutable files before setting publication time.

Choose and document a retention period before enabling the planned prefix locks.
For a removal, record the two named authorizing people, exact object keys and
digests, the route and cache checks, the narrowest lock change, actual removal
results and restored protection. The release authority supplies the names and
retention period before activation.

Before activation, qualify the real GitHub identity, exact operation authority
and replay policy, durable controller and withdrawal operator, as well as the
full-sized uploads and R2 conditional writes in Workers.

An authorized withdrawal can also record a block for an exact version before
its first offer. That block is carried forward by the canonical snapshot and
prevents the blocked version from being offered. The authority supplies both
approval records, explicitly recording absence when applicable. A publication
decision requires an independently recorded signing decision.
