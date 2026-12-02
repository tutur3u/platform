# Vote rate far above baseline or one QR network dominating

Scenario `vote-rate-anomaly`.

## Symptoms

Votes in five minutes at 3× (warn) or 6× (critical) the learned baseline, or one QR network with at least half the votes.

## Check

1. `ttr ieeai handbook stats --edufest anomalies --range 24h` — `votes5m`, `maxQrNetworkVotes5m`, `networkCluster`.
2. Ask the room host whether a crowd voting moment just started (expected spike).

## Fix

1. Expected spike: acknowledge, no action.
2. Suspected abuse: tell the owner with the numbers; the abuse defenses lane owns blocking. Do not remove votes.

## Verify

- Rate back under the baseline band, or the owner accepted it.

## Rollback

- None.
