# Transcribe quota burning too fast

Scenario `transcribe-quota`.

## Symptoms

Quota used at 70% (warn), projected to run out before the event ends (warn), or at 90% while still burning (critical).

## Check

1. `ttr edufest recover health` — `transcribe.usedSeconds` vs `quotaSeconds`; minutes left in the event.

## Fix

1. Ask the caption operator to switch to the presenter fallback if the provider quota is close to exhaustion.
2. Ask the owner whether to raise the quota (spend change). Resume live captions after confirming quota.

## Verify

- Usage no longer rising, or quota raised and burn projected to last.

## Rollback

- Ask the caption operator to restore live captions once the quota is confirmed.
