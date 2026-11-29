# Meet QA fixture design

## Guest credential issuance

The [Meet guest QA endpoint][qa-route] and [CLI session command][qa-cli] already
exist on main. The API requires an explicit bearer from a verified, unbanned
staff member with root workspace membership and `manage_qa_test_users`. It
audits issuance and revocation and limits the credential to one meeting for 60
minutes. The [ledger][qa-ledger] stores the supplied run label without proving
that the meeting belongs to that QA run. [Room admission][admission] can also
automatically admit a verified guest under the room's normal policy. The issuer
supplies human-check proof itself, which is insufficient evidence of a
completed Turnstile challenge for this QA workflow. These gaps require server
changes before using the issuer for governed QA provisioning.

Extend the existing server contract and ledger with these constraints:

- Require a live disposable run with a shared workspace. Resolve the workspace
  and meeting server-side and require the meeting's workspace to match the
  run's active workspace. Check the operator's authority over that run. Check
  the run again at redemption and at the existing session validation boundary.
- Start the browser with a single-use, short-lived enrollment reference.
  Issue the tagged guest credential only after the guest browser completes the
  ordinary configured Turnstile verification. Bind enrollment and the verified
  result to the same meeting and run. Clamp credential expiry to the earliest
  of the run expiry, meeting entitlement and the 60-minute cap. Store secrets
  in browser session state and audit only the operator, run, workspace,
  meeting, outcome, and timestamps.
- Force QA guests through the waiting room even when automatic admission is
  enabled. Require an explicit host action before room access and retain
  removal, revocation, expiry, and guest policy checks. Ensure room token
  refresh and an already-connected guest are subject to revocation.
- Exercise denial for unrelated and deleted workspaces, expired runs, missing
  or invalid human proof, reused enrollment, and unauthorized operators.
  Verify that a valid QA guest stays in the lobby under automatic admission,
  can enter after host admission, and loses access at revocation or expiry.

## Mira terms and participant choices

The [workspace audience API][audience] records the current workspace owner's
18+ declaration. Its input and stored evidence do not include an acceptance
of a versioned Mira risks and terms notice. [Room Mira activation][room-mira]
records a meeting-specific acceptance by a present host or co-host.
[Transcript consent][transcript] records only the admitted caller's own
choice against the current notice and enforces the room's Mira and transcript
policy. These APIs leave no workspace-terms or QA participant-fixture operation
for a staff provisioning command.

Add workspace-terms acceptance with policy version, actor, timestamp and
revocation evidence. For QA fixtures, resolve the workspace from the active
QA run server-side and allow explicitly authorized staff to request a labeled
synthetic acceptance for that run only. If a fixture needs to configure a
participant choice, require independently verified membership in the same
QA run, an admitted QA identity in the target meeting, and one explicit
choice per participant and notice version. Keep those fixtures on the normal
room consent path with plan and credit checks, and fence them to run expiry.
Use the ordinary owner, host and participant browser surfaces to exercise
the existing declarations and consent. Include refusal cases for real
participants, a meeting in another workspace, a stale notice, and an expired
run.

## Infrastructure flags authorization

The [flags API][flags] validates bearer tokens with Supabase Auth. Standard
`ttr login` provides an app-session bearer, so a request with that credential
gets HTTP 401 before workspace permission evaluation. A valid identity needs
root workspace membership and `view_infrastructure` or `manage_feature_flags`
for reads. Writes require `manage_feature_flags`. The authorized browser
session on the Infrastructure Feature Flags page is the available operator
path. CLI app-session support would require a server change to validate a
purpose-scoped token and reapply the same live role checks.

[qa-route]: ../../../packages/meet-core/src/routes/api/meet-call/%5BmeetingId%5D/guest/qa-session/route.ts
[qa-cli]: ../../../packages/sdk/src/cli/qa-meet.ts
[qa-ledger]: ../../../apps/database/supabase/migrations/20261129093100_qa_meet_guest_sessions.sql
[admission]: ../../../packages/realtime/src/meet/room-admission-policy.ts
[audience]: ../../../apps/web/src/app/api/v1/workspaces/%5BwsId%5D/settings/mira-audience/route.ts
[room-mira]: ../../../packages/meet-core/src/features/live-assistant/server/room-mira-acceptance.ts
[transcript]: ../../../packages/meet-core/src/routes/api/meet-call/%5BmeetingId%5D/transcript-consent/route.ts
[flags]: ../../../apps/admin/src/lib/infrastructure-admin-access.ts
