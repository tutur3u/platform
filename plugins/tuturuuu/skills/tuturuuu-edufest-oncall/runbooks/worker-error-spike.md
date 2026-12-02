# Hall Worker 5xx error spike

Scenario `worker-error-spike`.

## Symptoms

5xx above 2% (warn) or 5% (critical) of at least 200 requests in five minutes, with no version change in the last 30 minutes.

## Check

1. `ttr ieeai handbook stats --edufest anomalies --range 24h` — confirm `errorRate15m` and which routes fail.
2. `ttr edufest recover health` — is one shard dead or saturated? Then follow that runbook instead.
3. `ttr edufest recover version` — confirm no deploy in the last 30 minutes (otherwise see `bad-deploy.md`).

## Fix

1. If one shard is the source, `ttr edufest recover restart-shard <n>`.
2. If an upstream (database, AI provider) is failing, contact the upstream owner and tell the presenter to use the workshop fallback.
3. If errors persist for ten minutes with no single cause, ask the owner to approve a rollback to the last known good version.

## Verify

- Error rate under 2% for three reads; the sentinel posts `Resolved`.

## Rollback

- Restore any kill switch you flipped once the upstream recovers.
