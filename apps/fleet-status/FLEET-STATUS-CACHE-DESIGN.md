# Fleet status cache · Slice 2

Build on the disabled `apps/fleet-status` Worker and its SQLite Durable
Object. It already verifies GitHub signatures and stores bounded event
projections. Slice 2 adds subscriptions, coverage tracking, and a CLI
transport so waiting for CI generates no periodic GitHub or Worker requests.

## Delivery and subscription

1. Keep `workflow_run`, `check_suite`, `pull_request`, and `push`. Add
   `check_run` only for workflows whose completion cannot be established from
   the existing events. Admit an explicitly allowlisted installation and
   repository ID. Verify HMAC-SHA256 over the bounded original bytes using
   `X-Hub-Signature-256` before JSON parsing or DO access. Limit the body to
   1 MiB. Validate event shape and persist only the fields required for status.
2. In the existing serialized DO, transact projection, dedupe, sequence
   number and quota reservation together. Key delivery dedupe by installation
   and delivery ID and also retain the verified body digest for seven days.
   Delivery ID and event name are transport headers. Validate the payload
   shape before accepting the event, and reject repeated digests even when
   the delivery ID changes. Fence updates by exact SHA, workflow/event, and
   run ID and attempt. Use the signed payload's event-specific update time
   where available. Reject older attempts and older updates. Events without
   authoritative ordering can update hints only. A body outside the dedupe
   retention window cannot establish freshness or authoritative coverage.
   Prune old dedupe records within a fixed per-transaction batch and fail
   closed at the row ceiling if pruning falls behind.
3. Expose one authenticated, hibernating WebSocket per `ttr ci wait`.
   Authorize repo and exact SHA or run ID before upgrade. Send the initial
   versioned snapshot and subsequent committed versions only when that target
   changes. A reconnect supplies its last sequence and receives a full
   snapshot on gaps. Permit at most one jittered reconnect after a transport
   failure. Explicit client close and terminal results remove the subscription.
   Set an expiry on each subscription and prune on access. Keep the client
   deadline, and use no heartbeat, recurring alarm, timer-driven reconciliation
   or scheduled GitHub read. Use one Worker GET for `ttr ci status`.
4. Enroll a repository only after recording which workflow runs constitute
   complete coverage for its exact SHA and triggering event. PR merge SHAs
   and head SHAs are distinct keys. Webhook-only coverage can be partial.
   A signed event cannot advance coverage for an unobserved workflow or
   establish terminal success when a workflow is still expected. Surface
   `partial`, `stale`, or `unavailable` to callers and exit 75 or 124 when
   no current terminal answer can be proven. On a transport failure,
   `status` may make one explicitly configured cached GitHub read. `wait`
   may read that snapshot once before returning a retryable exit. Keep the
   reserve floor, no automatic REST fallback in a loop, and no provider
   fallback at a stale or stopped fence.

## Operation budget and stop fence

Start with one staging repository and cap the admitted allowlist at eight.
Use durable UTC-day counters and reserve before work so crashes consume
slots. Exhausted counters reject the operation with a reset timestamp.
Keep 1,024 unique ingests, 2,048 status snapshots, 128 subscription opens,
and 8 explicitly operator-requested reconciliations per repository per day.
Cap subscribers at 16 live per repository and 12 updates per subscription.
When the update allowance runs out, close with a retryable status and provide
the last sequence. Default reconciliation to disabled. When authorized, allow
one page/request with a four-second deadline and zero retries. Incomplete
reconciliation stays partial. Terminal status schedules zero additional work.

| Meter | Maximum at eight repositories |
| --- | --- |
| Admitted DO operations | 8 × (1,024 + 2,048 + 128 + 8) = 25,664/day, plus bounded operator controls |
| Projection and admission writes | At most 4 rows per ingest, 1 per status/open, and 2 per reconcile = 50,304 row writes/day before expiry deletes |
| Dedupe storage | Up to 8 × 1,024 × 7 = 57,344 digest/ID rows, with at most 8,192 expiry deletes/day in steady state |
| WebSocket outputs | 1 initial snapshot plus 12 updates per admitted open = 13,312 frames/day |
| GitHub upstream | Up to 64 requests/day with explicit reconcile enabled, otherwise zero |
| R2 and KV | Zero requests, writes and stored bytes. Keep projections in the SQLite DO. |

Treat these as admission bounds. Denied requests, upgrade attempts, reconnects
and invalid signatures can still consume edge invocations. Require authenticated
ingress, edge rate limits and a dedicated capped entitlement or an approved
provider spend ceiling for public exposure. Track total Worker and DO requests,
rows read/written/deleted, storage, and CPU and DO wall time. Validate indexed
row-read and byte bounds in Workerd and confirm provider meters before raising
staging limits. On sustained abuse, remove the route and disable the GitHub
webhook at the provider. [Cloudflare DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

Serialize the durable `stopped` and generation update with all admissions.
Boot stopped when the record is missing or invalid. Once stop is acknowledged,
reject reads, subscriptions and ingest before budget/projection writes. Close
active sockets and forbid sends, upstream I/O, and queued commits from the
old generation. An admitted reconciliation can finish before acknowledgement,
within its four-second deadline. Restart preserves the stop record. Explicit
operator start with the configuration enabled advances the generation.
Use distinct ingress, reader, operator and optional GitHub credentials.
Deploy disabled and unrouted until staging evidence and release authorization.

## Acceptance order

- Add fixture tests for invalid signatures and allowlists, concurrent duplicate
  deliveries, changed GUID with identical signed bytes, ordering across
  attempts, contradictory terminal states, quota overflow and UTC rollover.
- In Workerd with disposable SQLite state, test webhook-to-socket updates,
  disconnect/reconnect, quota persistence, and stop racing projection, publish
  and operator reconciliation. Stop, restart and measure zero follow-on
  upstream calls, projection/budget writes and socket sends.
- Run exact-commit CI and an isolated staging GitHub installation with real
  deliveries. Compare coverage with the exact-SHA Actions view, including
  reruns, skipped workflows and push/PR overlap. Prove zero periodic upstream
  and subscription requests and record operation counts and rollback evidence.
  Enable CLI Worker transport only after that gate; keep it operator opt-in
  until monitored fleet readiness.
