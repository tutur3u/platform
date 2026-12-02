# Request or join flood

Scenario `flood`.

## Symptoms

Requests or joins per minute at 3× (warn) or 6× (critical) the learned baseline.

## Check

1. `ttr edufest traffic` — joins and peak; `ttr edufest anomalies` — saturation and error rate.
2. `ttr edufest sentinel status` — whether `ratelimit.tighten` already ran (it reverts after 15 minutes once calm).

## Fix

1. The sentinel halves the rate limit at critical. If the flood continues after that, tighten again by hand and tell the owner.
2. If it is an expected wave (doors open), hold the sentinel for 10 minutes so it does not throttle real attendees.

## Verify

- Requests back inside the band; error rate normal.

## Rollback

- `ttr edufest ratelimit restore` once calm for ten minutes (the sentinel does this itself after its TTL).
