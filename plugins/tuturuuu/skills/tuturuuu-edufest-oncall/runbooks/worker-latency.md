# Hall Worker latency regression

Scenario `worker-latency`.

## Symptoms

p95 above 800 ms (warn) or 2 s (critical).

## Check

1. `ttr edufest health` — `worker.p95Ms`, shard saturation and connection counts.
2. `ttr edufest traffic` — is it a traffic surge (see `flood.md`)?

## Fix

1. Rebalance saturated shards: `ttr edufest shard rebalance <shard>`.
2. If the movement rate is high, flip `teleport` off for 15 minutes.
3. If a recent deploy is the cause, follow `bad-deploy.md`.

## Verify

- p95 under 800 ms for three reads.

## Rollback

- Undo kill switches and rebalances once p95 is normal for ten minutes.
