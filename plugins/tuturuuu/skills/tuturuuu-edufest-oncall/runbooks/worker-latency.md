# Hall Worker latency regression

Scenario `worker-latency`.

## Symptoms

p95 above 800 ms (warn) or 2 s (critical).

## Check

1. `ttr edufest recover health` — `worker.p95Ms`, shard saturation and connection counts.
2. `ttr ieeai handbook stats --edufest traffic --range 24h` — is it a traffic surge (see `flood.md`)?

## Fix

1. Ask the Hall owner to redirect joins away from saturated rooms.
2. If the movement rate is high, follow the movement-anomaly runbook.
3. If a recent deploy is the cause, follow `bad-deploy.md`.

## Verify

- p95 under 800 ms for three reads.

## Rollback

- Remove incident-specific routing restrictions once p95 is normal for ten minutes.
