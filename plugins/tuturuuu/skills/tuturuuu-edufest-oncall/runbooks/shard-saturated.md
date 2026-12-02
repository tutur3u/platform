# Hall shard near capacity

Scenario `shard-saturated`.

## Symptoms

One shard at 85% (warn) or 95% (critical) of its capacity.

## Check

1. `ttr edufest shards` — the load across shards; total online vs total capacity.

## Fix

1. The sentinel runs `shard.rebalance` at critical. At warn, rebalance by hand if a room is about to fill.
2. If every shard is near capacity, ask the owner before raising capacity; until then, close joins for overflow rooms from the organiser admin.

## Verify

- Shard under 85% for three reads.

## Rollback

- None; rebalancing is not reverted.
