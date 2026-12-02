# Hall shard stopped heartbeating

Scenario `shard-dead`.

## Symptoms

A shard heartbeat older than 90 seconds during the event; its players are disconnected.

## Check

1. `ttr edufest shards --id <shard>` — heartbeat age and connections.
2. `ttr edufest sentinel status` — whether `shard.restart` already ran and its verify result.

## Fix

1. If the sentinel restarted it, wait three minutes for verification.
2. If the breaker opened (restart did not help twice): set a hold, `ttr edufest shard rebalance <shard>` to move players to healthy shards, then investigate the Durable Object logs.
3. Ask the room host to tell players to refresh if they stay on a loading screen.

## Verify

- Heartbeat under 90 s; connections recovering; the sentinel posts `Resolved`.

## Rollback

- Release the hold and reset the `shard.restart` breaker after the cause is fixed.
