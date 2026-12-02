# Abnormal teleport or movement rate

Scenario `movement-anomaly`.

## Symptoms

Teleports per online player per minute above 2 (warn) or 6 (critical), with at least 10 online.

## Check

1. `ttr edufest health` — `movement.teleports1m` and `online`.

## Fix

1. The sentinel turns the `teleport` kill switch off for 15 minutes at critical.
2. If one client is the source, remove that player from the organiser admin.

## Verify

- Teleport rate normal; no rise in latency or errors.

## Rollback

- The sentinel turns `teleport` back on after its TTL once calm; by hand: `ttr edufest killswitch teleport on`.
