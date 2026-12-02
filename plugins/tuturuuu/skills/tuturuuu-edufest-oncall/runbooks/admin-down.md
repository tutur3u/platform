# Organiser admin unavailable

Scenario `admin-down`.

## Symptoms

The organiser admin probe failed once (warn) or twice in a row (critical), or answered slower than 3 s.

## Check

1. `ttr edufest status` from your side; open the admin page with the organiser session.
2. `ttr edufest recover version` — recent deploy?

## Fix

1. If only the admin is down, organisers use the CLI for player management meanwhile.
2. If a deploy broke it, follow `bad-deploy.md` (owner confirmation for a manual rollback).

## Verify

- Admin probe OK for three reads.

## Rollback

- None.
