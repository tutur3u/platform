# Abnormal teleport or movement rate

Scenario `movement-anomaly`.

## Symptoms

Teleports per online player per minute above 2 (warn) or 6 (critical), with at least 10 online.

## Check

1. `ttr edufest recover health` — `movement.teleports1m` and `online`.

## Fix

1. Use the Hall logs to identify the affected rooms and ask the Hall owner to contain the fault.
2. If one client is the source, remove that player from the organiser admin.

## Verify

- Teleport rate normal; no rise in latency or errors.

## Rollback

- Ask the Hall owner to remove any temporary restriction after movement rates return to baseline.
