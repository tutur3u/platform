# Screen clients dropping

Scenario `screen-drop`.

## Symptoms

Fewer projection screens connected than expected (warn), or fewer than half / none (critical).

## Check

1. `ttr edufest recover health` — `screen.connected` vs `expected`.
2. Ask the on-site team which screen is dark.

## Fix

1. On-site: reload the screen page; check the venue network and HDMI.
2. If every screen dropped at once, check the hall Worker (see `worker-error-spike.md`).

## Verify

- All expected screens connected for three reads.

## Rollback

- None.
