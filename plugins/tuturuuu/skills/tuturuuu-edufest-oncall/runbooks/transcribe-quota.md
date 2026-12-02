# Transcribe quota burning too fast

Scenario `transcribe-quota`.

## Symptoms

Quota used at 70% (warn), projected to run out before the event ends (warn), or at 90% while still burning (critical).

## Check

1. `ttr edufest health` — `transcribe.usedSeconds` vs `quotaSeconds`; minutes left in the event.

## Fix

1. The sentinel turns `transcribe-live` off at critical. Captions stop; the talk continues.
2. Ask the owner whether to raise the quota (spend change). Only then turn `transcribe-live` back on.

## Verify

- Usage no longer rising, or quota raised and burn projected to last.

## Rollback

- `ttr edufest killswitch transcribe-live on` after the quota is raised.
