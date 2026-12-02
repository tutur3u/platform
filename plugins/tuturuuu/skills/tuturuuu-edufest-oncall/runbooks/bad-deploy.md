# Errors right after a Worker version change

Scenario `bad-deploy`.

## Symptoms

Critical 5xx rate within 30 minutes of the hall Worker version becoming active.

## Check

1. `edufest:sentinel:state` — did the sentinel already roll back (`worker.rollback` executed)?
2. `ttr edufest recover version` — the active version and the pinned last known good (`EDUFEST_SENTINEL_ROLLBACK_VERSION_ID`).

## Fix

1. If the sentinel rolled back: verify only. Do not redeploy.
2. If it could not (no target, breaker open, hold): with explicit owner confirmation, `ttr edufest recover rollback <last known good>`.
3. Tell the release owner; the fix ships forward through the normal release path after the event window.

## Verify

- Active version is the last known good; error rate under 2% for three reads.

## Rollback

- Rolling forward is a normal release, never from this runbook during the event.
