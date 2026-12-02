# Sentinel cannot read hall health

Scenario `sentinel-blind`.

## Symptoms

Two hall health reads in a row failed (unreachable, non-JSON, invalid fields).

## Check

1. `ttr edufest recover health` from your side. If it works, the sentinel credential or its egress is the problem; if it fails, the hall itself is in trouble.
2. `ttr edufest status` — is the hall serving attendees?

## Fix

1. Hall down: treat as `worker-error-spike.md` / `bad-deploy.md`.
2. Hall fine, sentinel blind: watch by hand every two minutes with `ttr ieeai handbook stats --edufest anomalies --range 24h` and ask the owner to check the sentinel credential.

## Verify

- Sentinel reads succeed; the incident resolves after three good reads.

## Rollback

- None.
