# SDK supplier channels and rollback

Use `bun sdk:rollout` only for an authorized supplier change. Source publication
never authorizes activation. Keep the existing home, queue and global Bun install.

- Use `--channel dev` for main-built prereleases or `--channel latest` for stable.
- Build private premerge tarballs with `bun sdk:dev-pack` on an admitted build host;
  do not build on a workstation under a resource hold. Supply `--tarball <path-or-url> --sha256 <hash>`.
  Keep branch previews out of npm and public Actions artifacts.
- Repeat `--host <ssh-alias>` for sequential hosts. Busy queues refuse unless a
  bounded `--wait-drain <seconds>` is given. Never kill jobs or create another queue.
- Retain the JSON report, backup and generated rollback command. Setup preview
  and apply preserve roots and limits. Qualification checks the global supplier,
  launchers and a small command in every root. Failure restores the previous
  supplier. Reconcile unknown restore outcomes before retrying.

Automatic targets require `tuturuuuBuild.rolloutProtocol: 1`; older 0.28.0
targets refuse before install. Python 3 is required on every rollout target and is checked before installation.
Project probes verify accessibility and package metadata, not full test suites.

The [SDK operator guide](../../../../../apps/docs/reference/packages/sdk.mdx#dev-channel-and-private-previews)
owns commands, publisher/environment setup, recovery, promotion and threat model.
`ttr --version` is the bare version machine contract. Resource status JSON
reports channel and source SHA. Older
stable suppliers may have an unknown source; do not infer runtime activation
from source tests or a merged PR.

Later rollback refuses changed global packages, roots, limits or launchers rather
than restoring over newer state; the automatic post-failure restore refuses
when the global package tree changed after install. `cleanup: "failed"` is housekeeping only and never calls for rollback;
`admissionHeld: true` marks a slot/lease ownership problem that keeps admission closed. Candidates install from the stable suppliers
cache; bounded retention preserves referenced cache entries and failed recovery.
A dead preparation owner without `admission/mutation.json` is reclaimable by
ordinary admission. For a legacy retained fence, use the operator guide's stale-admission
procedure: stop new submissions, verify dead owner/child/group and unchanged
token, preserve the directory, and never clear a mutation fence or live queue.

Integrity regressions live in [`scripts/sdk-rollout-descriptor.test.js`](../../../../../scripts/sdk-rollout-descriptor.test.js) and
[`scripts/sdk-rollout-race.test.js`](../../../../../scripts/sdk-rollout-race.test.js). The filesystem-injected race tests can run
against historical source with `SDK_ROLLOUT_TEST_REF=<git-ref>`; confirm actual
swap/assertion failures rather than loader errors. Directory identity checks
cover enumeration and recursive hashing. Cache manifests deliberately follow
symlinks and classify/read one descriptor. The FIFO fixtures check for
`O_NONBLOCK` on any FIFO open and assert the rejection error under a two-second child deadline that starts after loading the rollout code.

## Balancer controller lock protocol

Unmarked stores are refused by the descriptor-lock protocol; preserve them for
reconciliation and choose a fresh `TTR_BALANCER_HOME` after stopping predecessors.
Do not remove either permanent protocol fence (`.lock` and
`mutation-lock.sqlite`, both directories) or its mutex. Missing or replaced
inode identity fails closed without repair. Historical device numbers are not
pinned across reboots; entry devices must match the live root device.
Whole-store removal also deletes the identity record, so stop all controllers
and reconcile in-flight work before removal or restore.
The published balancer launcher selects Node.js; direct Bun mutations fail
closed before native binding use. The SDK includes the pinned native lock
supplier's prebuilt binaries; do not compile replacements or activate an
unreviewed supplier during validation.
Registry and host-log operations validate and use one opened descriptor with
`O_NOFOLLOW`; preserve descriptor ownership when replacing their pathname checks.
Host JSON publication uses an exclusive temporary file, sync and atomic rename;
create-only cancellation notices retain the first complete publication.
The [fleet balancer runbook](../../../../../docs-internal/build/development-tools/fleet-balancer.mdx#controller-ledger-locking)
owns filesystem admission, cutover, runtime requirements and regression coverage.
