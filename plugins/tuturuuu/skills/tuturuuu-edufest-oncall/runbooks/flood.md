# Request or join flood

Scenario `flood`.

## Symptoms

Requests or joins per minute at 3× (warn) or 6× (critical) the learned baseline.

## Check

1. `ttr ieeai handbook stats --edufest traffic --range 24h` — joins and peak; `ttr ieeai handbook stats --edufest anomalies --range 24h` — saturation and error rate.
2. `edufest:sentinel:state` — whether `ratelimit.tighten` already ran (it reverts after 15 minutes once calm).

## Fix

1. The sentinel halves the rate limit at critical. If the flood continues after that, tighten again by hand and tell the owner.
2. If it is an expected wave (doors open), hold the sentinel for 10 minutes so it does not throttle real attendees.

## Verify

- Requests back inside the band; error rate normal.

## Rollback

- `ttr edufest ops limits <key> default` once calm for ten minutes (the sentinel does this itself after its TTL).
