# Ballots accepted but the tally is not moving

Scenario `vote-tally-stuck`.

## Symptoms

During the voting period, ballots keep arriving but the published tally version has not changed for two (warn) or three (critical) minutes.

## Check

1. `ttr edufest votes` — ballots accepted vs tally version and last change time.
2. `ttr edufest health` — is the voting Durable Object shard healthy?

## Fix

1. Never edit votes. With owner confirmation, ask the voting tool to recompute the tally from accepted ballots (`ttr edufest votes recompute`).
2. If the recompute fails, pause voting (owner confirmation) and tell the presenter to announce a short delay.

## Verify

- Tally version advancing; tally equals the recount of accepted ballots.

## Rollback

- Resume voting once the tally matches the recount.
