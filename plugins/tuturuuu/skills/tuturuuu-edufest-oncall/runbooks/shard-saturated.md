# Hall shard near capacity

Scenario `shard-saturated`.

## Symptoms

One shard at 85% (warn) or 95% (critical) of its capacity.

## Check

1. `ttr edufest recover health` — the load across shards; total online vs total capacity.

## Fix

1. Ask the Hall owner to redirect new joins away from rooms nearing capacity.
2. If every shard is near capacity, ask the owner before raising capacity; until then, close joins for overflow rooms from the organiser admin.

## Verify

- Shard under 85% for three reads.

## Rollback

- Restore normal join routing once occupancy drops.
