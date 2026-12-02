# Ballots accepted but the tally is not moving

Scenario `vote-tally-stuck`.

## Symptoms

During the voting period, ballots keep arriving but the published tally version has not changed for two (warn) or three (critical) minutes.

## Check

1. `ttr edufest recover health` — ballots accepted vs tally version and last change time.
2. `ttr edufest recover health` — is the voting Durable Object shard healthy?

## Fix

1. Never edit votes. With owner confirmation, ask the voting service owner to recompute the tally from accepted ballots.
2. If the recompute fails, pause voting (owner confirmation) and tell the presenter to announce a short delay.

## Verify

- Tally version advancing; tally equals the recount of accepted ballots.

## Rollback

- Obtain explicit owner confirmation before resuming voting. Use `ttr edufest votes open` to reopen the voting window or `ttr edufest ops kill voting off` to release an operator voting hold.
