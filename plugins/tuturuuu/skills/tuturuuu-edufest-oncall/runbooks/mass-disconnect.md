# Hall connections dropped sharply

Scenario `mass-disconnect`.

## Symptoms

Total connections fell 30% (warn) or 50% (critical) against the last two reads.

## Check

1. `ttr edufest recover health` — which shards lost players; any dead shard?
2. `ttr edufest recover version` — a deploy just now?
3. Check the venue network with the on-site team (Wi-Fi outage looks identical).

## Fix

1. Dead shard: follow `shard-dead.md`. Deploy: follow `bad-deploy.md`.
2. Venue network: tell the presenter to pause the interactive part and continue the talk; the hall reconnects automatically.

## Verify

- Connections back above 70% of the previous level.

## Rollback

- None.
